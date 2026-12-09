import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await setupApp(); });
afterAll(() => t.close());

describe('GDPR / DSGVO', () => {
  it('lets every user download their own data (Art. 15 & 20)', async () => {
    const op = await t.login('operator');
    await t.call(op, 'POST', '/movements', { type: 'pick', productId: await t.ids.product('SPK-PLG-IR'), fromLocationId: await t.ids.location('KOE', 'P-03'), quantity: 1 });
    const r = await t.call(op, 'GET', '/privacy/my-data');
    expect(r.body.profile).toMatchObject({ username: 'operator', email: 'operator@lagerpuls.local' });
    expect(r.body.profile.password_hash).toBeUndefined();
    expect(r.body.movements.length).toBeGreaterThan(0);
    expect(r.body.auditEvents.some((e: { action: string }) => e.action === 'auth.login')).toBe(true);
  });

  it('erases a person but keeps the stock ledger intact (Art. 17)', async () => {
    const admin = await t.login('admin');
    const op = (await t.pool.query("SELECT id FROM users WHERE username='operator'")).rows[0].id;
    const ledgerBefore = (await t.pool.query('SELECT count(*)::int n FROM movements WHERE user_id=$1', [op])).rows[0].n;
    const r = await t.call(admin, 'POST', `/users/${op}/erase`);
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ username: `erased-${op}`, email: null, active: false });
    expect(r.body.auditEventsPseudonymised).toBeGreaterThan(0);
    expect((await t.pool.query('SELECT count(*)::int n FROM movements WHERE user_id=$1', [op])).rows[0].n).toBe(ledgerBefore);
    expect((await t.events.listAudit({ userId: op })).every((e) => e.username === 'erased-user')).toBe(true);
    expect((await t.call(null, 'POST', '/auth/login', { username: 'operator', password: 'lagerpuls-demo' })).status).toBe(401);
    expect((await t.call(admin, 'POST', `/users/${op}/erase`)).status).toBe(404);
  });

  it('pseudonymises audit entries past the retention period', async () => {
    await t.events.audit({ userId: 2, username: 'manager', action: 'old.thing', at: new Date(Date.now() - 400 * 86400000) });
    const r = await t.call(await t.login('admin'), 'POST', '/privacy/retention');
    expect(r.body.pseudonymised).toBe(1);
    expect((await t.events.listAudit({ action: 'old.thing' }))[0].username).toBe('erased-user');
  });

  it('protects admins from locking themselves out', async () => {
    const admin = await t.login('admin');
    expect((await t.call(admin, 'PATCH', '/users/1', { role: 'viewer' })).status).toBe(409);
    expect((await t.call(admin, 'POST', '/users/1/erase')).status).toBe(409);
  });
});
