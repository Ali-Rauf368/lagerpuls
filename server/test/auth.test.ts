import ldap from 'ldapjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { escapeFilter, parseGroupRoles, roleFromGroups } from '../src/auth/ldap.js';
import { setupApp, type TestApp } from './helpers.js';

/** Minimal in-process directory that behaves like OpenLDAP (groupOfNames). */
function startDirectory(): Promise<{ url: string; close(): void }> {
  const base = 'dc=lagerpuls,dc=local';
  const entries: Record<string, Record<string, string | string[]>> = {
    [`cn=svc,ou=system,${base}`]: { cn: 'svc', userPassword: 'svc-secret' },
    [`uid=jdoe,ou=people,${base}`]: { uid: 'jdoe', cn: 'Jana Doe', displayName: 'Jana Doe', mail: 'jana@example.com', userPassword: 'Directory#1', objectClass: 'inetOrgPerson' },
    [`uid=nogroup,ou=people,${base}`]: { uid: 'nogroup', cn: 'No Group', userPassword: 'Directory#2', objectClass: 'inetOrgPerson' },
    [`cn=wh-managers,ou=groups,${base}`]: { cn: 'wh-managers', objectClass: 'groupOfNames', member: [`uid=jdoe,ou=people,${base}`] },
  };
  const server: any = ldap.createServer();
  server.bind(base, (req: any, res: any, next: any) => {
    const dn = req.dn.toString().replace(/\s/g, '');
    if (entries[dn]?.userPassword === req.credentials) { res.end(); return next(); }
    return next(new ldap.InvalidCredentialsError());
  });
  server.search(base, (req: any, res: any, next: any) => {
    for (const [dn, attrs] of Object.entries(entries)) {
      const obj = { dn, attributes: Object.fromEntries(Object.entries(attrs).filter(([k]) => k !== 'userPassword')) };
      if (req.filter.matches(obj.attributes)) res.send(obj);
    }
    res.end(); next();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `ldap://127.0.0.1:${(server.address() as any).port}`, close: () => server.close() })));
}

let t: TestApp;
let dir: { url: string; close(): void };
beforeAll(async () => {
  dir = await startDirectory();
  t = await setupApp({ LDAP_URL: dir.url, LDAP_BIND_DN: 'cn=svc,ou=system,dc=lagerpuls,dc=local', LDAP_BIND_PASSWORD: 'svc-secret',
    LDAP_GROUP_ROLES: 'cn=wh-admins,ou=groups,dc=lagerpuls,dc=local=admin;cn=wh-managers,ou=groups,dc=lagerpuls,dc=local=manager' });
});
afterAll(async () => { await t.close(); dir.close(); });

describe('LDAP / Active Directory', () => {
  it('signs in a directory user, maps the group to a role and mirrors the account', async () => {
    const r = await t.call(null, 'POST', '/auth/login', { username: 'JDoe', password: 'Directory#1' });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ username: 'jdoe', displayName: 'Jana Doe', role: 'manager' });
    const me = await t.call(r.body.token, 'GET', '/auth/me');
    expect(me.body).toMatchObject({ source: 'ldap', email: 'jana@example.com' });
  });

  it('rejects a wrong directory password and users without a warehouse group', async () => {
    expect((await t.call(null, 'POST', '/auth/login', { username: 'jdoe', password: 'nope' })).status).toBe(401);
    const r = await t.call(null, 'POST', '/auth/login', { username: 'nogroup', password: 'Directory#2' });
    expect(r.status).toBe(403);
  });

  it('cannot be tricked with LDAP filter injection', async () => {
    expect((await t.call(null, 'POST', '/auth/login', { username: '*)(uid=*', password: 'Directory#1' })).status).toBe(401);
    expect(escapeFilter('*)(uid=*')).toBe('\\2a\\29\\28uid=\\2a');
  });

  it('still allows local accounts (e.g. a break-glass admin)', async () => {
    expect((await t.call(null, 'POST', '/auth/login', { username: 'admin', password: 'lagerpuls-demo' })).status).toBe(200);
  });

  it('maps groups to the highest configured role', () => {
    const m = parseGroupRoles('cn=a,dc=x=admin; cn=m,dc=x=manager');
    expect(roleFromGroups(['CN=M,DC=X'], m)).toBe('manager');
    expect(roleFromGroups(['cn=m,dc=x', 'cn=a,dc=x'], m)).toBe('admin');
    expect(roleFromGroups(['cn=other'], m)).toBeNull();
  });
});

describe('sessions and access control', () => {
  it('requires a valid token', async () => {
    expect((await t.call(null, 'GET', '/products')).status).toBe(401);
    expect((await t.call('garbage', 'GET', '/products')).status).toBe(401);
  });

  it('slows down password guessing', async () => {
    for (let i = 0; i < 5; i++) await t.call(null, 'POST', '/auth/login', { username: 'viewer', password: 'wrong' });
    expect((await t.call(null, 'POST', '/auth/login', { username: 'viewer', password: 'lagerpuls-demo' })).status).toBe(429);
  });

  it('enforces the role hierarchy', async () => {
    const op = await t.login('operator');
    expect((await t.call(op, 'POST', '/products', { sku: 'X', name: 'X' })).status).toBe(403);
    expect((await t.call(op, 'GET', '/users')).status).toBe(403);
    expect((await t.call(op, 'GET', '/audit')).status).toBe(403);
    const mgr = await t.login('manager');
    expect((await t.call(mgr, 'POST', '/products', { sku: 'new-1', name: 'New part' })).body.sku).toBe('NEW-1');
  });

  it('validates input with clear messages', async () => {
    const r = await t.call(await t.login('manager'), 'POST', '/products', { sku: 'COLD-1', name: 'Cold', coldChain: true });
    expect(r.status).toBe(400);
    expect(r.body.details[0].message).toMatch(/temperature range/);
  });
});
