"""Claude Code quota status line configuration: application service and native settings integration.

Presentation and argument parsing stay in aee.py. This module changes exactly one native
setting (`statusLine`) after explicit consent, keeps a private backup and restoration state,
and never reads credentials, transcripts or other settings values beyond detection.
"""
from datetime import datetime
import json
import os
from pathlib import Path
import shlex
import tempfile
import time

SCHEMA = 1
CAPTURE_MODE = 'claude-capture'
# Capability markers of the INT-08A capture; an older kit lacks them and is not selected.
KIT_MARKER = 'claudeActivity'
KIT_CORE_MARKER = 'response-unchanged'


class Conflict(ValueError):
    """An unresolved native configuration conflict; nothing was written."""


def default_claude_dir():
    return Path(os.environ.get('CLAUDE_CONFIG_DIR') or Path.home() / '.claude')


class Paths:
    def __init__(self, claude_dir):
        # Native statusline commands must work from any project cwd, including spaces.
        self.claude_dir = Path(claude_dir).absolute()
        self.settings = self.claude_dir / 'settings.json'
        self.private = self.claude_dir / 'aee-quota'
        self.store = self.private / 'claude.json'
        self.activity = self.private / 'claude.json.activity'
        self.state = self.private / 'state.json'
        # Stable installation written by `aee.py install --global-harness claude-code`.
        self.kit_script = self.claude_dir / '.aee' / 'kit' / 'scripts' / 'quota-snapshot.mjs'


# Settings files that take precedence over user settings for statusLine (read-only detection).
MANAGED_SETTINGS = [Path('/Library/Application Support/ClaudeCode/managed-settings.json'),
                    Path('/etc/claude-code/managed-settings.json')]


def capture_script(paths, fallback):
    """Prefer the stable installed kit over a (possibly disposable) checkout only when the kit carries the
    current capture behaviour (response evidence in the script; the core module it imports never re-dates
    an unchanged reading on a response alone)."""
    kit = paths.kit_script
    core = kit.parent.parent / 'core' / 'quota-snapshot.mjs'
    try:
        if all(f.is_file() and not f.is_symlink() for f in (kit, core)) and \
                all(m in kit.read_bytes() for m in (CAPTURE_MODE.encode(), KIT_MARKER.encode())) and \
                KIT_CORE_MARKER.encode() in core.read_bytes():
            return kit, 'installed-kit'
    except OSError:
        pass
    return Path(fallback), 'checkout'


def overriding_settings(project_dir=None, managed=None):
    """Higher-precedence settings files that define statusLine; such a value prevents AEE captures."""
    found = []
    candidates = list(MANAGED_SETTINGS if managed is None else managed)
    if project_dir is not None:
        candidates += [Path(project_dir) / '.claude' / 'settings.json', Path(project_dir) / '.claude' / 'settings.local.json']
    for path in candidates:
        try:
            value = json.loads(path.read_text()) if path.is_file() else None
        except (OSError, ValueError):
            found.append(dict(path=str(path), statusLine='unreadable'))
            continue
        if isinstance(value, dict) and 'statusLine' in value:
            found.append(dict(path=str(path), statusLine='defined'))
    return found


def command(node, script, store):
    return shlex.join([str(node), str(script), CAPTURE_MODE, '--store', str(store)])


def desired_status_line(node, script, store):
    return {'type': 'command', 'command': command(node, script, store), 'padding': 0}


def _regular(path, label):
    if path.is_symlink():
        raise Conflict(label + ' is a symbolic link; refused')
    if path.exists() and not path.is_file():
        raise Conflict(label + ' is not a regular file')


def read_settings(paths):
    _regular(paths.settings, 'Claude settings')
    if not paths.settings.exists():
        return None, {}
    raw = paths.settings.read_bytes()
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise Conflict('Claude settings must be a JSON object')
    return raw, value


def read_state(paths):
    _regular(paths.state, 'AEE quota state')
    if not paths.state.exists():
        return {}
    value = json.loads(paths.state.read_text())
    if not isinstance(value, dict) or value.get('schemaVersion') != SCHEMA:
        raise Conflict('Invalid AEE quota state; inspect ' + str(paths.state))
    return value


def _private_dir(path):
    if path.is_symlink():
        raise Conflict('AEE quota directory is a symbolic link; refused')
    path.mkdir(mode=0o700, exist_ok=True)
    if path.stat().st_mode & 0o077:
        raise Conflict('AEE quota directory must be private (mode 0700)')


