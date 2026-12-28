// Experimental copy format. Versions keep their original identity, order and
// source grant. The directory below bounds reads without splitting a topic key.
import type { Binding } from "@ownrecall/contract";
import { type Db, requireThat, segmentedApplication, segmentedVersion } from "./database.ts";

export const historyLimit = 256;
export const copyLimit = 2 * historyLimit;

export function ownerMemory(binding: Binding) {
  return binding.provider === "owner" && binding.channel === "memory" &&
    binding.device === "local" && binding.account === "owner";
}

type Page = { part: number; entries: number; first: number; last: number };
type Revision = { id: number; revision: string; deleted: number };

type Ledger = { id: number; generation: number; epoch: number };

// Metadata only. One complete scan per approval, across all topics of a
// ledger. No scan-to-topic association survives deletion of the version.
function ledgerIssue(db: Db, { id, generation, epoch }: Ledger, assumeMark = false) {
  const scans = db.one<{ n: number; first: number; last: number }>(
    "SELECT count(*) n,min(generation) first,max(generation) last FROM scans WHERE source=?", id)!;
  if (scans.n !== generation || (generation && (scans.first !== 1 || scans.last !== generation))) {
    return "incomplete memory history: scan sequence";
  }
  // A forget increments the source epoch and records a suppression mark.
  // Neither an older epoch nor an unrelated mark proves a legitimate forget.
  // Restrict the temporary scan index to this ledger. An unrelated large
  // document collection must not be indexed again on each guarded read.
  const summary = db.one<{ invalid: number; missing: number; newest: number }>(`
    WITH local_versions AS MATERIALIZED (
      SELECT v.id,v.scan,v.revision,v.deleted,v.start FROM resources r
      CROSS JOIN versions v ON v.resource=r.id WHERE r.source=?
    )
    SELECT max(invalid) invalid, sum(missing) missing, max(missingEpoch) newest FROM (
      SELECT count(v.id)=0 missing,
        CASE WHEN count(v.id)=0 THEN json_extract(s.plan,'$.policyEpoch') END missingEpoch,
        (count(v.id)>1 OR (count(v.id)=1 AND (v.revision<>s.name OR v.deleted<>0 OR v.start<>0))
          OR s.state<>'complete' OR s.cursor<>1
          OR json_extract(s.plan,'$.manifest.connector') IS NOT 'owner-memory'
          OR json_type(s.plan,'$.policyEpoch') IS NOT 'integer'
          OR json_extract(s.plan,'$.policyEpoch') NOT BETWEEN 1 AND ?
          OR json_extract(s.plan,'$.scan') IS NOT s.name
          OR json_extract(s.plan,'$.binding') IS NOT a.binding
          OR EXISTS(SELECT 1 FROM receipts x WHERE x.scan=s.id AND x.start<>0)
          OR b.scan IS NULL OR json_extract(b.receipt,'$.next') IS NOT 1
          OR json_extract(b.receipt,'$.state') IS NOT 'complete') invalid
      FROM scans s JOIN sources a ON a.id=s.source
      LEFT JOIN local_versions v ON v.scan=s.id
      LEFT JOIN receipts b ON b.scan=s.id AND b.start=0
      WHERE s.source=? GROUP BY s.id
    )`, id, epoch, id)!;
  if (summary.invalid) return "incomplete memory history: malformed scan";
  const invalid = db.one<{ n: number }>(`SELECT count(v.id) n FROM resources r LEFT JOIN versions v ON v.resource=r.id
      LEFT JOIN scans s ON s.id=v.scan WHERE r.source=? GROUP BY r.id
      HAVING count(v.id)=0 OR count(v.id)>? OR r.stream<>'topics' OR max(v.id) IS NOT r.head
        OR max(s.source IS NOT r.source)`, id, db.segmented ? copyLimit : historyLimit);
  if (invalid) return invalid.n > (db.segmented ? copyLimit : historyLimit)
    ? "invalid memory history: history limit" : "invalid memory history";
  if (!summary.missing) return null;
  if (summary.newest === epoch || (!assumeMark && !db.one("SELECT 1 FROM suppressed LIMIT 1"))) {
    return inconsistent;
  }
  return ambiguous;
}

const ambiguous = "incomplete memory history: ambiguous gap";
const inconsistent = "incomplete memory history: gap inconsistent with forget";

// Ordinary access retains compatibility with historical forgets. Absence
// of a definite error does not certify completeness.
function historyIssue(db: Db, src: Ledger) {
  const issue = ledgerIssue(db, src);
  return issue === ambiguous ? null : issue;
}

export function checkHistory(db: Db, src: Ledger) {
  const issue = historyIssue(db, src);
  if (issue) throw Error(issue);
}

// Only memoize successful checks on a single connection. Authorization and
// the first source read have already pinned this transaction's snapshot.
// data_version observes other connections even without a stamp change.
// total_changes invalidates after writes through this connection.
const checked = new WeakMap<Db, { version: number; changes: number; sources: Set<number> }>();
export function checkReadHistory(db: Db, src: Ledger) {
  const version = db.one<{ data_version: number }>("PRAGMA data_version")!.data_version;
  const changes = db.one<{ n: number }>("SELECT total_changes() n")!.n;
  let entry = checked.get(db);
  if (!entry || entry.version !== version || entry.changes !== changes) {
    entry = { version, changes, sources: new Set() };
    checked.set(db, entry);
  }
  if (entry.sources.has(src.id)) return;
  checkHistory(db, src);
  entry.sources.add(src.id);
}

