"""Keep the frozen comparison inputs, channel map and source inventory consistent."""

import csv
import json
import unittest
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "research" / "evidence"
FIXTURES = ROOT / "fixtures" / "v1"


def records(name, delimiter="\t"):
    with name.open(encoding="utf-8-sig", newline="") as src:
        return list(csv.DictReader(src, delimiter=delimiter))


class CatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.channels = records(FIXTURES / "channels.tsv")
        cls.projections = records(EVIDENCE / "projection.tsv")
        cls.inventory = records(ROOT / "docs" / "sources.csv", ",")
        cls.blobs = {
            (row["repository"], row["path"]): row["blob_sha1"]
            for row in records(EVIDENCE / "files.tsv")
        }

    def test_channels_match_inventory(self):
        self.assertEqual(len(self.channels), 47)
        self.assertEqual(len({row["key"] for row in self.channels}), 36)
        self.assertEqual({r["group"] for r in self.channels}, {r["序号"] for r in self.inventory})
        for source in self.inventory:
            group = [r for r in self.channels if r["group"] == source["序号"]]
            self.assertEqual(len({r["key"] for r in group}), 1)
            links = [source[k] for k in ("适配器源码 1", "适配器源码 2", "idid 源码", "网页模块")]
            expected = []
            for link in filter(None, links):
                _, _, repo, _, _, path = urlsplit(link).path.split("/", 5)
                expected.append(self.blobs[repo, path])
            self.assertCountEqual([r["entry_blob"] for r in group], expected)
            self.assertEqual({r["phase"] for r in group}, {source["计划批次"]})

    def test_channel_evidence(self):
        count = Counter(r["case"].split("/")[0] for r in self.projections)
        for row in self.channels:
            provider = row["handler"]
            kind = row["channel"]
            source, path, basis, evidence = {
                "adapter": ("hstry", f"adapters/{provider}/adapter.ts",
                            f"snapshot:{count[provider]}", "projection.tsv"),
                "sync": ("idid", f"src/sync/{provider}.ts", "collector-test", "idid.tap"),
                "browser": ("hstry", f"extension/providers/{provider}.js",
                            "simulated-page", "web.log"),
            }[kind]
            self.assertEqual((row["upstream"], row["basis"], row["evidence"]),
                             (source, basis, evidence))
            self.assertEqual(row["entry_blob"], self.blobs[source, path])
            self.assertEqual(row["license"], "MIT")
            self.assertTrue((EVIDENCE / f"{source}-MIT.txt").is_file())
            self.assertTrue((EVIDENCE / evidence).is_file())

    def test_original_receipts_are_required_for_c1(self):
        expected = json.loads((FIXTURES / "expected.json").read_text(encoding="utf-8"))
        self.assertEqual(Counter(r["ownrecall"] for r in self.channels), {"C0": 45, "C1": 2})
        for row in self.channels:
            if row["fixture"] == "-":
                self.assertEqual(row["ownrecall"], "C0")
                continue
            self.assertEqual(row["ownrecall"], "C1")
            for name in row["fixture"].split(","):
                self.assertEqual(expected[name]["plan"]["binding"]["provider"], row["key"])

    def test_projection_baseline(self):
        cases = [line.split()[1] for line in (EVIDENCE / "hstry.log").read_text().splitlines()
                 if line.startswith("ok ")]
        self.assertCountEqual(cases, [r["case"] for r in self.projections])
        for key, total in [("conversations", 85), ("messages", 313), ("missing_time", 52)]:
            self.assertEqual(sum(int(r[key]) for r in self.projections), total)
        for row in self.projections:
            adapter, name = row["case"].split("/")
            path = f"adapters/{adapter}/conformance/{name}.expected.json"
            self.assertEqual(row["input_blob"], self.blobs["hstry", path])
            self.assertRegex(row["batch_sha256"], r"^[a-f0-9]{64}$")
            self.assertLessEqual(int(row["missing_time"]), int(row["messages"]))


if __name__ == "__main__":
    unittest.main()
