import type { RequestHandler } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import type { Config } from '../config.js';
import { one, type Db } from '../db/pg.js';
import { fail } from '../errors.js';
import { ldapAuthenticate } from './ldap.js';
import { atLeast, type Role } from './roles.js';

export interface SessionUser { id: number; username: string; displayName: string; role: Role }

declare module 'express-serve-static-core' {
  interface Request { user?: SessionUser }
}

interface UserRow { id: number; username: string; display_name: string; role: Role; source: 'local' | 'ldap'; password_hash: string | null; active: boolean }

export const signToken = (cfg: Config, u: SessionUser) =>
  jwt.sign({ sub: String(u.id), username: u.username, name: u.displayName, role: u.role }, cfg.JWT_SECRET, { expiresIn: cfg.JWT_TTL as SignOptions['expiresIn'] });

export function verifyToken(cfg: Config, token: string): SessionUser {
  const p = jwt.verify(token, cfg.JWT_SECRET) as jwt.JwtPayload;
  return { id: Number(p.sub), username: p.username, displayName: p.name, role: p.role };
}

/** Directory first (if configured), then local accounts. Directory users are mirrored into Postgres. */
export async function login(cfg: Config, pool: Db, username: string, password: string): Promise<SessionUser> {
  const name = username.trim().toLowerCase();
  const existing = await one<UserRow>(pool, 'SELECT * FROM users WHERE username=$1', [name]);
  if (existing && !existing.active) fail(401, 'Invalid username or password');

  if (cfg.LDAP_URL && existing?.source !== 'local') {
    const d = await ldapAuthenticate(cfg, name, password);
    if (d) {
      if (!d.role) fail(403, 'Your directory account is not in any warehouse group');
      const u = await one<UserRow>(pool,
        `INSERT INTO users(username, display_name, email, role, source, last_login_at) VALUES ($1,$2,$3,$4,'ldap',now())
         ON CONFLICT (username) DO UPDATE SET display_name=EXCLUDED.display_name, email=EXCLUDED.email, role=EXCLUDED.role, last_login_at=now()
         RETURNING *`, [name, d.displayName, d.email, d.role]);
      return { id: u!.id, username: u!.username, displayName: u!.display_name, role: u!.role };
    }
  }
  if (existing?.source === 'local' && existing.password_hash && (await bcrypt.compare(password, existing.password_hash))) {
    await pool.query('UPDATE users SET last_login_at=now() WHERE id=$1', [existing.id]);
    return { id: existing.id, username: existing.username, displayName: existing.display_name, role: existing.role };
  }
  return fail(401, 'Invalid username or password');
}

export const authenticate = (cfg: Config): RequestHandler => (req, _res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(fail(401, 'Not signed in'));
  try { req.user = verifyToken(cfg, h.slice(7)); next(); } catch { next(fail(401, 'Session expired')); }
};

export const requireRole = (role: Role): RequestHandler => (req, _res, next) =>
  req.user && atLeast(req.user.role, role) ? next() : next(fail(403, `Requires role ${role}`));
