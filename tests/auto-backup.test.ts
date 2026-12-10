/**
 * Automatic local backups: opening and end-of-day copies in the managed
 * backups folder, a 30-day retention that only ever touches automatic copies,
 * and nothing written before setup has created an owner.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/auto-backup.test.ts
 */
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const Module = require('module');
const originalLoad = Module._load;
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-auto-backup-'));
Module._load = function (request: string) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  return originalLoad.apply(this, arguments as any);
};

const { initDatabase, getDatabase, closeDatabase, now, listBackups } = require('../main/db');
const {
  autoBackup, autoBackupFileName, autoBackupsToPrune, storeClock, AUTO_BACKUP_PREFIX,
} = require('../main/services/auto-backup');

const backupDir = path.join(testDir, 'backups');
const autoFiles = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []).filter((f) => f.startsWith(AUTO_BACKUP_PREFIX));

async function main() {
  console.log('Automatic backups');
  console.log('='.repeat(60));

  assert.equal(autoBackupFileName('2026-12-10', 'apertura', '083015'), 'flo-backup-auto-2026-12-10-apertura-083015.db');
  const clock = storeClock(new Date('2026-12-11T02:30:00Z'), 'America/Bogota');
  assert.deepEqual(clock, { date: '2026-12-10', hour: 21, time: '213000' }, 'the store-local day and hour are used, not UTC');
  assert.equal(storeClock(new Date('2026-12-11T02:30:00Z'), 'Not/AZone').date.length, 10, 'an invalid timezone falls back instead of throwing');
  console.log('   ✓ file names and store-local clock');

  const pruned = autoBackupsToPrune([
    'flo-backup-auto-2026-11-09-apertura-080000.db',
    'flo-backup-auto-2026-11-10-cierre-220000.db',
    'flo-backup-auto-2026-12-10-apertura-080000.db',
    'flo-backup-2020-01-01T00-00-00-000Z-abcd.db',
    'flo-backup-pre-v80-to-v94.db',
  ], '2026-12-10');
  assert.deepEqual(pruned, ['flo-backup-auto-2026-11-09-apertura-080000.db'], 'only automatic copies past 30 days are removed');
  console.log('   ✓ retention keeps 30 days and never touches manual or pre-migration copies');

  initDatabase();
  autoBackup.start();
  await autoBackup.runClosing();
  assert.equal(autoFiles().length, 0, 'nothing is backed up before setup creates an owner');
  await autoBackup.stop();
  console.log('   ✓ no backups before setup');

  getDatabase().prepare(`INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
                         VALUES ('owner-1', 'Dueña', 'owner@test.local', 'x', 'owner', 1, ?, ?)`).run(now(), now());
  getDatabase().prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('timezone', 'America/Bogota', ?)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(now());
  fs.mkdirSync(backupDir, { recursive: true });
  const stale = 'flo-backup-auto-2000-01-01-apertura-080000.db';
  const manual = 'flo-backup-2000-01-01T00-00-00-000Z-abcd.db';
  fs.writeFileSync(path.join(backupDir, stale), '');
  fs.writeFileSync(path.join(backupDir, manual), '');

  autoBackup.start();
  await autoBackup.runClosing();
  await autoBackup.stop();

  const files = autoFiles();
  assert.ok(files.some((f) => /-apertura-\d{6}\.db$/.test(f)), 'opening the program writes an opening backup');
  assert.ok(files.some((f) => /-cierre-\d{6}\.db$/.test(f)), 'closing the day writes a closing backup');
  assert.ok(!files.includes(stale), 'an automatic backup past retention is removed');
  assert.ok(fs.existsSync(path.join(backupDir, manual)), 'a manual backup is kept regardless of age');
  const listed = listBackups().filter((b: { fileName: string }) => b.fileName.startsWith(AUTO_BACKUP_PREFIX));
  assert.ok(listed.length >= 2 && listed.every((b: { kind: string }) => b.kind === 'auto'), 'Settings lists them as automatic backups');
  const copy = new (require('better-sqlite3'))(path.join(backupDir, files.find((f) => f.includes('-cierre-'))!), { readonly: true });
  assert.equal(copy.prepare("SELECT name FROM users WHERE id = 'owner-1'").get()?.name, 'Dueña', 'the backup holds the live data');
  copy.close();
  console.log('   ✓ opening and closing backups are written, listed and restorable');
}

main()
  .then(() => {
    closeDatabase();
    Module._load = originalLoad;
    fs.rmSync(testDir, { recursive: true, force: true });
    console.log('\n✅ Automatic backup tests passed');
  })
  .catch((error) => {
    try { closeDatabase(); } catch { }
    Module._load = originalLoad;
    fs.rmSync(testDir, { recursive: true, force: true });
    console.error(error);
    process.exit(1);
  });
