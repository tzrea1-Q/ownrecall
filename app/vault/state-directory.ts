// Owner-only metadata for a closed set of channels in one namespace. Derive
// membership and version identity in the same snapshot as their vault stamp.
import { Binding, origin } from "@ownrecall/contract";
import { requireThat, type Db, type Source } from "./database.ts";
import { bindingKey } from "./writer.ts";
import { ownerMemory } from "./segments.ts";

type State = { native: string; origin: Uint8Array; head: number; deleted: number };
type Location = { id: number; key: string; head: number; binding: Binding; epoch: number };

export function stateDirectory(db: Db, approved: readonly Binding[]) {
  return db.readGrant(() => collect(db, approved));
}

function collect(db: Db, approved: readonly Binding[], members?: Source[]) {
  const meta = db.meta();
  requireThat(!meta.dirty, "owner maintenance required");
  const scope = Binding.parse(approved[0]);
  const same = (b: Binding) => b.vault === scope.vault && b.provider === scope.provider &&
    b.account === scope.account && b.device === scope.device && b.profile === scope.profile;
  const allowed = new Set<string>();
  for (const input of approved) {
    const name = bindingKey(meta, input);
    const binding = Binding.parse(JSON.parse(name));
    requireThat(same(binding) && !ownerMemory(binding) && !allowed.has(name), "invalid state scope");
    allowed.add(name);
  }
  const rows: Location[] = [];
  const used = new Set<number>();
  for (const src of db.all<Source>("SELECT * FROM sources")) {
    const binding = Binding.parse(JSON.parse(src.binding));
    if (!same(binding)) continue;
    const states = db.all<State>(`SELECT r.native,r.origin,r.head,v.deleted FROM resources r
      LEFT JOIN versions v ON v.id=r.head AND v.resource=r.id
      WHERE r.source=? AND r.stream='states'`, src.id);
    if (!states.length) continue;
    requireThat(allowed.has(src.binding), "unapproved source");
    requireThat(src.enabled === 1, "source denied");
    members?.push(src);
    for (const state of states) {
      const id = Number(state.native);
      requireThat(Number.isSafeInteger(id) && id >= 0 && String(id) === state.native &&
        Number.isSafeInteger(state.head) && (state.deleted === 0 || state.deleted === 1), "invalid state head");
      const key = origin(binding, { stream: "states", nativeId: state.native });
      requireThat(Buffer.from(state.origin).toString("hex") === key, "invalid state identity");
      if (state.deleted) continue;
      requireThat(!used.has(id), "duplicate state ordinal");
      used.add(id);
      rows.push({ binding, key, id, epoch: src.epoch, head: state.head });
    }
  }
  return { stamp: meta.stamp, rows: rows.sort((a, b) => a.id - b.id) };
}

type Marks = { receipts: number; forgotten: number };
type Base = Marks & { ids: string; features: readonly Location[] };

// Bound to one open owner connection. The writer appends a receipt in every
// head-changing transaction (even another batch of the same scan). Forget
// appends a suppression mark for every removed resource. Neither ledger is
// pruned. Revisit this proof before adding compaction or a new write path.
export function watchStateDirectory(db: Db, inputs: readonly Binding[]) {
  const approved = inputs.map(b => Binding.parse(b));
  let base: Base | undefined;
  return () => db.readGrant(() => {
    const meta = db.meta();
    requireThat(!meta.dirty, "owner maintenance required");
    const marks = db.one<Marks>(`SELECT (SELECT count(*) FROM receipts) AS receipts,
      (SELECT count(*) FROM suppressed) AS forgotten`)!;
    const previous = base;
    let members: Source[];
    let refresh: "full" | "grants";
    if (previous && marks.receipts === previous.receipts && marks.forgotten === previous.forgotten) {
      refresh = "grants";
      // Include sources with tombstones only. Empty registrations cannot add
      // states without a new receipt. Never take source IDs from the caller.
      members = db.all<Source>("SELECT * FROM sources WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
        previous.ids);
      requireThat(JSON.stringify(members.map(m => m.id)) === previous.ids, "missing source");
    } else {
      refresh = "full";
      members = [];
      const { rows } = collect(db, approved, members);
      members.sort((a, b) => a.id - b.id);
      // A feature slot retains its original epoch solely as a P14 cache tag.
      // Keep unchanged slots across unrelated writes, never across forget.
      const prior = previous?.forgotten === marks.forgotten ? previous.features : [];
      let at = 0;
      for (const [i, row] of rows.entries()) {
        while (at < prior.length && prior[at]!.id < row.id) at++;
        const old = prior[at];
        if (old && old.key === row.key && old.head === row.head) rows[i] = old;
        else {
          Object.freeze(row.binding);
          Object.freeze(row);
        }
      }
      base = { ...marks, ids: JSON.stringify(members.map(m => m.id)), features: Object.freeze(rows) };
    }
    // Only the live source epochs fence requests. No stored feature or epoch
    // can authorize reads. The reader is reacquired inside the ranking snapshot.
    const grants = JSON.stringify(members.map(m => {
      requireThat(m.enabled === 1 && Number.isSafeInteger(m.epoch) && m.epoch > 0, "source denied");
      return [m.id, m.epoch];
    }));
    return { stamp: meta.stamp, features: base!.features, grants, refresh };
  });
}
