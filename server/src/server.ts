import http from 'node:http';
import type { Config } from './config.js';
import { createApp } from './app.js';
import { migrate } from './db/migrate.js';
import { createPool, type Db } from './db/pg.js';
import { Bus } from './events/bus.js';
import { MemoryEventStore, MongoEventStore, type EventStore } from './events/store.js';
import { attachRealtime } from './realtime.js';
import type { Ctx } from './services/context.js';

export interface Started { ctx: Ctx; server: http.Server; close(): Promise<void> }

export async function start(cfg: Config, opts: { pool?: Db; events?: EventStore; staticDir?: string; port?: number } = {}): Promise<Started> {
  const pool = opts.pool ?? createPool(cfg.DATABASE_URL);
  await migrate(pool);
  let events = opts.events;
  if (!events) {
    if (cfg.MONGO_URL) events = await MongoEventStore.connect(cfg.MONGO_URL, cfg.MONGO_DB, cfg.TELEMETRY_RETENTION_DAYS);
    else { console.warn('MONGO_URL not set: audit log and telemetry are kept in memory only'); events = new MemoryEventStore(); }
  }
  const ctx: Ctx = { cfg, pool, events, bus: new Bus() };
  const server = http.createServer(createApp(ctx, { staticDir: opts.staticDir }));
  const io = attachRealtime(server, ctx);

  // GDPR storage limitation: pseudonymise old audit entries once a day.
  const retention = setInterval(() => void events!.applyRetention(cfg.AUDIT_RETENTION_DAYS).catch(console.error), 24 * 3600 * 1000);
  retention.unref();

  await new Promise<void>((r) => server.listen(opts.port ?? cfg.PORT, r));
  return {
    ctx, server,
    async close() {
      clearInterval(retention);
      await io.close();
      if (!opts.pool) await pool.end();
      if (!opts.events) await events!.close();
    },
  };
}
