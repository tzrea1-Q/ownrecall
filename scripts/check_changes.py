"""Exercise only the developer's trusted working sources, without approving a release."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build import program_files
from verify import exercise


if __name__ == "__main__":
    os.umask(0o077)
    print("Developer test only. Run npm run check separately for release verification.", flush=True)
    with TemporaryDirectory() as tmp:
        exercise(Path(tmp), program_files())
