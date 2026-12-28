import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sample } from "../packages/preview/src/samples.ts";

test("fixed transfer scenarios reproduce the checked-in outcomes through scoped MCP", () => {
  const replay = spawnSync(process.execPath, ["research/repro/transfer.mjs"], { encoding:"utf8" });
  assert.equal(replay.status, 0, replay.stderr);
  const expected = JSON.parse(readFileSync("research/evidence/transfer.json","utf8"));
  assert.deepEqual(JSON.parse(replay.stdout), expected);
  assert.equal(expected.totals.reviewed.correct,400);
  assert.equal(expected.totals.reviewed.failedAbstentions,0);
});

test("multi-revision replay, reopen, verification and scoped reads", () => {
  const check = spawnSync(process.execPath, ["research/repro/history.mjs","--quick"], {encoding:"utf8"});
  assert.equal(check.status,0,check.stderr);
  assert.match(check.stdout,/^4\t300\t/m);
});

test("local doctor and batch reporting keep paths, identifiers and failed input private", t => {
  const dir = mkdtempSync(join(tmpdir(), "ownrecall-local-check-"));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const run = (status: number, ...args: string[]) => {
    const result = spawnSync(process.execPath, ["packages/preview/src/cli.ts", ...args], {
      encoding:"utf8", env:{...process.env,TMPDIR:dir,TEMP:dir,TMP:dir},
    });
    assert.equal(result.status,status,result.stderr);
    assert.doesNotMatch(result.stdout+result.stderr,/do-not-emit|private-version|approved|640 px|\b[a-f0-9]{64}\b/);
    assert(!result.stdout.includes(dir) && !result.stderr.includes(dir));
    return result.stdout;
  };
  const doctor = JSON.parse(run(0,"doctor"));
  assert(doctor.ok && doctor.synthetic && doctor.requiresHumanReview);
  assert.equal(doctor.results.length,5);
  for (const result of doctor.results) {
    assert.equal(result.records,result.verified);
    assert.equal(result.repeatGrowthBytes,0);
  }
  assert.equal(doctor.results[0].counts.branches,1);
  assert.deepEqual(readdirSync(dir),[]);
  const good = join(dir,"do-not-emit-good");
  const bad = join(dir,"do-not-emit-bad");
  writeFileSync(good,sample("dsh"));
  writeFileSync(bad,'{"secret":"do-not-emit"');
  const mixed = JSON.parse(run(1,"report-batch","codex","unknown",bad,"dsh","1.2.3",good,
    "chatgpt","unknown",join(dir,"do-not-emit-missing")));
  assert(!mixed.ok && !mixed.synthetic && mixed.requiresHumanReview);
  assert.deepEqual(mixed.results[0],{ok:false,format:"codex",step:"replay"});
  assert.deepEqual(mixed.results[2],{ok:false,format:"chatgpt",step:"snapshot"});
  assert.equal(mixed.results[1].counts.users,1);
  assert.equal(mixed.results[1].counts.assistants,1);
  assert.equal(mixed.results[1].release,"1.2.3");
  assert.equal(JSON.parse(run(0,"report-batch","dsh","unknown",good)).ok,true);
  assert.equal(run(1,"doctor",good),"");
  assert.equal(run(1,"report-batch","dsh","unknown",good,"dsh","unknown",bad),"");
  assert.equal(run(1,"report-batch","dsh","private-version",good),"");
  assert.equal(run(1,"report-batch","markdown","unknown",good),"");
  assert.deepEqual(readdirSync(dir).sort(),["do-not-emit-bad","do-not-emit-good"]);
  assert.deepEqual(readFileSync(good),sample("dsh"));
});
