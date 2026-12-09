import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireRole } from '../auth/auth.js';
import { ROLES } from '../auth/roles.js';
import { one, rows } from '../db/pg.js';
import { fail } from '../errors.js';
import type { Ctx } from '../services/context.js';
import { paramId } from './util.js';

const PUBLIC = 'id, username, display_name, email, role, source, active, anonymized_at, last_login_at, created_at';

export function userRoutes(ctx: Ctx) {
  const r = Router();

  // ---------------- GDPR self-service (Art. 15 access, Art. 20 portability)
  r.get('/privacy/my-data', async (req, res) => {
    const u = await one(ctx.pool, `SELECT ${PUBLIC} FROM users WHERE id=$1`, [req.user!.id]);
    const movements = await rows(ctx.pool, 'SELECT id, type, product_id, quantity, reference, created_at FROM movements WHERE user_id=$1 ORDER BY id DESC', [req.user!.id]);
    await ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action: 'gdpr.export' });
    res.setHeader('Content-Disposition', `attachment; filename="lagerpuls-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ exportedAt: new Date().toISOString(), profile: u, movements, auditEvents: await ctx.events.exportUser(req.user!.id) });
  });

  // ---------------- admin user management
  r.get('/users', requireRole('admin'), async (_req, res) => res.json(await rows(ctx.pool, `SELECT ${PUBLIC} FROM users ORDER BY username`)));

  r.post('/users', requireRole('admin'), async (req, res) => {
    const b = z.object({ username: z.string().min(2).max(50).regex(/^[a-z0-9._-]+$/i), displayName: z.string().min(1), email: z.string().email().nullish(),
      role: z.enum(ROLES), password: z.string().min(10, 'Use at least 10 characters') }).parse(req.body);
    const u = await one<{ id: number }>(ctx.pool, `INSERT INTO users(username, display_name, email, role, source, password_hash) VALUES (lower($1),$2,$3,$4,'local',$5) RETURNING ${PUBLIC}`,
      [b.username, b.displayName, b.email ?? null, b.role, await bcrypt.hash(b.password, 10)]);
    await ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action: 'user.create', entity: 'user', entityId: u!.id, details: { role: b.role } });
    res.status(201).json(u);
  });

  r.patch('/users/:id', requireRole('admin'), async (req, res) => {
    const id = paramId(req.params);
    const b = z.object({ role: z.enum(ROLES).optional(), active: z.boolean().optional() }).parse(req.body);
    if (id === req.user!.id && (b.active === false || (b.role && b.role !== 'admin'))) fail(409, 'You cannot demote or deactivate yourself');
    const u = await one(ctx.pool, `UPDATE users SET role=coalesce($2,role), active=coalesce($3,active) WHERE id=$1 RETURNING ${PUBLIC}`, [id, b.role ?? null, b.active ?? null]);
    if (!u) fail(404, 'User not found');
    await ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action: 'user.update', entity: 'user', entityId: id, details: b });
    res.json(u);
  });

  /**
   * GDPR Art. 17 erasure. Stock movements must stay for accounting (HGB/AO retention), so the person is
   * pseudonymised instead of deleted: name, e-mail and login are removed, the ledger keeps a neutral id.
   */
  r.post('/users/:id/erase', requireRole('admin'), async (req, res) => {
    const id = paramId(req.params);
    if (id === req.user!.id) fail(409, 'You cannot erase your own account');
    const u = await one(ctx.pool, `UPDATE users SET username='erased-'||id, display_name='Erased user #'||id, email=NULL, password_hash=NULL, active=false, anonymized_at=now()
      WHERE id=$1 AND anonymized_at IS NULL RETURNING ${PUBLIC}`, [id]);
    if (!u) fail(404, 'User not found or already erased');
    const events = await ctx.events.pseudonymizeUser(id);
    await ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action: 'gdpr.erase', entity: 'user', entityId: id, details: { auditEventsPseudonymised: events } });
    res.json({ user: u, auditEventsPseudonymised: events });
  });

  /** Storage limitation: normally run by the daily job; exposed for admins and tests. */
  r.post('/privacy/retention', requireRole('admin'), async (req, res) => {
    const n = await ctx.events.applyRetention(ctx.cfg.AUDIT_RETENTION_DAYS);
    await ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action: 'gdpr.retention', details: { pseudonymised: n, days: ctx.cfg.AUDIT_RETENTION_DAYS } });
    res.json({ pseudonymised: n, olderThanDays: ctx.cfg.AUDIT_RETENTION_DAYS });
  });
  return r;
}
