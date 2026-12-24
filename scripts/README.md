# Repository scripts

Status: One implemented local structural check; installation and maintenance planned.

Run `python3 scripts/check-foundation.py` from a checkout. It requires Python 3.8+
and its standard library, reads repository content, performs no network calls and
writes no repository files. A nonzero exit means a structural invariant failed.
It checks required artifacts, local file links in the declared foundation Markdown,
concise agent entry points,
the preserved license and absence of GitHub workflow files. It does not validate
runtime behavior, detect all secrets, verify Markdown anchors or parse CI semantics.

Future install, upgrade, diagnostic and uninstall scripts belong here once real
components exist. They must document prerequisites and side effects, scope writes
to the project by default, preserve user configuration, describe rollback and require
explicit authorization for global, paid or irreversible operations. No placeholder
installer or maintenance command is provided.
