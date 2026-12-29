#!/usr/bin/env python3
"""Deterministic public packaging and release metadata checks; no network."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
# Candidate/closure records are not needed to use the kit and avoid self-referential packaging.
EXCLUDED = {'qualification/kit-01c-candidate.json', 'qualification/kit-01c.md',
            'qualification/kit-01c-validation.md', 'qualification/kit-01c-review.md'}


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
    if version != '0.1.0-rc.1' or version not in (ROOT / 'CHANGELOG.md').read_text():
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
        for link in re.findall(r'\[[^\]\n]*\]\(([^)\s]+)\)', p.read_text()):
            parsed = urlsplit(link.strip('<>'))
            if parsed.scheme or parsed.netloc or not parsed.path:
                continue
            target = (p.parent / unquote(parsed.path)).resolve()
            if not target.is_relative_to(ROOT) or not target.exists() or (target.is_file() and target not in public):
                raise ValueError('Unpackaged link: ' + name + ' -> ' + link)
    print(f'PASS: {len(listed)} exact public package files; safe paths, local links, {version}, dormant defaults')


if __name__ == '__main__':
    main()
