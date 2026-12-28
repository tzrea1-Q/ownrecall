"""Export only the reviewed build inputs, without a checkout or local npm cache."""
from hashlib import sha256
import os
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]


def sources(root):
    manifest = root / "SOURCE.sha256"
    if manifest.resolve() != manifest:
        raise ValueError("linked manifest")
    contents = {"SOURCE.sha256": manifest.read_bytes()}
    for index, line in enumerate(contents["SOURCE.sha256"].decode().splitlines(), 1):
        digest, _, name = line.partition("  ")
        if (not re.fullmatch("[0-9a-f]{64}", digest)
                or not re.fullmatch("[A-Za-z0-9@._/-]+", name)
                or any(part in {"", ".", ".."} for part in name.split("/"))
                or name in contents):
            raise ValueError(f"invalid SOURCE.sha256 line {index}")
        file = root / name
        if file.resolve() != file or not file.is_file():
            raise ValueError(f"missing or linked input at line {index}")
        data = file.read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"source changed at line {index}")
        contents[name] = data
    return contents


def export(output):
    files = sources(ROOT)
    with TemporaryDirectory(dir=output.parent) as tmp:
        path = Path(tmp) / "source.zip"
        with ZipFile(path, "x") as archive:
            for name, data in sorted(files.items()):
                entry = ZipInfo("OwnRecall_Alpha_Source/" + name)
                entry.external_attr = 0o100600 << 16
                archive.writestr(entry, data)
        os.link(path, output)
    print(f"Exported {len(files)} reviewed source files")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 scripts/source.py NEW.zip")
    os.umask(0o077)
    try:
        export(Path(sys.argv[1]).absolute())
    except FileExistsError:
        raise SystemExit("Choose a new output filename.") from None
    except ValueError as error:
        raise SystemExit(str(error)) from None
    except OSError:
        raise SystemExit("Check source files and output directory.") from None
