"""Check the Git blob IDs of the upstream inputs in two local source trees."""
from pathlib import Path
import csv
import hashlib

def main():
    manifest = Path(__file__).resolve().parents[1] / "evidence" / "files.tsv"
    verified = 0
    with manifest.open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            rel = Path(row["path"])
            if row["repository"] not in {"hstry","idid"} or rel.is_absolute() or ".." in rel.parts:
                raise ValueError("invalid manifest path")
            base = Path(row["repository"]).resolve()
            path = base / rel
            if not path.resolve().is_relative_to(base):
                raise ValueError("path outside source tree")
            data = path.read_bytes()
            digest = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
            if len(data) != int(row["bytes"]) or digest != row["blob_sha1"]:
                raise ValueError(f"source mismatch: {path}")
            verified += 1
    if verified != 272:
        raise ValueError("incomplete source manifest")
    print("Verified Git blobs:", verified)

if __name__ == "__main__":
    main()
