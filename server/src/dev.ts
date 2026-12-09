/**
 * Zero-setup local development: starts an embedded PostgreSQL 17 in server/.data,
 * seeds demo data and runs the API on :4100. No Docker, Mongo or LDAP needed
 * (audit log & telemetry use the in-memory store unless MONGO_URL is set).
 */
import fs from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { loadConfig } from './config.js';
import { createPool } from './db/pg.js';
import { migrate } from './db/migrate.js';
import { seed, seedTelemetry, DEMO_PASSWORD, DEMO_USERS } from './db/seed.js';
import { MemoryEventStore, MongoEventStore } from './events/store.js';
import { start } from './server.js';

const cfg = loadConfig();
let pool;
let embedded: EmbeddedPostgres | undefined;
if (process.env.DATABASE_URL) pool = createPool(cfg.DATABASE_URL);
else {
  const dir = path.resolve('.data/pg');
  const port = 54320;
  embedded = new EmbeddedPostgres({ databaseDir: dir, port, user: 'lagerpuls', password: 'lagerpuls', persistent: true, onLog: () => {} });
  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase('lagerpuls').catch(() => {});
  pool = createPool(`postgres://lagerpuls:lagerpuls@localhost:${port}/lagerpuls`);
}
const events = cfg.MONGO_URL ? await MongoEventStore.connect(cfg.MONGO_URL, cfg.MONGO_DB, cfg.TELEMETRY_RETENTION_DAYS) : new MemoryEventStore();
await migrate(pool);
if (await seed(pool, events)) console.log('Seeded demo data');
else if (!cfg.MONGO_URL) await seedTelemetry(pool, events); // in-memory store starts empty
const app = await start(cfg, { pool, events });
console.log(`API on http://localhost:${cfg.PORT}  ·  users: ${DEMO_USERS.map((u) => u[0]).join(', ')}  ·  password: ${DEMO_PASSWORD}`);

const stop = async () => { await app.close(); await pool.end(); await embedded?.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
