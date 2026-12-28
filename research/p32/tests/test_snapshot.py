"""Validate the checked-in research snapshot without network access."""

import csv
import json
import re
import subprocess
import sys
import unittest
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "research" / "evidence"
REPRO = ROOT / "research" / "repro"


def rows(path, delimiter=","):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream, delimiter=delimiter))


class SnapshotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sources = rows(ROOT / "docs" / "sources.csv")
        cls.design = (ROOT / "docs" / "design.zh-CN.md").read_text(encoding="utf-8")

    def test_inventory(self):
        phases = Counter(row["计划批次"] for row in self.sources)
        self.assertEqual(phases, {"A": 15, "B": 14, "C": 7})
        self.assertEqual(len({row["来源组"] for row in self.sources}), 36)
        self.assertEqual(sum(row["idid 同步器"] != "-" for row in self.sources), 6)
        self.assertEqual(sum(row["hstry 扩展"] != "-" for row in self.sources), 5)
        for index, row in enumerate(self.sources, 1):
            self.assertEqual(row["序号"], f"{index:02}")
            self.assertIn(f'| {index} | {row["计划批次"]} | {row["来源组"]} |', self.design)

    def test_upstream_samples(self):
        log = (EVIDENCE / "hstry.log").read_text(encoding="utf-8")
        actual = Counter(re.findall(r"^ok\s+([^/]+)/", log, flags=re.MULTILINE))
        self.assertEqual(len(actual), 36)
        self.assertEqual(sum(actual.values()), 58)
        adapters = []
        for row in self.sources:
            keys = row["hstry 适配器"]
            group = [] if keys == "-" else keys.split(",")
            adapters.extend(group)
            self.assertEqual(sum(actual[k] for k in group), int(row["hstry 合成样例通过数"]))
        self.assertCountEqual(adapters, actual.keys())
        tap = (EVIDENCE / "idid.tap").read_text(encoding="utf-8")
        self.assertIn("# pass 31\n", tap)
        self.assertIn("# fail 0\n", tap)
        web = (EVIDENCE / "web.log").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"^PASS ", web, flags=re.MULTILINE)), 19)

    def test_pinned_sources(self):
        manifest = rows(EVIDENCE / "files.tsv", "\t")
        files = {(r["repository"], r["path"]) for r in manifest}
        self.assertEqual(len(files), 272)
        for row in self.sources:
            links = [v for k, v in row.items() if "源码" in k or k == "网页模块"]
            self.assertTrue(any(links))
            for link in filter(None, links):
                parts = urlsplit(link)
                self.assertEqual((parts.scheme, parts.netloc), ("https", "github.com"))
                _, _, repo, section, sha, path = parts.path.split("/", 5)
                self.assertEqual(section, "blob")
                self.assertRegex(sha, r"^[a-f0-9]{40}$")
                self.assertIn((repo, path), files)
                self.assertIn(link, self.design)

    def test_research_references(self):
        references = rows(EVIDENCE / "references.tsv", "\t")
        self.assertEqual(len({r["repository"] for r in references}), 7)
        self.assertEqual(len(references), 13)
        for row in references:
            self.assertIn(row["link"] + "#L", self.design)

    def test_memory_contract(self):
        actual = subprocess.check_output(
            [sys.executable, str(REPRO / "memory_contract.py")], text=True, timeout=20
        )
        self.assertEqual(actual, (EVIDENCE / "contract.log").read_text(encoding="utf-8"))
        self.assertEqual(actual.splitlines()[-1], "TOTAL 18")

    def test_local_links(self):
        for folder in (ROOT, ROOT / "docs", ROOT / "research"):
            for page in folder.glob("*.md"):
                text = page.read_text(encoding="utf-8")
                for href in re.findall(r"\]\(([^)\s]+)\)", text):
                    url = urlsplit(href)
                    if url.scheme or not url.path:
                        continue
                    target = (page.parent / url.path).resolve()
                    self.assertTrue(target.is_relative_to(ROOT), href)
                    self.assertTrue(target.is_file(), f"{page.name} -> {href}")

    def test_design_examples(self):
        blocks = re.findall(r"~~~json\n(.*?)\n~~~", self.design, flags=re.DOTALL)
        proposal, context = [json.loads(block) for block in blocks]
        self.assertEqual(proposal["status"], "proposed")
        for item in context["facts"] + context["history"]:
            self.assertTrue(item["refs"])
            self.assertTrue(set(item["refs"]).issubset(context["refs"]))


if __name__ == "__main__":
    unittest.main()
