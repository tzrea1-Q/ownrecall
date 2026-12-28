"""Verify a trusted local build against PRODUCT.sha256 and exercise its public CLI."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile
import zlib

PRODUCT = "OwnRecall_Local_Alpha"
MANIFEST = Path(__file__).resolve().with_name("PRODUCT.sha256")
CORRECTED = "我们决定改用 640 像素。"
BUILT = "代码已实现 640 像素，部署未知。"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def reviewed_files(path):
    expected = {}
    for number, row in enumerate(MANIFEST.read_text(encoding="utf-8").splitlines(), 1):
        digest, _, name = row.partition("  ")
        require(re.fullmatch(r"[a-f0-9]{64}", digest) and
                re.fullmatch(r"[a-zA-Z0-9@._/-]+", name) and
                all(part not in ("", ".", "..") for part in name.split("/")) and
                name not in expected, f"Invalid PRODUCT.sha256 line {number}")
        expected[name] = digest
    require("ownrecall.mjs" in expected, "Missing launcher in PRODUCT.sha256")

    # Hold the small product in memory. Only verified bytes reach the filesystem.
    files = {}
    with ZipFile(path) as archive:
        for index, entry in enumerate(archive.infolist(), 1):
            name = entry.filename.removeprefix(PRODUCT + "/")
            require(entry.orig_filename == entry.filename == PRODUCT + "/" + name
                    and name in expected, f"Unexpected ZIP path at entry {index}")
            require(name not in files, f"Duplicate ZIP entry {name}")
            require(entry.create_system == 3 and stat.S_ISREG(entry.external_attr >> 16)
                    and not entry.external_attr & 0x10, f"Expected a regular file for {name}")
            data = archive.read(entry)
            require(sha256(data).hexdigest() == expected[name], f"SHA-256 mismatch for {name}")
            files[name] = data
    missing = expected.keys() - files.keys()
    if missing:
        raise ValueError(f"Missing ZIP entry {min(missing)}")
    return files


def expect(step, result, **fields):
    require(isinstance(result, dict), f"{step} expected a JSON object")
    for key, value in fields.items():
        require(type(result.get(key)) is type(value) and result[key] == value,
                f"{step} failed the {key} check")


def citation(topic, result, kind, quote, scope, locator, start):
    step = f"recall {topic}"
    expect(step, result, status="confirmed")
    entries = result.get("entries")
    require(isinstance(entries, list) and len(entries) == 1, f"{step} expected one citation")
    row = entries[0]
    expect(step, row, kind=kind, quote=quote, locator=locator)
    source_format, alias = scope.split("/")
    anchor = row.get("anchor")
    # Offsets count UTF-16 units. The anchor binds the JSON string of the quote.
    expect(step, anchor, format=source_format, source=alias, block=0, start=start,
           end=start + len(quote.encode("utf-16-le")) // 2,
           sha256=sha256(json.dumps(quote, ensure_ascii=False).encode()).hexdigest())
    for key in ("key", "revision"):
        require(re.fullmatch(r"[a-f0-9]{64}", str(anchor.get(key))), f"{step} invalid anchor {key}")


def exercise(root, files):
    program = root / PRODUCT
    for name, data in files.items():
        target = program / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as stream:
            stream.write(data)

    node = shutil.which("node")
    require(node, "Add Node.js 24.12 through 24.x to PATH")
    node = Path(node).resolve()
    home, temp, project = root / "home", root / "tmp", root / "sample"
    home.mkdir()
    temp.mkdir()
    env = {"HOME": str(home), "TMPDIR": str(temp), "TMP": str(temp),
           "TEMP": str(temp), "PATH": str(node.parent)}

    def run(command, *args):
        # Each call starts a fresh process, including every read after reindex.
        step = " ".join([command, *args])
        argv = [node, "ownrecall.mjs", command]
        if command not in ("--check-install", "self-check"):
            argv.extend([project, *args])
        try:
            proc = subprocess.run(argv, cwd=program, env=env, stdin=subprocess.DEVNULL,
                                  capture_output=True, timeout=120)
        except subprocess.TimeoutExpired:
            raise ValueError(f"{step} timed out") from None
        require(proc.returncode == 0, f"{step} exited with {proc.returncode}")
        try:
            result = json.loads(proc.stdout.decode("utf-8"))
        except ValueError:
            raise ValueError(f"{step} expected JSON output") from None
        if command != "recall":
            expect(step, result, ok=True)
        return result

    install = run("--check-install")
    count = sum(name == "package.json" or name.startswith(("app/", "node_modules/", "packages/"))
                for name in files)
    expect("--check-install", install, scope="node-and-bundled-files", files=count)
    version = re.fullmatch(r"24\.([0-9]+)\.[0-9]+", str(install.get("node")))
    require(version and int(version[1]) >= 12, "Expected Node.js 24.12 through 24.x")
    print(f"PASS --check-install (Node.js {install['node']}, {count} runtime files)")

    expect("self-check", run("self-check"), synthetic=True, approval="scripted", transport="stdio",
           configurations=["codex", "claude-code"], before="我们决定使用 800 像素。", corrected=CORRECTED,
           staleRefRejected=True, afterRevocationAndRestart="unknown", independent=BUILT,
           afterWithdrawal="unknown")
    print("PASS self-check (both configurations, correction, stale reference, withdrawal)")

    expect("sample", run("sample"), synthetic=True, approval="scripted", topics=["width", "build"])
    scope = "claude-code/revision"
    citation("width", run("recall", "width"), "decision", CORRECTED, scope, "byte:0", 0)
    build = run("recall", "build")
    citation("build", build, "fact", BUILT, "markdown/notes", "document", 5)
    print("PASS sample (640-pixel decision and independent implementation citations)")

    expect("revoke", run("revoke", scope), disabled=scope)
    expect("reindex", run("reindex"), revisions=6)
    require(run("recall", "width") == {"status": "unknown", "entries": [], "reason": "source_disabled"},
            "Expected width to be unknown / source_disabled with no citations after restart")
    require(run("recall", "build") == build, "Independent build citation changed after restart")
    expect("verify", run("verify"), revisions=6)
    print("PASS revoke, reindex and restart (width unknown / source_disabled, build unchanged)")
    print("PASS verify (6 revisions)")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 verify.py PRODUCT.zip")
    os.umask(0o077)
    try:
        files = reviewed_files(sys.argv[1])
        print(f"PASS PRODUCT.sha256 ({len(files)} regular files)")
        with TemporaryDirectory(prefix="ownrecall-verify-") as work:
            exercise(Path(work).resolve(), files)
    except ValueError as error:
        raise SystemExit(f"FAIL {error}") from None
    except (OSError, BadZipFile, EOFError, RuntimeError, zlib.error) as error:
        raise SystemExit(f"FAIL {type(error).__name__}. Check ZIP, local files and Node.js.") from None
