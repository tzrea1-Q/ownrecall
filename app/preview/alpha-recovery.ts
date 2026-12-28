import { closeSync, fsyncSync, lstatSync, openSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { z } from "zod/v4";
import { Vault, vaultFilename } from "@ownrecall/vault";
import { projectIdentity } from "./alpha-mcp.ts";
import { memory, vaultId } from "./alpha-owner.ts";
import { check, decode, snapshot } from "./records.ts";

// A trusted POSIX owner stops writers first. This command never upgrades an
// old library or promotes an isolated copy to the active project.
const witness = z.strictObject({
  schema: z.literal("ownrecall.alpha.backup/1"), root: z.string(), identity: z.string(),
  stamp: z.string().regex(/^[a-f0-9]{64}$/), revisions: z.int().nonnegative(), state: z.string(),
});
type Witness = z.infer<typeof witness>;

function privatePath(path: string, directory: boolean) {
  const info = lstatSync(path);
  const required = directory ? 0o500 : 0o400;
  check(info.uid === process.geteuid?.() && !(info.mode & 0o077) && (info.mode & required) === required &&
    (directory ? info.isDirectory() : info.isFile() && info.nlink === 1), "recovery permissions");
  return info;
}

function folder(path: string) {
  const full = resolve(path);
  privatePath(full, true);
  return realpathSync.native(full);
}

function location(path: string) {
  const full = resolve(path);
  return join(folder(dirname(full)), basename(full));
}

function guardFile(path: string) {
  const inspect = () => {
    check(location(path) === path, "recovery paths");
    return privatePath(path, false);
  };
  const info = inspect();
  return { info, verify() {
    const now = inspect();
    check(info.dev === now.dev && info.ino === now.ino && info.size === now.size &&
      info.ctimeMs === now.ctimeMs && info.mtimeMs === now.mtimeMs, "recovery inputs");
  } };
}

function files(archive: string, key: string, state: string) {
  const paths = { archive: location(archive), key: location(key), state: location(state) };
  return { ...paths, receipt: paths.state + ".restore" };
}

function separate(root: string, paths: ReturnType<typeof files>, target?: string) {
  const dirs = [root, dirname(paths.archive), dirname(paths.key), dirname(paths.state)];
  if (target) dirs.push(target);
  for (const [index, dir] of dirs.entries()) {
    for (const other of dirs.slice(0, index)) {
      check(dir !== other && !dir.startsWith(other + sep) && !other.startsWith(dir + sep), "recovery paths");
    }
  }
}

function absent(path: string, reason = "target exists") {
  check(!lstatSync(path, { throwIfNoEntry: false }), reason);
}

function identity(root: string) {
  check(folder(root) === root, "recovery state");
  privatePath(join(root, vaultFilename), false);
  return projectIdentity(root).session;
}

function observe(root: string) {
  const session = identity(root);
  const view = Vault.inspectOwner(root, vaultId);
  try {
    const stamp = view.stamp();
    check(identity(root) === session, "recovery state");
    return { root, identity: session, stamp };
  } finally { view.close(); }
}

function current(record: Witness) {
  const live = observe(record.root);
  check(live.identity === record.identity, "recovery state");
  check(live.stamp === record.stamp, "stale snapshot");
}

function seal(db: Vault, paths: ReturnType<typeof files>, stamp: string) {
  const key = Vault.newBackupKey();
  try {
    writeFileSync(paths.key, key, { flag: "wx", mode: 0o600, flush: true });
    const stored = guardFile(paths.key);
    check(db.backup(paths.archive, key) === stamp, "stale snapshot");
    stored.verify();
    return stored;
  } finally { key.fill(0); }
}

export function backup(directory: string, archive: string, keyFile: string, state: string) {
  const root = folder(directory);
  const paths = files(archive, keyFile, state);
  separate(root, paths);
  for (const path of Object.values(paths)) absent(path);
  // Require the current format before opening a writer for VACUUM INTO.
  const live = observe(root);
  const db = Vault.open(root, vaultId);
  try {
    check(identity(root) === live.identity && db.stamp() === live.stamp, "stale snapshot");
    const revisions = db.verifyForBackup();
    const record = witness.parse({ schema: "ownrecall.alpha.backup/1", ...live, revisions, state: paths.state });
    const stored = seal(db, paths, live.stamp);
    const sealed = guardFile(paths.archive);
    current(record);
    check(location(paths.state) === paths.state, "recovery paths");
    writeFileSync(paths.state, JSON.stringify(record), { flag: "wx", mode: 0o600, flush: true });
    privatePath(paths.state, false);
    stored.verify();
    sealed.verify();
    current(record);
    return { ok: true, backedUp: true, revisions };
  } finally { db.close(); }
}

export function restore(directory: string, archive: string, keyFile: string, state: string) {
  const target = location(directory);
  absent(target);
  const paths = files(archive, keyFile, state);
  absent(paths.receipt, "recovery claimed");
  const proof = guardFile(paths.state);
  const raw = decode(snapshot(paths.state, 16_384, proof.info));
  const record = witness.parse(JSON.parse(raw));
  check(record.state === paths.state && JSON.stringify(record) === raw, "recovery state");
  separate(record.root, paths, target);
  // The original is still authoritative, even after an older client writes.
  // A state file by itself cannot prove that no later revocation occurred.
  current(record);
  const sealed = guardFile(paths.archive);
  const stored = guardFile(paths.key);
  check(stored.info.size === 32, "recovery inputs");
  const key = snapshot(paths.key, 32, stored.info);
  try {
    // Claim before decrypting. Even a crash after publication leaves a
    // reservation. Only a fully verified, locked-down copy gets a receipt.
    const fd = openSync(paths.receipt, "wx", 0o600);
    try {
      fsyncSync(fd);
      const reservation = guardFile(paths.receipt);
      const copy = Vault.restore(target, vaultId, paths.archive, key, record.stamp);
      try {
        const stamp = copy.stamp();
        const session = identity(target);
        const revisions = copy.verify();
        const { sources } = copy.ownerInventory(memory);
        check(revisions === record.revisions && sources.every(s => !s.enabled), "recovery state");
        for (const file of [proof, sealed, stored, reservation]) file.verify();
        current(record);
        check(stamp !== record.stamp && copy.stamp() === stamp && identity(target) === session &&
          location(target) === target, "recovery state");
        const receipt = { schema: "ownrecall.alpha.restore/1", root: target, identity: session, stamp };
        writeFileSync(fd, JSON.stringify(receipt));
        fsyncSync(fd);
        return { ok: true, restored: true, revisions, allSourcesDisabled: true };
      } finally { copy.close(); }
    } finally { closeSync(fd); }
  } finally { key.fill(0); }
}
