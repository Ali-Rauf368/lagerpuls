import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import { authenticate } from './auth/auth.js';
import { errorHandler } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { catalogRoutes } from './routes/catalog.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { ingestRoutes } from './routes/ingest.js';
import { orderRoutes } from './routes/orders.js';
import { stockRoutes } from './routes/stock.js';
import { userRoutes } from './routes/users.js';
import type { Ctx } from './services/context.js';

export function createApp(ctx: Ctx, opts: { staticDir?: string } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { 'connect-src': ["'self'", 'ws:', 'wss:'] } } }));
  app.use(cors({ origin: ctx.cfg.CORS_ORIGIN.split(','), credentials: true }));
  app.use(express.json({ limit: '5mb' }));
  if (ctx.cfg.NODE_ENV !== 'test') app.use(pinoHttp({ redact: ['req.headers.authorization', 'req.headers["x-api-key"]'], autoLogging: { ignore: (req) => req.url === '/api/health' } }));

  app.get('/api/health', async (_req, res) => {
    await ctx.pool.query('SELECT 1');
    res.json({ status: 'ok', time: new Date().toISOString() });
  });
  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/ingest', ingestRoutes(ctx));

  const api = express.Router();
  api.use(authenticate(ctx.cfg));
  api.use(catalogRoutes(ctx), stockRoutes(ctx), orderRoutes(ctx), dashboardRoutes(ctx), userRoutes(ctx));
  app.use('/api', api);
  app.use('/api', (_req, res) => void res.status(404).json({ error: 'Not found' }));

  // Production: serve the built React app.
  if (opts.staticDir && fs.existsSync(opts.staticDir)) {
    app.use(express.static(opts.staticDir, { maxAge: '1h', index: false }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(opts.staticDir!, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
