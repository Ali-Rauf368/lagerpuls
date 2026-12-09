import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

/**
 * One PostgreSQL server for the whole run; each test file gets its own database.
 * In CI, TEST_PG_URL points at the GitHub Actions postgres service instead.
 */
export default async function setup() {
  if (process.env.TEST_PG_URL) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lagerpuls-pg-'));
  const port = 54400 + Math.floor(Math.random() * 500);
  const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'postgres', persistent: false, onLog: () => {} });
  await pg.initialise();
  await pg.start();
  process.env.TEST_PG_URL = `postgres://postgres:postgres@localhost:${port}`;
  return async () => { await pg.stop(); fs.rmSync(dir, { recursive: true, force: true }); };
}
