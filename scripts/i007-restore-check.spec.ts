// node --test scripts/i007-restore-check.spec.ts (Docker Compose, PostgreSQL 17)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('I007: check the latest completed backup without modifying the source', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'i007-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  const env = { ...process.env, COMPOSE_PROJECT_NAME: 'i007-' + crypto.randomUUID() };
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd, env, encoding: 'utf8' }).trim();
  const compose = (...args: string[]) =>
    run('docker', 'compose', '-f', 'compose.production.yml', ...args);
  const query = (sql: string) =>
    compose(
      'exec',
      '-T',
      'postgres',
      'psql',
      '-XAt',
      '-U',
      'beauty',
      '-d',
      'beauty_test',
      '-c',
      sql,
    );
  const check = () => spawnSync('./scripts/restore-check.sh', { cwd, env, encoding: 'utf8' });

  mkdirSync(join(cwd, 'scripts'));
  for (const script of ['backup.sh', 'restore-check.sh']) {
    copyFileSync(join(import.meta.dirname, script), join(cwd, 'scripts', script));
  }
  writeFileSync(join(cwd, '.env'), '');
  writeFileSync(
    join(cwd, 'compose.production.yml'),
    `
services:
  postgres:
    image: postgres:17-alpine
    network_mode: none
    tmpfs: /var/lib/postgresql/data
    environment:
      POSTGRES_USER: beauty
      POSTGRES_DB: beauty_test
      POSTGRES_HOST_AUTH_METHOD: trust
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "beauty", "-d", "beauty_test"]
      interval: 1s
      retries: 20
`,
  );
  try {
    compose('up', '-d', '--wait');
    // A database with the same name as the disposable one must survive on the source server.
    query('CREATE DATABASE restore_check');
    const databases = query('SELECT oid, datname FROM pg_database ORDER BY oid');
    query(`
      CREATE TABLE location AS SELECT 1 AS id;
      CREATE TABLE customer AS SELECT generate_series(1,2) AS id;
      CREATE TABLE appointment AS SELECT generate_series(1,3) AS id;
    `);
    const backups = join(cwd, 'backups');
    mkdirSync(backups);
    writeFileSync(join(backups, 'beauty-20990101T000000Z.dump.partial'), 'unfinished');
    await t.test('rejects a partial backup', () => {
      const result = check();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /no .*backup/i);
    });

    run('./scripts/backup.sh');
    writeFileSync(join(backups, 'beauty-20000101T000000Z.dump'), 'older');
    await t.test('restores a real dump and verifies all three counts', () => {
      const result = check();
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Restored:\s+salons=1 customers=2 appointments=3/);
    });

    await t.test('reports only the latest successful dump after the panel migration', () => {
      query(
        readFileSync(
          join(
            import.meta.dirname,
            '../apps/api/prisma/migrations/20270103196000_panel_backup/migration.sql',
          ),
          'utf8',
        ),
      );
      run('./scripts/backup.sh');
      const first = query('SELECT completed_at FROM backup_status');
      assert.ok(first);
      run('./scripts/backup.sh');
      assert.equal(query('SELECT count(*) FROM backup_status'), '1');
      assert.ok(query('SELECT completed_at FROM backup_status') > first);
    });

    query('INSERT INTO appointment VALUES (4)');
    await t.test('detects a difference and preserves the newer visit', () => {
      const result = check();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /mismatch/i);
      assert.match(result.stdout, /Source:\s+salons=1 customers=2 appointments=4/);
      assert.match(result.stdout, /Restored:\s+salons=1 customers=2 appointments=3/);
      assert.equal(query('SELECT max(id) FROM appointment'), '4');
    });

    writeFileSync(join(backups, 'beauty-20980101T000000Z.dump'), 'damaged');
    const files = readdirSync(backups);
    await t.test(
      'fails on the latest damaged dump without falling back or deleting backups',
      () => {
        const result = check();
        assert.equal(result.status, 1);
        assert.match(result.stderr, /restore failed/i);
        assert.match(result.stderr, /pg_restore/);
        assert.deepEqual(readdirSync(backups), files);
        assert.equal(query('SELECT max(id) FROM appointment'), '4');
      },
    );
    assert.equal(query('SELECT oid, datname FROM pg_database ORDER BY oid'), databases);
  } finally {
    compose('down');
  }
});
