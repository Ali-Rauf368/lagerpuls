import { Router } from 'express';
import { z } from 'zod';
import { authenticate, login, signToken } from '../auth/auth.js';
import { one } from '../db/pg.js';
import { HttpError } from '../errors.js';
import type { Ctx } from '../services/context.js';

export function authRoutes(ctx: Ctx) {
  const r = Router();
  const tries = new Map<string, { n: number; until: number }>(); // simple brute-force brake per username+ip

  r.post('/login', async (req, res) => {
    const { username, password } = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).parse(req.body);
    const key = username.toLowerCase() + '|' + req.ip;
    const t = tries.get(key);
    if (t && t.n >= 5 && t.until > Date.now()) return void res.status(429).json({ error: 'Too many attempts, try again in a few minutes' });
    try {
      const user = await login(ctx.cfg, ctx.pool, username, password);
      tries.delete(key);
      await ctx.events.audit({ userId: user.id, username: user.username, action: 'auth.login', ip: req.ip ?? null });
      res.json({ token: signToken(ctx.cfg, user), user });
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        tries.set(key, { n: (t && t.until > Date.now() ? t.n : 0) + 1, until: Date.now() + 5 * 60000 });
        await ctx.events.audit({ userId: null, username: username.toLowerCase(), action: 'auth.failed', ip: req.ip ?? null });
      }
      throw e;
    }
  });

  r.get('/me', authenticate(ctx.cfg), async (req, res) => {
    const u = await one(ctx.pool, 'SELECT id, username, display_name, email, role, source, last_login_at FROM users WHERE id=$1', [req.user!.id]);
    res.json(u);
  });
  return r;
}
