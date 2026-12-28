# P1 local evidence store

[中文评审与对照实验](storage.zh-CN.md) · [Implementation](../packages/vault/src/index.ts) · [Regression tests](../tests/vault.test.ts) · [Disk measurements](../research/evidence/storage.tsv)

This experimental TypeScript workspace accepts validated [v1 inputs](input-v1.md). Use Node.js 24.12+ in the 24.x line with SQLite FTS5, dbstat and Zstandard. For file inputs and the separate read-only stdio host, see the [P2 preview](preview.md). Use synthetic data on a private local volume. See [security boundaries](../SECURITY.md).

## Schema 4 upgrade

Stop other processes and verify a current backup, recovery key and trusted stamp before opening an older vault. Allow space for another revision table, indexes and WAL. The first owner open migrates in a transaction with foreign key checks before commit. The read-only server requires an upgraded vault. Run `verify()` after migration. Use `compact()` to reclaim free pages. Older binaries require recovery from their pre-upgrade backup, with separate reconciliation of later writes.

Canonical lowercase 64-digit SHA-256 IDs take 32 bytes. Other IDs retain their original text. A virtual column preserves the public revision. Version 4 replaces the resource index and duplicate trigger in the same transaction. The index narrows each historical lookup by resource and the last four characters of the public revision. Both reads and uniqueness checks compare the full revision. Short or colliding suffixes are valid and can cost more per write. A current read follows the head directly. The upgrade from version 3 retains the table, external IDs and owner stamp. Use a verified pre-upgrade backup to return to version 3. History readers may enumerate up to 256 revisions of one live resource at a time. Oversized histories fail as a unit. [Measurements and limitations](results.zh-CN.md) include both write time and storage. The optional prefix checkpoint stores source-specific metadata including session identity, bound to the grant epoch and snapshot generation. A forget clears it.

## Try it

From a checkout with `npm ci --ignore-scripts` completed, run this ES module from the repository root with `node --input-type=module` on stdin. All files created by this example are temporary.

~~~js
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Vault, preview } from "@ownrecall/vault";
import { fixtures } from "./packages/replay/src/fixtures.ts";
import { read } from "./packages/replay/src/readers.ts";

const f = fixtures.find(f => f.name === "log");
const plan = f.plan;
const batch = read(plan, f.name, f.input);
console.log(preview(plan, batch));
const dir = mkdtempSync(join(tmpdir(), "ownrecall-"));
const vault = Vault.create(join(dir, "store"), plan.binding.vault);
try {
  vault.register(plan.binding);
  const receipt = vault.commit(plan, batch, { generation: 1 });
  const reader = vault.reader(plan.binding);
  const [ref] = reader.search("缩图");
  console.log(receipt.state, receipt.next, reader.read(ref.key, ref.revision));
  console.log(vault.verify(), vault.stats());
} finally {
  vault.close();
  rmSync(dir, { recursive: true, force: true });
}
~~~

Expect one item. A partial line leaves the checkpoint at byte 140. The approved source binding, original input bytes and write authority must remain with the host.

## Host contract

