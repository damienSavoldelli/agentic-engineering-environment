// Read-only capability detection; no dependencies, configuration or global mutation.
let sqlite = false;
let sqliteBackup = false;
try {
  const runtime = await import('node:sqlite');
  sqlite = typeof runtime.DatabaseSync === 'function';
  sqliteBackup = typeof runtime.backup === 'function';
} catch { /* Missing capability is reported, not repaired. */ }
const nodeMajor = Number(process.versions.node.split('.')[0]);
console.log(JSON.stringify({
  node: process.versions.node,
  programmaticRuntime: nodeMajor >= 22,
  sqlite,
  sqliteBackup,
  effectRuntime: nodeMajor >= 22 && sqlite && sqliteBackup,
}));
