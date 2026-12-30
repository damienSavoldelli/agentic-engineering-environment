#!/usr/bin/env python3
"""Deterministic public packaging and release metadata checks; no network."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
# Candidate/closure records are not needed to use the kit and avoid self-referential packaging.
EXCLUDED = {'qualification/kit-01c-candidate.json', 'qualification/kit-01c.md',
            'qualification/kit-01c-validation.md', 'qualification/kit-01c-review.md'}


# Reuse the packaging link grammar for full/source and user-profile checks.
_spec = importlib.util.spec_from_file_location('integration_links', ROOT / 'scripts/check-integration.py')
_links = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_links)
markdown_destinations = _links.markdown_destinations


def runtime_imports(text):
    """Conservative lexical screen, not JavaScript evaluation or a universal SBOM.

    Literal direct import/require forms are enumerated. Computed calls and any
    createRequire use require explicit review; other aliases/general JS are not
    statically decidable by this screen. Optional reviewed files are pinned below.
    """
    import re
    # Preserve strings while removing comments, so quoted examples do not become calls.
    tokens = re.compile(r'''(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|//[^\n]*|/\*[\s\S]*?\*/''')
    clean = tokens.sub(lambda m: ' ' * len(m[0]) if m[0].startswith(('//', '/*')) else m[0], text)
    code = tokens.sub(lambda m: ' ' * len(m[0]), clean)
    refs, unknown = [], []
    # Code evaluation and loader rebinding cannot establish a literal closure.
    # Refuse even a captured identifier: evaluating the string is not this check's job.
    if re.search(r'\b(?:eval|Function)\b(?=\s*(?:[\[(.,;)}]|$))', code):
        unknown.append('code evaluation requires review')
    if (re.search(r'\bmodule\s*(?:\.\s*require\b|\[)', code)
            or re.search(r'\brequire\s*(?:\.\s*(?:bind|call|apply)\b|\[)', code)):
        unknown.append('indirect runtime loader requires review')
    # Locate calls in code (string/comment contents cannot masquerade as calls).
    for match in re.finditer(r'\b(import|require)\s*\(', code):
        start = match.end()
        literal = re.match(r'''\s*(['"])([^'"\\]*)\1\s*\)''', clean[start:])
        if literal:
            refs.append(literal[2])
        else:
            unknown.append(match[1] + '(computed)')
    # A createRequire alias can have any name: refuse the factory rather than guessing.
    local_factory = (len(re.findall(r'\bcreateRequire\b', code)) == 2
                     and re.search(r'const\s+require\s*=\s*createRequire\s*\(\s*import\.meta\.url\s*\)', code)
                     and re.search(r"import\s*\{\s*createRequire\s*\}\s*from\s*['\"]node:module['\"]", clean))
    if re.search(r'\bcreateRequire\b', code) and not local_factory:
        unknown.append('createRequire/alias resolution requires review')
    if re.search(r'\b(?:const|let|var)\s+\w+\s*=\s*require\b(?!\s*\()', code):
        unknown.append('require alias requires review')
    for match in re.finditer(r'''\b(?:import|export)\s+[^;]*?\bfrom\s*(['"])([^'"]+)\1|\bimport\s*(['"])([^'"]+)\3''', clean):
        if re.match(r'\b(?:import|export)\b', code[match.start():]):
            refs.append(match[2] or match[4])
    return refs, unknown


def runtime_errors(root, selected, builtins):
    """Check literal closure; unknown cases fail unless the entire optional file is reviewed/pinned."""
    reviewed_optional = {
        # External owner-supplied AIDD helper resolution; no helper is bundled.
        'scripts/telemetry-context.cjs': '1fa60bf47c758a8db3e002e3d30152bcb9806c7e9e7748b1893ed4a26689dfe7',
        # Owner-selected Paseo SDK resolved from an explicit external SDK root.
        'integrations/harnesses/paseo-adapter.js': '62cd82164de60011fdab1baf00cc427a2492be9e6aefe31733f833026fbd3df3',
        # Optional Effect packages resolved from the owner's external SDK root.
        'orchestration/effect/workflow.mjs': '93dfebdae1c4278fd158e336ca1ebbb94119a575544795e759c3c762df531174',
    }
    errors = []
    for name in sorted(selected):
        if not name.endswith(('.mjs', '.js', '.cjs')):
            continue
        source = root / name
        refs, unknown = runtime_imports(source.read_text())
        if unknown and hashlib.sha256(source.read_bytes()).hexdigest() != reviewed_optional.get(name):
            errors.append('Unknown runtime import closure: ' + name + ': ' + ', '.join(unknown))
        for ref in refs:
            if ref.startswith('node:') or ref in builtins:
                continue
            if ref.startswith('.'):
                target = (source.parent / ref).resolve()
                if target.is_relative_to(root) and target.relative_to(root).as_posix() in selected:
                    continue
            errors.append('Unpackaged runtime import: ' + name + ' -> ' + ref)
    return errors


def main():
    listed = json.loads((ROOT / 'distribution/files.json').read_text())
    actual = subprocess.check_output(['git', 'ls-files', '--cached', '--others',
                                      '--exclude-standard', '-z'], cwd=ROOT)
    expected = sorted({p.decode() for p in actual.split(b'\0') if p} - EXCLUDED)
    if listed != expected:
        raise ValueError('Distribution inventory differs from public files; review distribution/files.json')
    for name in listed:
        p = ROOT / name
        if p.is_symlink() or not p.is_file() or not p.resolve().is_relative_to(ROOT):
            raise ValueError('Unsafe package member: ' + name)
    version = (ROOT / 'VERSION').read_text().strip()
    if version != '0.1.0-rc.3' or version not in (ROOT / 'CHANGELOG.md').read_text():
        raise ValueError('Release metadata mismatch')
    # The default selection lives once, in Node (core/services/installation.mjs); validate and inspect it there.
    module = (ROOT / 'core/services/installation.mjs').as_uri()
    probe = subprocess.run(['node', '--input-type=module', '-e',
                            f'import {{ DEFAULT_CONFIG, validateConfig }} from {json.dumps(module)};'
                            ' process.stdout.write(JSON.stringify({ errors: validateConfig({ ...DEFAULT_CONFIG }),'
                            ' defaults: DEFAULT_CONFIG }));'], capture_output=True, text=True, check=True)
    default = json.loads(probe.stdout)
    if default['errors'] or any(default['defaults'][k] for k in ['telemetry', 'rtk', 'contextMode']):
        raise ValueError('Optional resources must default off')
    # Ensure link targets in the distributed documentation are packaged as well.
    import re
    from urllib.parse import unquote, urlsplit
    public = {(ROOT / n).resolve() for n in listed}
    for name in listed:
        p = ROOT / name
        if p.suffix != '.md':
            continue
        for link in markdown_destinations(p.read_text()):
            parsed = urlsplit(link.strip('<>'))
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            target = (p.parent / unquote(parsed.path)).resolve()
            if not target.is_relative_to(ROOT) or not target.exists() or (target.is_file() and target not in public):
                raise ValueError('Unpackaged link: ' + name + ' -> ' + link)
    # INT-09Z-FIN-P3b (Z-43): Markdown shipped in the user archive never links to a file or directory excluded from it;
    # source-only references use the textual form `label (source archive: path)`.
    import importlib.util
    spec = importlib.util.spec_from_file_location('build_archive', ROOT / 'scripts/build-archive.py')
    build_archive = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build_archive)
    user = set(build_archive.profile_names(ROOT, listed, 'user'))
    for name in sorted(user):
        if not name.endswith('.md'):
            continue
        for link in markdown_destinations((ROOT / name).read_text()):
            parsed = urlsplit(link.strip('<>'))
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            rel = (ROOT / name).parent.joinpath(unquote(parsed.path)).resolve().relative_to(ROOT).as_posix()
            inside = [n for n in listed if n == rel or n.startswith(rel.rstrip('/') + '/')]
            if inside and not any(n in user for n in inside):
                raise ValueError('Source-only link in the user archive: ' + name + ' -> ' + link + ' (use `label (source archive: path)`)')
    builtins = set(json.loads(subprocess.check_output(['node', '-p', 'JSON.stringify(require("module").builtinModules)'], text=True)))
    errors = runtime_errors(ROOT, user, builtins)
    if errors:
        raise ValueError('\n'.join(errors))
    # Preserve the exact published adoption destination, independently of heading slug rules.
    adoption = (ROOT / 'qualification/README.md').read_text()
    if '<a id="kit-02-initial-real-world-adoption"></a>' not in adoption:
        raise ValueError('Missing stable KIT-02 adoption anchor')
    print(f'PASS: {len(listed)} exact public package files; safe paths, local links (none source-only in the user archive), {version}, dormant defaults')


if __name__ == '__main__':
    main()
