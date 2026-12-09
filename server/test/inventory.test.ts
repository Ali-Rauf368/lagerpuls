import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
let op: string;
beforeAll(async () => { t = await setupApp(); op = await t.login('operator'); });
afterAll(() => t.close());

describe('stock movements', () => {
  it('transfers stock between locations and keeps the lot expiry date', async () => {
    const productId = await t.ids.product('ADH-WSC-310');
    const from = await t.ids.location('KOE', 'K-01'), to = await t.ids.location('KOE', 'Q-01');
    const r = await t.call(op, 'POST', '/movements', { type: 'transfer', productId, fromLocationId: from, toLocationId: to, lot: 'CH-0921', quantity: 10 });
    expect(r.status).toBe(201);
    expect((await t.qty('ADH-WSC-310', 'KOE', 'Q-01')).q).toBe(10);
    const row = (await t.pool.query('SELECT expiry_date FROM stock WHERE product_id=$1 AND location_id=$2', [productId, to])).rows[0];
    expect(row.expiry_date).not.toBeNull();
  });

  it('refuses to take more than is available', async () => {
    const r = await t.call(op, 'POST', '/movements', { type: 'pick', productId: await t.ids.product('BAT-12V-60'), fromLocationId: await t.ids.location('KOE', 'A-03'), quantity: 999 });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Insufficient stock: 9 available/);
  });

  it('respects location capacity', async () => {
    const r = await t.call(op, 'POST', '/movements', { type: 'receipt', productId: await t.ids.product('SEA-2K-50'), toLocationId: await t.ids.location('KOE', 'P-01'), quantity: 500 });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Location is full/);
  });

  it('requires a reason for adjustments and a manager above 50 units', async () => {
    const base = { type: 'adjustment', productId: await t.ids.product('LMP-H11'), fromLocationId: await t.ids.location('DUS', 'A-02') };
    expect((await t.call(op, 'POST', '/movements', { ...base, quantity: -2 })).status).toBe(400);
    expect((await t.call(op, 'POST', '/movements', { ...base, quantity: -2, reason: 'damaged' })).status).toBe(201);
    expect((await t.qty('LMP-H11')).q).toBe(68);
    expect((await t.call(op, 'POST', '/movements', { ...base, quantity: -60, reason: 'lost' })).status).toBe(403);
    expect((await t.call(await t.login('manager'), 'POST', '/movements', { ...base, quantity: -60, reason: 'water damage' })).status).toBe(201);
  });

  it('never oversells under concurrent picks (row locking)', async () => {
    const productId = await t.ids.product('BLT-AUX-01'); // 12 on hand
    const fromLocationId = await t.ids.location('KOE', 'A-04');
    const results = await Promise.all(Array.from({ length: 8 }, () => t.call(op, 'POST', '/movements', { type: 'pick', productId, fromLocationId, quantity: 3 })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect((await t.qty('BLT-AUX-01')).q).toBe(0);
  });

  it('publishes live events and a low-stock alert', async () => {
    t.live.length = 0;
    await t.call(op, 'POST', '/movements', { type: 'pick', productId: await t.ids.product('BRK-DSC-F01'), fromLocationId: await t.ids.location('KOE', 'A-02'), quantity: 20 });
    expect(t.live.some((e) => e.type === 'movement')).toBe(true);
    expect(t.live.find((e) => e.type === 'alert')?.data).toMatchObject({ code: 'low_stock' });
    const audit = await t.events.listAudit({ action: 'movement.pick' });
    expect(audit[0]).toMatchObject({ username: 'operator', entity: 'product' });
  });

  it('viewers can read but not move stock', async () => {
    const v = await t.login('viewer');
    expect((await t.call(v, 'GET', '/stock?q=OIL')).status).toBe(200);
    expect((await t.call(v, 'POST', '/movements', { type: 'receipt', productId: 1, toLocationId: 1, quantity: 1 })).status).toBe(403);
  });

  it('finds products by barcode scan', async () => {
    const r = await t.call(op, 'GET', '/products/scan/4006633012369');
    expect(r.body).toMatchObject({ sku: 'OIL-FLT-T01', on_hand: 590 });
  });
});
