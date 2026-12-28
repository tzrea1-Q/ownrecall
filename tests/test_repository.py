"""Test paths a first-time visitor can follow, using only the public checkout."""
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import unittest
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree

from scripts.source import ROOT, sources

REPO = "https://github.com/tzrea1-Q/ownrecall"
RELEASE = json.loads((ROOT / "release.json").read_text(encoding="utf-8"))
TAG = RELEASE["version"]
DOWNLOAD = f"{REPO}/releases/download/{TAG}/"
SITE = ROOT / "site/index.html"


def text(path):
    return (ROOT / path).read_text(encoding="utf-8")


def public_paths():
    # git archives need no .git directory. CI checks the entire index in the checkout.
    if not (ROOT / ".git").exists():
        return None

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=ROOT).decode()

    files = set()
    for entry in git("ls-files", "--stage", "-z").split("\0"):
        if not entry:
            continue
        metadata, name = entry.split("\t", 1)
        if metadata.split()[0] != "100644":
            raise ValueError(f"Unexpected file mode for {name}")
        if not name.startswith("research/p32/"):
            files.add(name)
    snapshot = git("write-tree", "--prefix=research/p32/").strip()
    if snapshot != "a2b08a0055444eb79baa34693a551b4460359df8":
        raise ValueError("The public research snapshot must match commit 567e289")
    return files


class RepositoryTests(unittest.TestCase):
    def test_public_inventory(self):
        listed = text("PUBLIC_FILES").splitlines()
        self.assertEqual(sorted(set(listed)), listed)
        standalone = set(sources(ROOT))
        self.assertFalse(set(listed) & standalone)
        for path in listed:
            file = ROOT / path
            self.assertTrue(file.is_file() and file.resolve() == file and file.is_relative_to(ROOT), path)
        tracked = public_paths()
        if tracked is not None:
            self.assertEqual(tracked, set(listed) | standalone)
        self.assertEqual((ROOT / "docs/sources.csv").read_bytes(),
                         (ROOT / "research/p32/docs/sources.csv").read_bytes())

    def test_links_and_destinations(self):
        for path in [*ROOT.glob("*.md"), *(ROOT / "docs").glob("*.md")]:
            for link in re.findall(r"\]\(([^)\s]+)\)", text(path)):
                url = urlsplit(link)
                if url.scheme:
                    self.assertEqual(url.scheme, "https", link)
                    continue
                target = (path.parent / unquote(url.path)).resolve() if url.path else path
                self.assertTrue(target.is_relative_to(ROOT) and target.exists(), (path.name, link))
                if url.fragment:
                    anchors = re.findall(r'<a (?:name|id)="([^"]+)">', text(target))
                    anchors += [h.lower().replace(" ", "-") for h in re.findall(r"^#+ (.+)$", text(target), re.M)]
                    self.assertIn(unquote(url.fragment), anchors, (path.name, link))
        for filename in (ROOT / "research/p32/docs").glob("*.md"):
            self.assertIn("../research/p32/docs/" + filename.name, text("docs/" + filename.name))

    def test_bilingual_commands(self):
        def blocks(page):
            return re.findall(r"^(`{3}|~{3})sh\n(.*?)^\1$", text(page), re.M | re.S)

        for name in ("README", "docs/build", "docs/start", "docs/clients", "docs/privacy"):
            with self.subTest(page=name):
                examples = blocks(name + ".md")
                self.assertTrue(examples)
                self.assertEqual(examples, blocks(name + ".zh-CN.md"))
                for _, command in examples:
                    subprocess.run(["sh", "-n"], input=command, text=True, check=True)

    def test_versioned_entry_points(self):
        self.assertRegex(RELEASE["digest"], r"^[a-f0-9]{64}$")
        self.assertGreater(RELEASE["size"], 0)
        self.assertEqual(json.loads(text("package.json"))["version"],
                         json.loads(text("package-lock.json"))["version"])
        self.assertIn(TAG, text("CHANGELOG.md"))
        self.assertIn(TAG, text(".github/ISSUE_TEMPLATE/local-alpha.yml"))
        for lang in ("", ".zh-CN"):
            home = text(f"README{lang}.md")
            guide = text(f"docs/start{lang}.md")
            for page in (home, guide, text(SITE)):
                self.assertIn(DOWNLOAD + RELEASE["name"], page)
                self.assertNotIn("releases/latest", page)
                self.assertIn("24.12", page)
            self.assertIn(RELEASE["digest"] + "  " + RELEASE["name"], guide)
            self.assertIn(DOWNLOAD + "SHA256SUMS", guide)
            for page in (home, guide):
                self.assertIn("node scripts/try-alpha.mjs --download", page)
            self.assertIn("800 → 640 → unknown", home)
            ElementTree.parse(ROOT / f"docs/assets/handoff{lang}.svg")

    def test_handoff_example_precedes_the_separate_self_check(self):
        hero, _, walkthrough = text(SITE).partition('<details class="walkthrough">')
        self.assertNotIn("800 像素", hero)
        self.assertIn("800 像素", walkthrough)
        for name in ("README.md", "README.zh-CN.md"):
            with self.subTest(page=name):
                intro = text(name).split("node scripts/try-alpha.mjs", 1)[0]
                quote = next(line[2:] for line in intro.splitlines() if line.startswith("> "))
                self.assertIn(quote, hero)
                self.assertNotIn("unknown", intro)

    def test_demo_is_a_self_contained_illustration(self):
        self.assertEqual({item.name for item in SITE.parent.iterdir()}, {"index.html", "share.png"})
        page = text(SITE)
        self.assertIn('content="https://tzrea1-q.github.io/ownrecall/share.png"', page)
        self.assertIn("default-src 'none'", page)
        scripts = re.findall(r"<script>(.*?)</script>", page, re.S)
        self.assertEqual(len(scripts), 1)
        digest = b64encode(sha256(scripts[0].encode()).digest()).decode()
        self.assertIn(f"script-src 'sha256-{digest}'", page)
        self.assertNotRegex(page, r"<(?:form|iframe|object)\b|\bsrc=|type=.file")
        self.assertEqual(re.findall(r'<input type="radio" id="(.*?)"', page),
                         ["approve", "correct", "revoke"])
        for quote in ("我们决定使用 800 像素。", "我们决定改用 640 像素。", "代码已实现 640 像素，部署未知。"):
            self.assertIn(quote, text("app/preview/alpha-demo.ts"))
            self.assertIn(quote, page)
        for link in re.findall(r'href="(https://[^"]+)"', page):
            self.assertTrue(link.startswith(REPO + "/") or link == REPO, link)
            if "/blob/main/" in link:
                self.assertTrue((ROOT / link.split("/blob/main/")[1]).is_file(), link)

    def test_feedback_is_choice_only(self):
        folder = ROOT / ".github/ISSUE_TEMPLATE"
        self.assertIn("blank_issues_enabled: false", text(folder / "config.yml"))
        for form in ("local-alpha.yml", "docs.yml"):
            body = text(folder / form)
            fields = re.findall(r"^\s*- type: (\S+)", body, re.M)
            self.assertEqual(set(fields), {"markdown", "dropdown"})
            self.assertEqual(fields.count("dropdown"), body.count("required: true"))
            self.assertIn(REPO + "/security/advisories/new", body)
