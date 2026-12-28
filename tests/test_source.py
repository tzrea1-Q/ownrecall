"""Only reviewed build paths may enter the standalone source archive."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from scripts.source import ROOT, export, sources


class SourceTests(unittest.TestCase):
    def test_standalone(self):
        expected = sources(ROOT)
        inputs = {str(p.relative_to(ROOT)) for folder in ("app", "support")
                  for p in (ROOT / folder).rglob("*") if p.is_file()}
        self.assertEqual({p for p in expected if p.startswith(("app/", "support/"))}, inputs)
        for path in expected:
            self.assertNotIn(path.split("/")[0], {"research", "site", ".github", "node_modules"})
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "source.zip"
            export(path)
            with ZipFile(path) as archive:
                self.assertEqual(archive.namelist(), ["OwnRecall_Alpha_Source/" + n for n in sorted(expected)])
                for name, data in expected.items():
                    self.assertEqual(archive.read("OwnRecall_Alpha_Source/" + name), data)
            with self.assertRaises(FileExistsError):
                export(path)

    def test_manifest_is_an_allowlist(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            manifest = root / "SOURCE.sha256"
            target = root / "code"
            target.write_bytes(b"original")
            digest = sha256(b"original").hexdigest()
            row = f"{digest}  code\n"
            manifest.write_text(row)
            (root / "extra").write_bytes(b"unlisted")
            self.assertEqual(set(sources(root)), {"code", "SOURCE.sha256"})
            for bad in (row * 2, row.replace("code", "../code"), row.replace("code", "/code"),
                        row.replace("code", "missing"), row.replace(digest, "0" * 64)):
                with self.subTest(line=bad), self.assertRaises(ValueError):
                    manifest.write_text(bad)
                    sources(root)
            manifest.write_text(row)
            target.unlink()
            target.symlink_to("extra")
            with self.assertRaisesRegex(ValueError, "linked"):
                sources(root)
