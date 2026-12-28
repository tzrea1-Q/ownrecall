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
ARCHIVE = "research-p3.2"
BASELINE = "567e28907ede9c5e9988bd0ddd107883ef09c1b4"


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
        files.add(name)
    return files


class RepositoryTests(unittest.TestCase):
    def test_public_inventory(self):
        listed = text("PUBLIC_FILES").splitlines()
        self.assertEqual(sorted(set(listed)), listed)
        standalone = set(sources(ROOT))
        self.assertFalse(set(listed) & standalone)
        expected = set(listed) | standalone
        for path in expected:
            self.assertFalse(path.startswith("research/") or path == "docs/sources.csv", path)
            file = ROOT / path
            self.assertTrue(file.is_file() and file.resolve() == file and file.is_relative_to(ROOT), path)
        tracked = public_paths()
        if tracked is not None:
            self.assertEqual(tracked, expected)

    def test_research_archive(self):
        workflow = text(".github/workflows/research-archive.yml")
        self.assertIn(f"refs/tags/{ARCHIVE}", workflow)
        self.assertIn(BASELINE, workflow)
        self.assertIn("a2b08a0055444eb79baa34693a551b4460359df8", workflow)
        self.assertNotIn("research/p32", text(".github/workflows/checks.yml"))
        for lang in ("", ".zh-CN"):
            index = f"research{lang}.md"
            self.assertIn(f"]({index})", text(f"docs/README{lang}.md"))
            guide = text("docs/" + index)
            self.assertIn(f"{REPO}/tree/{ARCHIVE}", guide)
            self.assertIn(f"{REPO}/blob/{BASELINE}/research/README.md", guide)
            self.assertIn(f"{REPO}/tree/{BASELINE}/docs", guide)
            self.assertIn(f"--branch {ARCHIVE}", guide)
            self.assertIn(f'test "$(git rev-parse HEAD)" = {BASELINE}', guide)

    def assert_anchor(self, target, fragment):
        if fragment:
            page = text(target)
            anchors = re.findall(r'<a (?:name|id)="([^"]+)">', page)
            anchors += [h.lower().replace(" ", "-") for h in re.findall(r"^#+ (.+)$", page, re.M)]
            self.assertIn(unquote(fragment), anchors, target.name)

    def test_links_and_destinations(self):
        for path in [*ROOT.glob("*.md"), *(ROOT / "docs").glob("*.md")]:
            for link in re.findall(r"\]\(([^)\s]+)\)", text(path)):
                url = urlsplit(link)
                self.assertNotIn("research/p32", unquote(url.path), link)
                if url.scheme:
                    self.assertEqual(url.scheme, "https", link)
                    if url.netloc == "tzrea1-q.github.io":
                        self.assertEqual(url.path, "/ownrecall/")
                        if url.fragment:
                            self.assertIn(f'id="{url.fragment}"', text(SITE), link)
                            self.assertEqual(url.fragment.split("-")[0] == "zh",
                                             path.name.endswith(".zh-CN.md"), link)
                    continue
                target = (path.parent / unquote(url.path)).resolve() if url.path else path
                self.assertTrue(target.is_relative_to(ROOT) and target.exists(), (path.name, link))
                self.assert_anchor(target, url.fragment)

    def test_bilingual_commands(self):
        def blocks(page):
            return re.findall(r"^(`{3}|~{3})sh\n(.*?)^\1$", text(page), re.M | re.S)

        for name in ("README", "docs/build", "docs/start", "docs/clients", "docs/privacy", "docs/research"):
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

    def test_bilingual_product_path(self):
        page = text(SITE)
        sections = ["preview", "features", "how", "examples", "changes", "start"]
        steps = [page.index(f'id="{section}"') for section in sections]
        self.assertEqual(steps, sorted(steps))
        intro, stories, changes = page[:steps[3]], page[steps[3]:steps[4]], page[steps[4]:steps[5]]
        self.assertEqual(intro.count('<li class="feature">'), 6)
        self.assertNotIn("800 像素", page[:steps[4]])
        # Both answers must be available without opening the engineering notes.
        example, _, history = changes.partition("<details")
        self.assertNotIn("800", example)
        self.assertNotIn("unknown", example)
        self.assertIn("800 像素", history)
        self.assertIn("unknown", history)
        self.assertIn('id="share-line"', intro)
        self.assertIn('for="share-line"', intro)
        examples = re.findall(r"<article\b[^>]*>(.*?)</article>", stories, re.S)
        self.assertEqual(len(examples), 2)

        for lang, fragment, rule in (
            ("", "", "Guests can check out without signing in."),
            (".zh-CN", "zh-", "游客可以直接下单，不用先登录。"),
        ):
            with self.subTest(lang=lang):
                home = text(f"README{lang}.md")
                title = "网店改版了，商品图还用 640 像素吗？" if lang else "Should the new layout still use 640 px images?"
                question = "这批图要做多宽？" if lang else "How wide should this batch be?"
                for phrase in (title, question):
                    self.assertIn(phrase, example)
                    self.assertIn(phrase, home)
                image = f"docs/assets/memory{lang}.svg"
                ElementTree.parse(ROOT / image)
                self.assertIn(image, home)
                self.assertLess(home.index(image), home.index("node scripts/try-alpha.mjs"))
                self.assertLess(home.index("node scripts/try-alpha.mjs"), home.index(rule))
                guide = f"docs/clients{lang}.md"
                exercise = text(guide).split('<a name="personal"></a>')[1]
                preference, seat = exercise.split("~~~text\n")[1].split("~~~")[0].splitlines()
                for passage in (intro, examples[1], home):
                    self.assertIn(preference, passage)
                    self.assertIn(seat, passage)
                for passage in (examples[0], home):
                    self.assertIn(rule, passage)
                for passage in (examples[1], home):
                    self.assertIn(guide + "#personal", passage)
                for section in sections:
                    self.assertIn(f'id="{fragment}{section}"', page)
                for target in ("preview", "changes"):
                    self.assertIn(f"https://tzrea1-q.github.io/ownrecall/#{fragment}{target}", home)

    def test_site_navigation_and_step_controls(self):
        page = text(SITE)
        ids = re.findall(r'\sid="([^"]+)"', page)
        self.assertEqual(len(ids), len(set(ids)))
        for target in re.findall(r'(?:href="#|aria-controls="|aria-labelledby="|for=")([^"]+)"', page):
            self.assertIn(target, ids)
        for step in ("before", "after"):
            self.assertIn(f'<label for="{step}">', page)
            self.assertIn(f'#{step}:checked ~ .panels .{step}', page)
            self.assertEqual(page.count(f'<div class="{step}">'), 2)
        self.assertIn('class="record independent"', page)
        self.assertEqual(re.findall(r'<input [^>]*?id="([^"]+)"[^>]*? checked>', page),
                         ["share-line", "after"])

    def test_demo_is_a_self_contained_illustration(self):
        self.assertEqual({item.name for item in SITE.parent.iterdir()}, {"index.html", "share.png"})
        page = text(SITE)
        self.assertIn('content="https://tzrea1-q.github.io/ownrecall/share.png"', page)
        image = SITE.with_name("share.png").read_bytes()
        self.assertTrue(image.startswith(b"\x89PNG\r\n\x1a\n"))
        for offset, field in [(16, "width"), (20, "height")]:
            size = int.from_bytes(image[offset:offset + 4], "big")
            self.assertIn(f'property="og:image:{field}" content="{size}"', page)
        self.assertIn("default-src 'none'", page)
        scripts = re.findall(r"<script>(.*?)</script>", page, re.S)
        self.assertEqual(len(scripts), 1)
        digest = b64encode(sha256(scripts[0].encode()).digest()).decode()
        self.assertIn(f"script-src 'sha256-{digest}'", page)
        self.assertNotRegex(page, r"<(?:form|iframe|object)\b|\bsrc=|type=.file")
        self.assertEqual(re.findall(r'<input type="radio" id="(.*?)"', page),
                         ["before", "after"])
        for quote in ("我们决定使用 800 像素。", "我们决定改用 640 像素。", "代码已实现 640 像素，部署未知。"):
            self.assertIn(quote, text("app/preview/alpha-demo.ts"))
            self.assertIn(quote, page)
        for link in re.findall(r'href="(https://[^"]+)"', page):
            self.assertTrue(link.startswith(REPO + "/") or link == REPO, link)
            url = urlsplit(link)
            if "/blob/main/" in url.path:
                target = (ROOT / unquote(url.path.split("/blob/main/", 1)[1])).resolve()
                self.assertTrue(target.is_relative_to(ROOT) and target.is_file(), link)
                self.assert_anchor(target, url.fragment)

    def test_feedback_is_choice_only(self):
        folder = ROOT / ".github/ISSUE_TEMPLATE"
        self.assertIn("blank_issues_enabled: false", text(folder / "config.yml"))
        for form in ("local-alpha.yml", "docs.yml"):
            body = text(folder / form)
            fields = re.findall(r"^\s*- type: (\S+)", body, re.M)
            self.assertEqual(set(fields), {"markdown", "dropdown"})
            self.assertEqual(fields.count("dropdown"), body.count("required: true"))
            self.assertIn(REPO + "/security/advisories/new", body)
