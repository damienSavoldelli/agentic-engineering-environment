"""INT-08D affected structural checks: scoped links/JSON and inbound links to deleted paths (synthetic)."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check-integration.py"


def load(root):
    spec = importlib.util.spec_from_file_location("check_integration", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = root
    return module


class AffectedChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.check = load(self.root)

    def tearDown(self):
        self.temp.cleanup()

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_invalid_json_and_toml_are_reported_not_raised(self):
        files = [self.write("a.json", "{bad"), self.write("b.toml", "x = "), self.write("c.json", "{}")]
        errors, _, templates = self.check.artifact_errors(files, {f for f in files})
        self.assertEqual(templates, 1)
        self.assertEqual([e.split(":")[0] for e in errors], ["Invalid JSON", "Invalid TOML"])

    def test_broken_and_unpackaged_links_in_selected_files(self):
        target = self.write("docs/target.md", "t\n")
        source = self.write("docs/source.md", "[ok](target.md) [gone](missing.md) [web](https://example.invalid/x)\n")
        errors, links, _ = self.check.artifact_errors([source], {source, target})
        self.assertEqual(links, 2)
        self.assertEqual(len(errors), 1)
        self.assertIn("missing.md", errors[0])
        errors, _, _ = self.check.artifact_errors([source], {source})
        self.assertTrue(any("target.md" in e for e in errors), "unpackaged target is reported")

    def test_inbound_links_to_deleted_paths_select_unchanged_files(self):
        linking = self.write("guide.md", "[removed](docs/removed.md)\n")
        other = self.write("other.md", "[guide](guide.md)\n")
        deleted = {(self.root / "docs/removed.md").resolve()}
        self.assertEqual(self.check.inbound([linking, other], deleted), [linking])

    def test_inbound_links_to_directories_removed_with_their_contents(self):
        direct = self.write("direct.md", "[removed](docs/direct/)\n")
        ancestor = self.write("ancestor.md", "[removed](docs/nested/)\n")
        nested = self.write("nested.md", "[removed](docs/nested/deep/)\n")
        self.write("docs/keep.md", "Surviving directory\n")
        other = self.write("other.md", "[surviving](docs/) [unrelated](elsewhere/) [prefix](docs/nested-other/)\n")
        deleted = {self.root / "docs/direct/file.md", self.root / "docs/nested/deep/file.md"}
        files = [direct, ancestor, nested, other]
        selected = self.check.inbound(files, deleted)
        self.assertEqual(selected, [direct, ancestor, nested])
        errors, links, _ = self.check.artifact_errors(selected, set(files))
        self.assertEqual(links, 3)
        self.assertEqual(len(errors), 3)
        self.assertTrue(all("Broken/escaping/unpackaged local link:" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
