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


if __name__ == "__main__":
    unittest.main()
