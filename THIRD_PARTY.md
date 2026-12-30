# Third-party licensing and attribution policy

The existing [Apache License 2.0](LICENSE) is preserved. KIT-01B imports selected owner-original engineering assets under explicit
Apache-2.0 redistribution authorization; see provenance (source archive: `qualification/provenance.json`).
No third-party implementation is bundled. RTK (observed Apache-2.0), Context Mode
(observed Elastic-2.0) and AIDD telemetry helpers stay externally installed with
their upstream terms. The optional Paseo SDK `@getpaseo/client@0.22.4` (observed Apache-2.0 in its installed
manifest, INT-06A (source archive: `qualification/int06a.md`)) is resolved from an owner-supplied installation and never bundled. Pea-tracker's general PolyForm Noncommercial license is not
reapplied to the selected owner-authorized original contributions. Names of tools and frameworks
identify intended integrations and do not imply endorsement or bundled licensing.
Git is an external tool that AEE executes as a separate process (mission freeze, protected generations); it is
never bundled, linked or distributed. Its upstream licence is GPL-2.0-only per the Git project
(<https://git-scm.com/about>: "released under the GNU General Public License version 2.0"; `COPYING` in git/git:
"v2, not v2.2 or v3.x"), checked 2026-12-30; vendor builds carry their distributor's terms.
Licence evidence records under `qualification/` ship in the source archive only; the user archive carries
LICENSE, this file and the SBOM (`distribution/sbom.cdx.json`, property `aee:licenseEvidence` per component).

Before importing code, prompts, profiles, documentation, examples, datasets or
other assets, record the source, exact version or revision, upstream license,
modifications, intended distribution and required attribution in an inventory next
to the component. Include transitive dependencies when dependencies are introduced.
Local availability alone does not grant redistribution rights.

INT-06D optionally loads existing external `effect@4.2.2` and
`@effect/sql-sqlite-node@4.2.2`, both MIT per inspected installed metadata. No
third-party code, dependency tree or lockfile is copied or distributed. These
packages declare no runtime dependencies beyond the SQLite package’s Effect peer.
The [component inventory and constraints](orchestration/effect/README.md) describe
version checks and qualified scope; installation/provisioning remains outside INT-06D.

Check compatibility with Apache-2.0 distribution and all upstream obligations.
Preserve copyright, license and NOTICE content where required. Vendor license texts
with distributed material when required; do not relabel upstream material as AEE.
Unknown, absent or incompatible licensing blocks import until resolved. Ask a
maintainer when obligations are unclear.

Add a repository NOTICE file if imported material requires one. Do not invent
upstream notices or claim an inventory covers assets that have not been reviewed.
A future dependency change must document its license and attribution impact in
its pull request. Record future import reviews before distribution.
