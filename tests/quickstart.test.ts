import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import release from "../release.json" with { type: "json" };
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../scripts/try-alpha.mjs", import.meta.url));

function trial(args: string[], flags: string[] = [], unreadable = false) {
  const dir = mkdtempSync(join(tmpdir(), "trial α "));
  try {
    const local = "not-a-user-record.zip";
    writeFileSync(join(dir, local), Buffer.alloc(release.size));
    if (unreadable) chmodSync(join(dir, local), 0);
    const result = spawnSync(process.execPath, [...flags, entry, ...args], {
      cwd: dir, encoding: "utf8", timeout: 10000,
      env: { HOME: dir, TMPDIR: dir, PATH: process.env.PATH }
    });
    assert.ifError(result.error);
    assert.deepEqual(readdirSync(dir), [local]);
    assert.ok(!result.stderr.includes(dir) && !result.stdout.includes(dir));
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a path or explicit download is required before trying the Alpha", () => {
  const help = trial(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--download/);
  for (const args of [[], ["--download", "other.zip"], ["--latest"]]) {
    const run = trial(args);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /usage/);
  }
});

test("failure to read an archive is not a checksum mismatch", {
  skip: !process.getuid || process.getuid() === 0
}, () => {
  const run = trial(["not-a-user-record.zip"], [], true);
  assert.equal(run.status, 1);
  assert.match(run.stderr, / · archive\n/);
  assert.doesNotMatch(run.stderr, /digest|not-a-user-record/);
});

test("a disabled runtime stops even an explicit download before it touches the network", () => {
  for (const flag of ["--no-experimental-strip-types", "--no-experimental-sqlite"]) {
    const run = trial(["--download"], [flag]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /runtime/);
    assert.match(run.stderr, /24\.12/);
  }
});

test("a missing or modified archive fails before extraction without echoing a private filename", () => {
  for (const [file, step] of [["not-a-user-record.zip", "digest"], ["not-present.zip", "archive"]] as const) {
    const run = trial([file]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(step));
    assert.equal(run.stdout, "");
    assert.ok(!run.stderr.includes(file));
    assert.ok(!run.stderr.includes("ExperimentalWarning"));
  }
});
