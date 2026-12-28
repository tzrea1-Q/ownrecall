// Packaging replaces both placeholders. This checks for incomplete or mixed
// installations. Authenticate the ZIP separately and use a private directory.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const entries = "@inventory@";
const target = "@target@";
const path = name => fileURLToPath(new URL(name, import.meta.url));
function intact() {
  const directories = new Set();
  for (const [name, [size, digest]] of Object.entries(entries)) {
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (directories.has(dir)) continue;
      if (!lstatSync(path(dir)).isDirectory()) return false;
      directories.add(dir);
    }
    const file = path(name);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size !== size ||
        createHash("sha256").update(readFileSync(file)).digest("hex") !== digest) return false;
  }
  // A nested node_modules or package.json can shadow the shipped runtime.
  // Do not enumerate user files, reports or databases beside the launcher.
  for (const dir of directories) {
    for (const child of readdirSync(path(dir))) {
      const name = dir + "/" + child;
      if (child !== ".DS_Store" && !directories.has(name) && !Object.hasOwn(entries, name)) return false;
    }
  }
  return true;
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major !== 24 || minor < 12) {
  console.error("请使用 Node.js 24.x，最低 24.12.0。");
  process.exitCode = 1;
} else if (!process.features.typescript || !process.getBuiltinModule("node:sqlite")) {
  console.error("需要启用 Node.js 内置 TypeScript 和 SQLite 支持。");
  process.exitCode = 1;
} else {
  let ok = false;
  try { ok = intact(); } catch { /* Never print local paths. */ }
  if (!ok) {
    console.error("离线包不完整或文件已变化，请在新目录重新解压完整的可信安装包。");
    process.exitCode = 1;
  } else if (process.argv.length === 3 && process.argv[2] === "--check-install") {
    console.log(JSON.stringify({ ok, scope: "node-and-bundled-files", node: process.versions.node, files: Object.keys(entries).length }));
  } else {
    await import(target);
  }
}