def _atomic_write(path, data, mode):
    fd, temp = tempfile.mkstemp(prefix='.' + path.name + '.', dir=path.parent)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, 'wb') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def _write_settings(paths, original, value):
    # Refuse if Claude Code or the owner changed the file since it was read.
    current = paths.settings.read_bytes() if paths.settings.exists() else None
    if current != original:
        raise Conflict('Claude settings changed during configuration; retry')
    mode = paths.settings.stat().st_mode & 0o777 if original is not None else 0o600
    _atomic_write(paths.settings, (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode(), mode)


def _write_state(paths, value):
    _atomic_write(paths.state, (json.dumps(dict(value, schemaVersion=SCHEMA), indent=2) + '\n').encode(), 0o600)


def _provenance(paths):
    """Last change versus last provider response with an unchanged reading (diagnostic, never freshness)."""
    try:
        if paths.activity.is_symlink() or not paths.activity.is_file() or paths.activity.stat().st_mode & 0o077:
            return dict(changedAt=None, responseAt=None, lastObservation=None)
        value = json.loads(paths.activity.read_text())
    except (OSError, ValueError):
        return dict(changedAt=None, responseAt=None, lastObservation=None)
    value = value if isinstance(value, dict) else {}
    return dict(changedAt=value.get('changedAt'), responseAt=value.get('responseAt'), lastObservation=value.get('lastObservation'))


STALE_NEXT = ('an owner manual observation (quota-snapshot.mjs prefer-manual) accepted by the budget policy, '
              'or a changed reading in an interactive Claude Code session with the AEE status line '
              '(a provider response alone does not prove an unchanged reading fresh)')


def store_status(paths, max_age_seconds, now=None):
    """Freshness of the stored capture; reading never re-dates it."""
    unavailable = lambda reason: dict(available=False, freshness='unavailable', reason=reason, next=STALE_NEXT)
    if paths.store.is_symlink() or (paths.store.exists() and not paths.store.is_file()):
        return unavailable('store is not a regular file')
    if not paths.store.exists():
        return unavailable('no capture yet (subscriber response with the AEE status line required)')
    if paths.store.stat().st_mode & 0o077:
        return unavailable('store is not private')
    try:
        snapshot = json.loads(paths.store.read_text())
        captured = datetime.fromisoformat(snapshot['capturedAt'].replace('Z', '+00:00')).timestamp()
    except (ValueError, KeyError, TypeError, AttributeError):
        return unavailable('invalid store')
    age = int((now if now is not None else time.time()) - captured)
    fresh = 0 <= age <= max_age_seconds
    result = dict(available=True, capturedAt=snapshot['capturedAt'], ageSeconds=age, fresh=fresh,
                  freshness='fresh' if fresh else 'stale', source=snapshot.get('source'),
                  windows=sorted(snapshot.get('windows', {})), **_provenance(paths))
    if not fresh:
        result['next'] = STALE_NEXT if age >= 0 else 'capture time is in the future; check the host clock'
    return result


def inspect(paths, node, script, max_age_seconds=300, project_dir=None, managed=None):
    """Read-only detection of the native status line and AEE ownership."""
    script, script_kind = capture_script(paths, script)
    _, settings = read_settings(paths)
    state = read_state(paths)
    current = settings.get('statusLine')
    desired = desired_status_line(node, script, paths.store)
    installed = state.get('installed')
    if current is None:
        kind = 'absent'
    elif installed is not None and current == installed:
        kind = 'aee'
    else:
        kind = 'custom'
    overrides = overriding_settings(project_dir, managed)
    node_available = Path(node).is_file() and os.access(node, os.X_OK)
    script_available = script.is_file()
    capture = store_status(paths, max_age_seconds)
    if overrides:
        next_action = 'Owner: inspect overriddenBy settings before changing the user statusLine; use a manual observation meanwhile'
    elif not node_available:
        next_action = 'Owner: select an existing executable with --node, preview, then enable --yes to register its path'
    elif not script_available:
        next_action = 'Owner: restore a reviewed kit, preview, then enable --yes; use a manual observation meanwhile'
    elif kind != 'aee':
        next_action = 'Owner: preview before enable --yes (custom statusLine needs --replace-existing), or retain it and use a manual observation'
    elif current != desired:
        next_action = 'Owner: preview then enable --yes to register the selected kit and Node paths'
    elif capture.get('next'):
        next_action = capture['next']
    else:
        next_action = 'Use the budget admission command; a fresh capture alone does not grant execution'
    return dict(settings=str(paths.settings), statusLine=kind, current=current, desired=desired,
                enabled=kind == 'aee', upToDate=kind == 'aee' and current == desired,
                declined=bool(state.get('declinedAt')), staleOwnership=installed is not None and kind != 'aee',
                hooksDisabled=settings.get('disableAllHooks') is True, script=str(script), scriptSource=script_kind,
                overriddenBy=overrides, nodeAvailable=node_available, scriptAvailable=script_available,
                next=next_action, store=str(paths.store), capture=capture)


def plan_enable(paths, node, script, replace_existing=False):
    """Deterministic enable plan; raises Conflict for anything not explicitly resolved."""
    info = inspect(paths, node, script)
    if info['upToDate']:
        return dict(action='none', reason='already enabled', before=info['current'], after=info['current'])
    if info['statusLine'] == 'aee':
        return dict(action='update', before=info['current'], after=info['desired'])
    if info['statusLine'] == 'custom':
        if info['staleOwnership'] and not replace_existing:
            raise Conflict('Status line changed since AEE enabled it; resolve manually or pass --replace-existing')
        if not replace_existing:
            raise Conflict('Existing custom statusLine; nothing changed. Pass --replace-existing to back it up and '
                           'replace it (disable restores it), or keep it and use manual quota snapshots')
        return dict(action='replace', before=info['current'], after=info['desired'])
    return dict(action='enable', before=None, after=info['desired'])


def enable(paths, node, script, replace_existing=False):
    plan = plan_enable(paths, node, script, replace_existing)
    if plan['action'] == 'none':
        return plan
    _private_dir(paths.private)
    original, settings = read_settings(paths)
    state = read_state(paths)
    if plan['action'] in ('enable', 'replace'):
        # One full backup per activation; the previous value is what disable restores.
        backup = None
        if original is not None:
            fd, name = tempfile.mkstemp(prefix=time.strftime('settings.backup-%Y%m%dT%H%M%S-'), suffix='.json', dir=paths.private)
            os.close(fd)
            backup = Path(name)
            _atomic_write(backup, original, 0o600)
        state = dict(previous=dict(present='statusLine' in settings, value=settings.get('statusLine')),
                     backup=backup.name if backup else None, settingsCreated=original is None)
    _write_state(paths, dict(state, installed=plan['after'], declinedAt=None))
    settings['statusLine'] = plan['after']
    try:
        _write_settings(paths, original, settings)
    except BaseException:
        # Settings untouched: keep state consistent with an un-enabled configuration.
        if plan['action'] != 'update':
            _write_state(paths, dict(state, installed=None))
        raise
    return dict(plan, backup=state.get('backup'))


def disable(paths):
    """Restore the status line recorded before activation; other settings are preserved."""
    state = read_state(paths)
    if not state.get('installed'):
        return dict(action='none', reason='AEE status line not enabled')
    original, settings = read_settings(paths)
    current = settings.get('statusLine')
    if current is None:
        action = 'forget'  # removed by the owner: do not resurrect anything
    elif current != state['installed']:
        raise Conflict('Status line changed since AEE enabled it; nothing restored. Resolve manually.')
    else:
        action = 'restore'
        previous = state.get('previous') or {}
        if previous.get('present'):
            settings['statusLine'] = previous['value']
        else:
            del settings['statusLine']
        if not settings and state.get('settingsCreated'):
            if paths.settings.read_bytes() != original:
                raise Conflict('Claude settings changed during configuration; retry')
            paths.settings.unlink()
        else:
            _write_settings(paths, original, settings)
    _write_state(paths, dict(state, installed=None, previous=None))
    for stored in (paths.store, paths.activity):
        if stored.is_file() and not stored.is_symlink():
            stored.unlink()
    return dict(action=action, restored=(state.get('previous') or {}).get('present', False), backup=state.get('backup'))


def decline(paths):
    """Record the owner's refusal; no native setting is touched."""
    state = read_state(paths)
    if state.get('installed'):
        raise Conflict('AEE status line is enabled; disable it instead of declining')
    _private_dir(paths.private)
    _write_state(paths, dict(state, declinedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())))
    return dict(action='declined')
