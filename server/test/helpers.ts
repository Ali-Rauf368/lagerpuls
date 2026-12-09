import crypto from 'node:crypto';
import pg from 'pg';
import { loadConfig, type Config } from '../src/config.js';
import { createPool } from '../src/db/pg.js';
import { migrate } from '../src/db/migrate.js';
import { seed, DEMO_PASSWORD } from '../src/db/seed.js';
import { MemoryEventStore, MongoEventStore, type EventStore } from '../src/events/store.js';
import type { LiveEvent } from '../src/events/bus.js';
import { start } from '../src/server.js';

export const NIFI_KEY = 'test-nifi-key-123';

/** Fresh database + seeded demo data + API on a random port. */
export async function setupApp(env: Partial<Record<keyof Config, string>> = {}) {
  const dbName = 't_' + crypto.randomBytes(6).toString('hex');
  const admin = new pg.Client({ connectionString: process.env.TEST_PG_URL + '/postgres' });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();

  const cfg = loadConfig({ NODE_ENV: 'test', NIFI_API_KEY: NIFI_KEY, JWT_SECRET: 'test-secret-0123456789', DATABASE_URL: `${process.env.TEST_PG_URL}/${dbName}`, ...env });
  const pool = createPool(cfg.DATABASE_URL);
  await migrate(pool);
  const events: EventStore = process.env.TEST_MONGO_URL ? await MongoEventStore.connect(process.env.TEST_MONGO_URL, dbName, 90) : new MemoryEventStore();
  await seed(pool, events);
  const app = await start(cfg, { pool, events, port: 0 });
  const port = (app.server.address() as { port: number }).port;
  const base = `http://localhost:${port}`;
  const live: LiveEvent[] = [];
  app.ctx.bus.subscribe((e) => live.push(e));

  async function call<T = any>(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as T };
  }
  const tokens: Record<string, string> = {};
  async function login(username: string, password = DEMO_PASSWORD) {
    if (tokens[username] && password === DEMO_PASSWORD) return tokens[username];
    const r = await call(null, 'POST', '/auth/login', { username, password });
    if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.body)}`);
    return (tokens[username] = r.body.token);
  }
  const nifi = (path: string, body: unknown) => call(null, 'POST', '/ingest' + path, body, { 'X-Api-Key': NIFI_KEY });

  /** Look up ids by human codes. */
  const ids = {
    product: async (sku: string) => (await pool.query('SELECT id FROM products WHERE sku=$1', [sku])).rows[0].id as number,
    location: async (wh: string, code: string) => (await pool.query('SELECT l.id FROM locations l JOIN warehouses w ON w.id=l.warehouse_id WHERE w.code=$1 AND l.code=$2', [wh, code])).rows[0].id as number,
    warehouse: async (code: string) => (await pool.query('SELECT id FROM warehouses WHERE code=$1', [code])).rows[0].id as number,
  };
  const qty = async (sku: string, wh?: string, code?: string) => (await pool.query(`SELECT coalesce(sum(s.quantity),0)::int q, coalesce(sum(s.reserved),0)::int r FROM stock s
    JOIN products p ON p.id=s.product_id JOIN locations l ON l.id=s.location_id JOIN warehouses w ON w.id=l.warehouse_id
    WHERE p.sku=$1 AND ($2::text IS NULL OR w.code=$2) AND ($3::text IS NULL OR l.code=$3)`, [sku, wh ?? null, code ?? null])).rows[0] as { q: number; r: number };

  return {
    base, port, ctx: app.ctx, pool, events, live, call, login, nifi, ids, qty,
    async close() {
      await app.close(); await events.close(); await pool.end();
      const a = new pg.Client({ connectionString: process.env.TEST_PG_URL + '/postgres' });
      await a.connect(); await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await a.end();
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof setupApp>>;
