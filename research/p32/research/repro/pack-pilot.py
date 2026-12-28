"""Build an offline Node kit from an explicit source list and the locked Zod runtime."""
import json
from pathlib import Path
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[2]
zod = root / "node_modules/zod"
version = json.loads((zod / "package.json").read_bytes())["version"]
if version != "3.25.76":
    raise SystemExit("Run npm ci --ignore-scripts before packaging.")

entry = """const [major,minor] = process.versions.node.split(".").map(Number);
if (major !== 24 || minor < 12) {
  console.error("请使用 Node.js 24.x，最低 24.12.0。");
  process.exitCode = 1;
} else {
  await import("./app/preview/pilot-cli.ts");
}
"""
files = {
    "START_HERE.md": (root / "docs/first-run.zh-CN.md").read_bytes(),
    "LICENSE": (root / "LICENSE").read_bytes(),
    "pilot.mjs": entry.encode(),
    "package.json": b'{"private":true,"type":"module"}\n',
}
sources = {
    "contract": "index schema",
    "vault": "blocks database files index reader writer",
    "preview": "agents audit handoff import intent intent-features intent-weights memory "
               "personal pilot pilot-cli records samples sqlite",
}
for package, modules in sources.items():
    for name in modules.split():
        path = root / "packages" / package / "src" / (name + ".ts")
        files[f"app/{package}/{name}.ts"] = path.read_bytes()
    if package != "preview":
        # Keep TypeScript outside node_modules for built-in Node type stripping.
        dest = "node_modules/@ownrecall/" + package
        files[dest + "/package.json"] = b'{"type":"module","exports":"./index.js"}\n'
        files[dest + "/index.js"] = f'export * from "../../../app/{package}/index.ts";\n'.encode()
for path in [zod / "LICENSE", zod / "package.json", *(zod / "v4").rglob("*.js")]:
    files["node_modules/zod/" + path.relative_to(zod).as_posix()] = path.read_bytes()

if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 research/repro/pack-pilot.py NEW.zip")
with ZipFile(sys.argv[1], "x") as archive:
    for name, data in sorted(files.items()):
        entry_info = ZipInfo("OwnRecall_P32_Pilot/" + name)
        entry_info.external_attr = 0o100600 << 16
        archive.writestr(entry_info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
