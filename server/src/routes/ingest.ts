import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import type { Ctx } from '../services/context.js';
import { ingestAsn, ingestStockCount, ingestTelemetry } from '../services/ingest.js';

/** Machine-to-machine endpoints for Apache NiFi. Authenticated by a shared API key (constant-time compare). */
export function ingestRoutes(ctx: Ctx) {
  const r = Router();
  const apiKey: RequestHandler = (req, res, next) => {
    const given = Buffer.from(String(req.headers['x-api-key'] ?? ''));
    const want = Buffer.from(ctx.cfg.NIFI_API_KEY);
    if (given.length === want.length && crypto.timingSafeEqual(given, want)) return next();
    res.status(401).json({ error: 'Invalid API key' });
  };
  r.use(apiKey);
  // 200 for both new and duplicate deliveries, so NiFi treats retries as success.
  r.post('/asn', async (req, res) => res.json(await ingestAsn(ctx, req.body)));
  r.post('/stock-count', async (req, res) => res.json(await ingestStockCount(ctx, req.body)));
  r.post('/telemetry', async (req, res) => res.json(await ingestTelemetry(ctx, req.body)));
  return r;
}
