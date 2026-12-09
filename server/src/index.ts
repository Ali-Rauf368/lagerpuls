import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { start } from './server.js';

const cfg = loadConfig();
const staticDir = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
const app = await start(cfg, { staticDir });
console.log(`Lagerpuls API listening on :${cfg.PORT} (${cfg.NODE_ENV})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, async () => { await app.close(); process.exit(0); });
