# Orchestration

Status: Imported programmatic engine, reusable direct/native contracts and an
experimental optional Effect workflow for a single synthetic mission.

- [Direct/native](native/README.md): scoped roles and independent gates without a runner.
- [Programmatic](programmatic/README.md): direct, sequential, parallel and hybrid
  plans, bounded execution, persistent journals, selective invalidation and resume.

- [Optional Effect](effect/README.md): single-mission synthetic activity, SQLite
  persistence and explicitly reconciled recovery; no live execution or corrections.

Harness execution and permissions remain in harness integrations. Methodology
sequencing/artifacts remain in methodology integrations. The imported engine's
historical qualification and remaining limits are recorded separately (source archive: `qualification/orchestration.md`).
