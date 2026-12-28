"""Run the actual public launcher in isolation, always against invented records."""
from pathlib import Path
from subprocess import run
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]


class ProductTests(unittest.TestCase):
    def test_rebuild_and_verify(self):
        with TemporaryDirectory() as tmp:
            product = Path(tmp) / "OwnRecall_Local_Alpha.zip"
            for script in ("build.py", "verify.py"):
                run([sys.executable, "-I", "-B", ROOT / script, product], cwd=tmp, check=True)
