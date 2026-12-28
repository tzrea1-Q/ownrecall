/** Try the pinned release without loading any research code or user configuration. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const version = "v0.1.0-alpha.1";
const name = "OwnRecall_Local_Alpha.zip";
const size = 265036;
const digest = "b6fbe4419dd7ef2e7af5f35ea35c7147151f92dd5abf5895e6eff0f8ebc16751";
const usage = "usage: node scripts/try-alpha.mjs --download | ./OwnRecall_Local_Alpha.zip";
const help = {
  runtime: "Use Node.js 24.12–24.x on macOS or Linux with TypeScript and SQLite enabled. 请先检查 Node 版本和内置功能。",
  archive: "Check the product ZIP path and read permissions. 请检查成品 ZIP 的文件路径和读取权限。",
  download: "Download failed. Get the product ZIP from GitHub and run with its path. 请手动下载后使用离线模式。",
  digest: "Wrong file or SHA-256. Nothing was run. 请从对应发布页重新获取成品包。",
  temporary: "Check temporary storage and permissions. 请检查临时目录是否可写。",
  unpack: "Check that unzip is installed. 请确认 unzip 命令可用。",
  install: "The installed files did not pass verification. 请检查安装环境。",
  handoff: "Synthetic handoff failed. Keep clients disconnected. 合成交接未通过，请勿连接客户端。",
  cleanup: "Temporary files could not be removed. 临时文件清理失败。"
};

let step = "runtime";

function requireMatch(ok) {
  if (!ok) throw new Error(step);
}

function local(path) {
  step = "archive";
  const file = lstatSync(path);
  requireMatch(file.isFile());
  if (file.size !== size) {
    step = "digest";
    throw new Error(step);
  }
  return readFileSync(path);
}

async function download() {
  step = "download";
  const url = "https://github.com/tzrea1-Q/ownrecall/releases/download/" + version + "/" + name;
  const signal = AbortSignal.timeout(45_000);
  let response = await fetch(url, { redirect: "manual", signal });
  if (response.status === 302) {
    const location = new URL(response.headers.get("location") || "", url);
    await response.body?.cancel();
    requireMatch(location.origin === "https://release-assets.githubusercontent.com");
    response = await fetch(location, { redirect: "error", signal });
  }
  requireMatch(response.status === 200);
  const parts = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.length;
    requireMatch(received <= size);
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

function exercise(root, bytes) {
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  // Extract exactly the bytes that were checked, regardless of changes to the original file.
  writeFileSync(join(root, name), bytes, { mode: 0o600, flag: "wx" });
  const env = { HOME: home, TMPDIR: root, TMP: root, TEMP: root, PATH: process.env.PATH };
  const options = { env, timeout: 60_000, encoding: "utf8", maxBuffer: 65536 };
  step = "unpack";
  const unzip = spawnSync("unzip", ["-q", name], { ...options, cwd: root });
  requireMatch(!unzip.error && unzip.status === 0);
  function check(command) {
    const result = spawnSync(process.execPath, ["ownrecall.mjs", command], {
      ...options, cwd: join(root, "OwnRecall_Local_Alpha")
    });
    requireMatch(!result.error && result.status === 0);
    const data = JSON.parse(result.stdout);
    requireMatch(data.ok === true);
    return data;
  }
  step = "install";
  const install = check("--check-install");
  requireMatch(install.scope === "node-and-bundled-files" && install.files === 117);
  step = "handoff";
  const result = check("self-check");
  requireMatch(result.synthetic === true && result.approval === "scripted" && result.transport === "stdio" &&
    JSON.stringify(result.configurations) === '["codex","claude-code"]' &&
    result.before === "我们决定使用 800 像素。" && result.corrected === "我们决定改用 640 像素。" &&
    result.staleRefRejected === true && result.afterRevocationAndRestart === "unknown" &&
    result.independent === "代码已实现 640 像素，部署未知。" && result.afterWithdrawal === "unknown");
}

async function run(input) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  requireMatch(["darwin", "linux"].includes(process.platform) && major === 24 && minor >= 12 &&
    process.features.typescript && isBuiltin("node:sqlite"));
  const bytes = input === "--download" ? await download() : local(input);
  step = "digest";
  requireMatch(bytes.length === size && createHash("sha256").update(bytes).digest("hex") === digest);

  step = "temporary";
  const root = mkdtempSync(join(realpathSync(tmpdir()), "ownrecall-trial-"));
  try {
    exercise(root, bytes);
  } finally {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      step = "cleanup";
      throw error;
    }
  }
  console.log([
    "PASS · OwnRecall Local Alpha " + version + " · Synthetic trial / 合成试用",
    "width   800 → 640 → unknown  (revoked and restarted / 撤权重启后)",
    "build   640 implemented, deployment unknown / 已实现 640，部署未知",
    "        unknown after withdrawal / 撤回独立依据后为未知",
    "Temporary project removed / 临时项目已清理"
  ].join("\n"));
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log(usage);
} else if (args.length !== 1 || !args[0] || (args[0].startsWith("-") && args[0] !== "--download")) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    await run(args[0]);
  } catch {
    // Never copy input paths, signed redirect URLs, program output or error stacks into a report.
    console.error("Local Alpha " + version + " · " + step + "\n" + help[step]);
    process.exitCode = 1;
  }
}
