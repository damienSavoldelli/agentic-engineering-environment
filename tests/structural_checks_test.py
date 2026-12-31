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

    def test_reference_and_titled_links_are_checked(self):
        source = self.write("guide.md", '[a](gone.md "title") [b][ref] [short] [collapsed][]\n[ref]: other.md "title"\n[short]: <space%20name.md>\n[collapsed]: final.md\n')
        errors, links, _ = self.check.artifact_errors([source], {source})
        self.assertEqual(links, 4)
        self.assertEqual(len(errors), 4)
        self.assertEqual(self.check.inbound([source], {self.root / "other.md"}), [source])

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



class RuntimeImports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('distribution', SCRIPT.with_name('check-distribution.py'))
        cls.check = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.check)

    def test_computed_require_and_create_require_are_unknown(self):
        for text in ["require(name)", "require ('fs' + suffix)",
                     "import {createRequire as make} from 'node:module'; const load = make(import.meta.url); load(name)"]:
            _, unknown = self.check.runtime_imports(text)
            self.assertTrue(unknown, text)

    def test_evaluation_and_bound_loader_aliases_refuse_closure(self):
        cases = [
            'eval("import(\'missing-package\')")',
            '(0, eval)("require(\'missing-package\')")',
            'const evaluate = eval; evaluate(source)',
            'new Function("return import(\'missing-package\')")()',
            'const build = Function; build(source)()',
            'const load = module.require.bind(module); load("missing-package")',
            'const load = module["require"].bind(module); load("missing-package")',
            'const load = require.bind(null); load("missing-package")',
            'require.call(null, "missing-package")',
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'fixture.cjs'
            for text in cases:
                with self.subTest(text=text):
                    source.write_text(text)
                    errors = self.check.runtime_errors(root, {'fixture.cjs'}, set())
                    self.assertTrue(any('Unknown runtime import closure' in error for error in errors))

    def test_literal_forms_and_comments(self):
        refs, unknown = self.check.runtime_imports("// require(variable)\nimport 'node:fs'; const fs = require ('fs'); import('./local.mjs')")
        self.assertEqual(set(refs), {'node:fs', 'fs', './local.mjs'})
        self.assertEqual(unknown, [])

    def test_literal_create_require_uses_local_closure(self):
        refs, unknown = self.check.runtime_imports("import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); require('./helper.cjs')")
        self.assertIn('./helper.cjs', refs)
        self.assertEqual(unknown, [])

    def test_unknown_optional_file_changes_require_review(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            name = 'integrations/harnesses/paseo-adapter.js'
            source = root / name
            source.parent.mkdir(parents=True)
            source.write_text('require(variable)')
            errors = self.check.runtime_errors(root, {name}, set())
            self.assertTrue(any('Unknown runtime import closure' in error for error in errors))

    def test_published_adoption_anchor_is_explicit(self):
        readme = SCRIPT.parents[1] / 'qualification/README.md'
        self.assertIn('<a id="kit-02-initial-real-world-adoption"></a>', readme.read_text())


class ProvenanceForks(unittest.TestCase):
    """INT-09E/G convergence: a fork of two qualified evolutions is valid only once explicitly merged."""

    def setUp(self):
        import hashlib, json
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.check = load(self.root)
        self.json, sha = json, lambda text: hashlib.sha256(text.encode()).hexdigest()
        self.base, self.e, self.g, self.m = (sha(t) for t in ("base\n", "e\n", "g\n", "merged\n"))
        (self.root / "qualification").mkdir()
        (self.root / "role.md").write_text("merged\n")
        self.provenance = {"components": [{"targets": [{"path": "role.md", "sha256": self.base}]}]}
        self.record("e.json", [{"path": "role.md", "previousSha256": self.base, "sha256": self.e}])
        self.record("g.json", [{"path": "role.md", "previousSha256": self.base, "sha256": self.g}])
        self.merge([("e.json", self.e), ("g.json", self.g)])

    def tearDown(self):
        self.temp.cleanup()

    def record(self, name, targets):
        (self.root / "qualification" / name).write_text(self.json.dumps({"targets": targets}))

    def merge(self, parents, sha=None):
        self.record("m.json", [{"path": "role.md", "parents": [{"record": r, "sha256": h} for r, h in parents], "sha256": sha or self.m}])

    def errors(self, names=("e.json", "g.json", "m.json")):
        return self.check.provenance_errors(self.provenance, [(n, n, {"role.md"}) for n in names])

    def test_declared_merge_of_both_tips_is_accepted(self):
        self.assertEqual(self.errors(), [])

    def test_unmerged_fork_is_refused(self):
        self.assertEqual(self.errors(("e.json", "g.json")), ["Unmerged provenance fork: role.md"])

    def test_wrong_parent_identity_missing_parent_or_unknown_origin_is_refused(self):
        self.merge([("g.json", self.e), ("g.json", self.g)])
        self.assertIn("Provenance convergence mismatch: role.md", self.errors())
        self.merge([("e.json", self.e)])
        self.assertIn("Provenance convergence mismatch: role.md", self.errors())
        self.merge([("e.json", self.e), ("g.json", self.g)])
        self.record("g.json", [{"path": "role.md", "previousSha256": "0" * 64, "sha256": self.g}])
        self.assertIn("Historical provenance mismatch: role.md", self.errors())

    def test_merged_content_must_match_the_convergence_hash(self):
        (self.root / "role.md").write_text("merged \n")
        self.assertEqual(self.errors(), ["Provenance target changed: role.md"])

    def test_linear_history_is_unchanged(self):
        (self.root / "role.md").write_text("g\n")
        self.record("g.json", [{"path": "role.md", "previousSha256": self.e, "sha256": self.g}])
        self.assertEqual(self.errors(("e.json", "g.json")), [])

    def test_steps_cannot_restart_from_an_old_hash_or_close_a_fork(self):
        # Validator/Reviewer E/G correction probes: refused by the historical linear rule, refused again.
        b, e, g = self.base, self.e, self.g
        (self.root / "role.md").write_text("g\n")
        self.record("e.json", [{"path": "role.md", "previousSha256": b, "sha256": e}])
        self.record("g.json", [{"path": "role.md", "previousSha256": e, "sha256": g}])
        self.record("x.json", [{"path": "role.md", "previousSha256": b, "sha256": g}])
        self.assertIn("Historical provenance mismatch: role.md", self.errors(("e.json", "g.json", "x.json")))
        self.record("g.json", [{"path": "role.md", "previousSha256": b, "sha256": g}])
        self.record("x.json", [{"path": "role.md", "previousSha256": e, "sha256": g}])
        self.assertIn("Historical provenance mismatch: role.md", self.errors(("e.json", "g.json", "x.json")))
        self.record("x.json", [{"path": "role.md", "previousSha256": b, "sha256": e}])
        self.assertIn("Historical provenance mismatch: role.md", self.errors(("e.json", "x.json")))

    def test_convergence_must_yield_new_content_and_malformed_records_are_reported(self):
        self.merge([("e.json", self.e), ("g.json", self.g)], sha=self.g)
        self.assertIn("Provenance convergence mismatch: role.md", self.errors())
        self.record("m.json", [{"path": "role.md", "parents": [{"record": "e.json", "sha256": [self.e]}, {"record": "g.json", "sha256": self.g}], "sha256": self.m}])
        self.assertIn("Provenance convergence mismatch: role.md", self.errors())
        self.record("m.json", [{"path": "role.md", "sha256": self.m}])
        self.assertIn("Historical provenance mismatch: role.md", self.errors())


if __name__ == "__main__":
    unittest.main()


class MalformedProvenance(unittest.TestCase):
    def test_bad_evolution_records_return_diagnostics_without_traceback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "qualification").mkdir()
            check = load(root)
            for content in ['{bad', '{}', '{"targets":null}', '{"targets":["bad"]}', '{"targets":[{}]}']:
                (root / "qualification/broken.json").write_text(content)
                errors = check.provenance_errors({"components": []}, [("broken.json", "fixture", {"x"})])
                self.assertTrue(any("Malformed fixture provenance record: broken.json" in error for error in errors))

    def test_legacy_candidate_cli_reports_usage_without_python_stack(self):
        import subprocess, sys
        script = SCRIPT.parent / "candidate.py"
        result = subprocess.run([sys.executable, str(script), "invalid"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("candidate refused:", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