function ledgers(db: Db) {
  return db.all<Ledger & { binding: string }>(
    "SELECT id,binding,generation,epoch FROM sources WHERE json_extract(binding,'$.channel')='memory'")
    .filter(row => ownerMemory(JSON.parse(row.binding)));
}

export function checkRestoreHistory(db: Db) {
  // Do not stop at the first ambiguous ledger. Restoration advances every
  // grant epoch, which could otherwise mask a loss in a different one.
  for (const row of ledgers(db)) checkHistory(db, row);
}

export function checkForgetHistory(db: Db, selected: number) {
  // Forget advances the selected epoch and may introduce the first mark
  // across the entire vault. Neither should disguise a known loss.
  const first = !db.one("SELECT 1 FROM suppressed LIMIT 1");
  for (const row of ledgers(db)) {
    if (row.id === selected) checkHistory(db, row);
    else if (first && historyIssue(db, row) === inconsistent) {
      requireThat(ledgerIssue(db, row, true) !== ambiguous, inconsistent);
    }
  }
}

// A null result only clears this structural check. Authentication, freshness
// and full verification of the staged backup remain mandatory.
export function memoryCopyIssue(db: Db, key?: string) {
  if (db.segmented) return "already segmented";
  const sources = db.all<Ledger & { binding: string }>(
    "SELECT id,binding,generation,epoch FROM sources" + (key === undefined ? " ORDER BY id" : " WHERE binding=?"),
    ...(key === undefined ? [] : [key]));
  for (const row of sources) {
    if (!ownerMemory(JSON.parse(row.binding))) continue;
    const issue = ledgerIssue(db, row);
    if (issue) return issue;
  }
  return null;
}

// Repeat inside the unpublished restore transaction, even after a live check.
export function segmentCopy(db: Db) {
  const issue = memoryCopyIssue(db);
  if (issue) throw Error(issue);
  db.sql.exec(`CREATE TABLE memory_segments(
    resource INTEGER NOT NULL REFERENCES resources ON DELETE CASCADE,
    part INTEGER NOT NULL CHECK(part IN (0,1)),
    entries INTEGER NOT NULL CHECK(entries BETWEEN 1 AND ${historyLimit}),
    first INTEGER NOT NULL, last INTEGER NOT NULL,
    PRIMARY KEY(resource,part)
  ) STRICT, WITHOUT ROWID`);
  for (const { id, binding } of db.all<{ id: number; binding: string }>("SELECT id,binding FROM sources")) {
    if (!ownerMemory(JSON.parse(binding))) continue;
    db.run(`INSERT INTO memory_segments
      SELECT r.id,0,count(*),min(v.id),max(v.id) FROM resources r
      JOIN versions v ON v.resource=r.id WHERE r.source=? GROUP BY r.id`, id);
  }
  db.sql.exec("PRAGMA application_id=" + segmentedApplication + "; PRAGMA user_version=" + segmentedVersion);
}

// Same transaction as the immutable version and its head. No explicit
// rollover event, extra owner action or extra storage of the quoted text.
export function appendSegment(db: Db, resource: number, previous: number | null, version: number) {
  const page = db.one<Page>("SELECT * FROM memory_segments WHERE resource=? ORDER BY part DESC LIMIT 1", resource);
  requireThat((page?.last ?? null) === previous, "invalid memory history");
  if (!page || page.entries === historyLimit) {
    requireThat(!page || page.part === 0, "history limit");
    db.run("INSERT INTO memory_segments VALUES(?,?,1,?,?)", resource, page ? 1 : 0, version, version);
  } else {
    db.run("UPDATE memory_segments SET entries=entries+1,last=? WHERE resource=? AND part=?",
      version, resource, page.part);
  }
}

// Check the entire directory, including the lookahead and the actual head,
// before any caller can resolve even a historical cutoff from these rows.
export function segmentedRevisions(db: Db, resource: number, head: number) {
  const pages = db.all<Page>("SELECT * FROM memory_segments WHERE resource=? ORDER BY part LIMIT 3", resource);
  requireThat(pages.length >= 1 && pages.length <= 2, "invalid memory history");
  const rows: Revision[] = [];
  for (const [part, page] of pages.entries()) {
    const slice = db.all<Revision>(`SELECT id,revision,deleted FROM versions
      WHERE resource=? AND id>? ORDER BY id LIMIT ?`, resource, rows.at(-1)?.id ?? 0, historyLimit + 1);
    const more = part + 1 < pages.length;
    requireThat(page.part === part && page.entries >= 1 && page.entries <= historyLimit &&
      (!more || page.entries === historyLimit) && slice.length === page.entries + Number(more) &&
      slice[0]?.id === page.first && slice[page.entries - 1]?.id === page.last &&
      slice.every(row => !row.deleted), "invalid memory history");
    rows.push(...slice.slice(0, page.entries));
  }
  requireThat(rows.at(-1)?.id === head, "invalid memory history");
  return rows;
}

export function verifySegments(db: Db) {
  for (const row of db.stmt(`SELECT r.id,r.head,s.binding FROM resources r JOIN sources s ON s.id=r.source
    WHERE json_extract(s.binding,'$.channel')='memory' OR EXISTS
      (SELECT 1 FROM memory_segments m WHERE m.resource=r.id)`).iterate()) {
    if (ownerMemory(JSON.parse(String(row.binding)))) segmentedRevisions(db, Number(row.id), Number(row.head));
    else requireThat(!db.one("SELECT 1 FROM memory_segments WHERE resource=?", Number(row.id)), "invalid memory source");
  }
}