| Operation | Guarantees and host obligations |
| --- | --- |
| Create and reopen | `Vault.create(newDirectory, id)` needs an existing trusted parent and creates a fresh store. `Vault.open(directory, id)` checks identity and migrates known versions transactionally. Keep the id unique. Make a verified backup before upgrades. Schema v1 contains evidence, v2 adds rebuildable search. |
| Authorize | Use `preview(plan, batch)` for a content-free count and loss summary. The owner reviews source and scope separately, issues a plan and calls `register(binding)` to obtain its policy epoch. Validate operation intent outside the connector. |
| Commit | Use a fresh opaque scan ID and strictly increasing positive generation per binding. Send all batches for a scan with its generation. Only acknowledge after `commit` returns. The durable P0 receipt covers the canonical wire payload. Original hashes and prefix witnesses have a separate replay check. |
| Retry | `checkpoint(binding, scan)` and `losses(binding, scan, start)` expose the cursor and loss ledger. Retry an identical committed batch after a lost acknowledgement. Superseded scans cannot append. A new generation can rescan from zero. Nonzero restarts require an incomplete byte stream, same manifest and epoch, and a verified prefix. The host computes `prefix.before` and `prefix.after` as SHA-256 over source bytes at each boundary, including the initial empty prefix. Recompute from the new input before resuming. |
| Revise | `expectedHeads` maps origin hashes to the current revision for the first new change to each existing resource in a batch. The trusted host orders revisions. Equal IDs with different bytes or locators conflict. Replaying a known revision leaves the current head unchanged. Represent a return to a previous value with a fresh revision ID. Parents are immutable within a stream. |
| Preserve | `originals` maps locators to exact byte arrays within a batch. Attach only bytes with the same retention and authorization scope as the item. Limits include 16 MiB per original, 32 MiB for serialized items plus originals per batch, and the v1 schema limits. Large media needs a later design. |
| Read | Pass a scoped `reader(binding)` to trusted code. `search(query, limit)` returns up to 100 references in descending current-version insertion order. `read(key, revision)` checks the reference again. Enable `history` or `originals` explicitly for `read` or `original(ref)`. Default grant lifetime is five minutes, maximum one hour. Each operation uses one SQLite snapshot. |
| Revoke | `setAccess(binding, false)` bumps the epoch and rejects new reads, exports and writes. Re-enabling requires an owner decision, fresh readers and fresh plans. Already returned bytes and operations with an existing snapshot cannot be recalled. |
| Delete | An explicit source tombstone hides the resource including previous revisions while the tombstone is current. History remains in the database. Absence from a scan has no deletion meaning. |
| Forget | Review `previewForget({ binding, key })`, then pass the same scope and preview to `forget`. This removes the tree and every revision, redacts all loss locators for that binding, clears pending marks, invalidates grants and rebuilds search. HMAC markers block future imports of the same origins. Other origins sharing the bytes survive. Suppression cannot recognize a renamed or independently copied resource. |
| Maintain | `verify()` checks SQLite, references, heads, checkpoints, block and revision checksums, and internal FTS integrity. Run `reindex()` if the lexical index is missing entries. `reindex(false)` drops postings while retaining a scan path. `compact()` optimizes, vacuums and checkpoints. Schedule maintenance with space for temporary copies and no competing writers. |

### Storage and search

The writer can reuse up to 1,024 exact short texts (128 UTF-16 units or fewer) within one batch. This optimization excludes original bytes and the plain profile. A suppression check is skipped only if the suppression table is empty inside the same write transaction.

The default `balanced` profile shares byte-identical blocks within one vault, indexes a unique text block once and selects Zstandard only for blocks of at least 128 bytes with savings above 8 bytes. Text bytes use JSON string encoding to keep whitespace, escaped controls and original Unicode intact. Original binary bytes occupy a distinct namespace. Each occurrence retains its own resource, revision, role, order and source. The revision header stores locator, time, kind and role. Stable identity and graph fields are reconstructed through references.

Queries normalize Unicode with NFKC, fold case and check a literal substring within one block. ASCII letter and digit runs use component boundaries. Adjacent Han pairs and ASCII terms narrow the candidates. Single characters and inputs with no usable terms fall back to scans. Search never interprets user text as FTS syntax. Results include current accessible versions only. Source attribution, approval, negation and factual validity must be checked against the returned evidence. No semantic or temporal reasoner runs here.

`archive` disables postings. `plain` and `dedup` are control profiles for [the benchmark](../packages/vault/bench.ts). Run `npm run bench:vault` for all 16 combinations or append `-- --quick` for a smoke test. Each run compares the original objects and optional bytes before and after encrypted recovery and checks query references. Timing and allocation vary by host.

### Portability and disaster recovery

- `export(binding, newPath, includeOriginals = false)` writes **plaintext** JSON Lines for one enabled binding. The header identifies the format and scope. Records contain available revision history for resources with a live head, scan, manifest and optional base64 originals. The final record counts revisions and hashes every preceding byte including newlines. An export omits recovery state and grants.
- Generate a random 32-byte key with `Vault.newBackupKey()`. Store the key outside the vault. `backup(newPath, key)` encrypts a consistent SQLite snapshot with AES-256-GCM and returns its state stamp. It omits search postings. Files are created without replacing existing paths. The destination must support hard links.
- Keep the **latest trusted stamp** in separate durable state under exclusive host control. Initialize it from `stamp()` and refresh it after every state-changing write, including access changes, forgetting and restore. Serialize updates, keep recovery disabled across an interrupted update, and compare the backup stamp with the trusted state. A stale backup cannot restore even if the only change was an append. Take a new backup after writes. P1 has no external stamp manager or rollback-resistant hardware integration.
- `Vault.restore(newDirectory, id, path, key, currentStamp)` authenticates the file, rejects stale state, rebuilds search, checks the database and disables all sources before publication. Persist the new stamp and review each binding before enabling it. Never derive currentStamp from the backup being tested. A caller who can roll back both stamp and backup can defeat this check.
- Live SQLite files, journals, temporary snapshots and exports require OS protection. Interrupted work can leave private staging directories. Remove obsolete copies and manage old backup keys separately. No guarantee of physical erasure or recovery from full host compromise is made.
