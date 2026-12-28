"""Rebuild the Local Alpha archive from this standalone tree and the locked Zod install."""
from hashlib import sha256
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))
from kit_entry import launcher


def read(name):
    path = ROOT / name
    if path.resolve() != path or not path.is_file() or not path.is_relative_to(ROOT):
        raise ValueError("missing or linked source")
    return path.read_bytes()


def program_files():
    files = {}
    for row in read("PRODUCT.sha256").decode().splitlines():
        digest, name = row.split("  ")
        if name == "ownrecall.mjs":
            continue  # The launcher is generated from the current code.
        if name.startswith("node_modules/@ownrecall/") or name == "package.json":
            data = read("support/" + name.replace("node_modules/", ""))
        elif name == "START_HERE.md" or name.startswith("docs/"):
            data = read("support/" + name + ".in")
        else:
            data = read(name)
        if name.startswith("node_modules/") and sha256(data).hexdigest() != digest:
            raise ValueError("unexpected dependency or forwarding module")
        files[name] = data
    files["ownrecall.mjs"] = launcher(files, "app/preview/alpha.ts")
    return files


def build(output):
    files = program_files()
    table = "".join(f"{sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items()))
    with TemporaryDirectory(dir=output.parent) as work:
        path = Path(work) / "product.zip"
        with ZipFile(path, "x") as archive:
            for name, data in sorted(files.items()):
                entry = ZipInfo("OwnRecall_Local_Alpha/" + name)
                entry.external_attr = 0o100600 << 16
                archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
        path.chmod(0o600)
        os.link(path, output)
    print("Matches the reviewed file list." if table.encode() == read("PRODUCT.sha256")
          else "Local changes. This build differs from the reviewed file list.")
    print(sha256(output.read_bytes()).hexdigest())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 build.py NEW.zip")
    os.umask(0o077)
    try:
        build(Path(sys.argv[1]).absolute())
    except FileExistsError:
        raise SystemExit("Choose a new output filename.") from None
    except (ValueError, OSError):
        raise SystemExit("Check local sources, locked dependencies and output directory.") from None
