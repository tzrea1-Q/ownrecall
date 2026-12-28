"""Generate a self-contained preflight before loading any packaged modules."""
from hashlib import sha256
import json
from pathlib import Path


def launcher(files, target):
    if target not in files:
        raise ValueError("Missing entry module")
    inventory = {
        name: [len(data), sha256(data).hexdigest()]
        for name, data in sorted(files.items())
        if name == "package.json" or name.startswith(("app/", "node_modules/", "packages/"))
    }
    template = Path(__file__).with_name("kit-entry.mjs")
    if template.resolve() != template:
        raise ValueError("Expected regular launcher template")
    source = template.read_text(encoding="utf-8")
    return source.replace('"@inventory@"', json.dumps(inventory, separators=(",", ":"))).replace(
        '"@target@"', json.dumps("./" + target)).encode()
