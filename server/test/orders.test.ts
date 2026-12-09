import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
let mgr: string, op: string;
beforeAll(async () => { t = await setupApp(); mgr = await t.login('manager'); op = await t.login('operator'); });
afterAll(() => t.close());

describe('purchase orders', () => {
  it('goes draft → ordered → partially received → received and books stock', async () => {
    const wh = await t.ids.warehouse('KOE');
    const sku = 'BAT-12V-60', productId = await t.ids.product(sku);
    const before = (await t.qty(sku)).q;
    const po = (await t.call(mgr, 'POST', '/purchase-orders', { supplierId: 2, warehouseId: wh, lines: [{ productId, quantity: 20 }] })).body;
    expect(po.status).toBe('draft');
    expect((await t.call(op, 'POST', `/purchase-orders/${po.id}/receive`, { lines: [{ productId, quantity: 1, locationId: 1 }] })).status).toBe(409); // not ordered yet
    expect((await t.call(mgr, 'POST', `/purchase-orders/${po.id}/submit`)).body.status).toBe('ordered');
    const recv = await t.ids.location('KOE', 'WE-01');
    expect((await t.call(op, 'POST', `/purchase-orders/${po.id}/receive`, { lines: [{ productId, quantity: 12, locationId: recv }] })).body.status).toBe('partially_received');
    const over = await t.call(op, 'POST', `/purchase-orders/${po.id}/receive`, { lines: [{ productId, quantity: 9, locationId: recv }] });
    expect(over.status).toBe(409);
    expect(over.body.error).toMatch(/Over-delivery: only 8 open/);
    expect((await t.call(op, 'POST', `/purchase-orders/${po.id}/receive`, { lines: [{ productId, quantity: 8, locationId: recv }] })).body.status).toBe('received');
    expect((await t.qty(sku)).q).toBe(before + 20);
  });

  it('suggests reorders and drafts one PO per supplier', async () => {
    const s = (await t.call(mgr, 'GET', '/reorder')).body as Array<{ sku: string; suggested_qty: number }>;
    expect(s.map((x) => x.sku)).toContain('AIR-FLT-T02');
    expect(s.map((x) => x.sku)).not.toContain('TYR-225-65-17'); // already covered by a draft PO
    const drafts = (await t.call(mgr, 'POST', '/reorder/drafts', { warehouseId: await t.ids.warehouse('KOE') })).body;
    expect(drafts.length).toBeGreaterThan(0);
    expect(new Set(drafts.map((d: { supplier_id: number }) => d.supplier_id)).size).toBe(drafts.length);
    // Ordered quantities now count as "on order", so the same products are not suggested twice.
    const again = (await t.call(mgr, 'GET', '/reorder')).body as Array<{ sku: string }>;
    expect(again.length).toBeLessThan(s.length);
  });
});

describe('sales orders', () => {
  it('allocates first-expiry-first-out, picks and ships', async () => {
    const productId = await t.ids.product('ADH-WSC-310'); // lots CH-0921 (expires in 12 days, 40) and CH-1104 (160 days, 35)
    const so = (await t.call(op, 'POST', '/sales-orders', { customer: 'Glas-Service Köln', warehouseId: await t.ids.warehouse('KOE'), lines: [{ productId, quantity: 45 }] })).body;
    const alloc = (await t.call(op, 'POST', `/sales-orders/${so.id}/allocate`)).body;
    expect(alloc.status).toBe('allocated');
    const lots = alloc.lines[0].allocations.map((a: { lot: string; quantity: number }) => [a.lot, a.quantity]).sort();
    expect(lots).toEqual([['CH-0921', 40], ['CH-1104', 5]]);
    expect((await t.qty('ADH-WSC-310')).r).toBe(45);
    expect((await t.call(op, 'POST', `/sales-orders/${so.id}/pick`)).body.status).toBe('picked');
    expect(await t.qty('ADH-WSC-310')).toEqual({ q: 30, r: 0 });
    const shipped = (await t.call(op, 'POST', `/sales-orders/${so.id}/ship`, { carrier: 'DHL', trackingNo: 'JD0123' })).body;
    expect(shipped).toMatchObject({ status: 'shipped', carrier: 'DHL' });
  });

  it('is all-or-nothing when stock is short, and reserved stock cannot be picked by others', async () => {
    const wh = await t.ids.warehouse('KOE');
    const tyres = await t.ids.product('TYR-225-65-17'), pads = await t.ids.product('BRK-PAD-F01');
    const short = (await t.call(op, 'POST', '/sales-orders', { customer: 'X', warehouseId: wh, lines: [{ productId: pads, quantity: 5 }, { productId: tyres, quantity: 500 }] })).body;
    const r = await t.call(op, 'POST', `/sales-orders/${short.id}/allocate`);
    expect(r.status).toBe(409);
    expect(r.body.details).toEqual(['TYR-225-65-17: short 482']);
    expect((await t.qty('BRK-PAD-F01')).r).toBe(0); // nothing left reserved

    const so = (await t.call(op, 'POST', '/sales-orders', { customer: 'Y', warehouseId: wh, lines: [{ productId: tyres, quantity: 18 }] })).body;
    await t.call(op, 'POST', `/sales-orders/${so.id}/allocate`);
    const steal = await t.call(op, 'POST', '/movements', { type: 'pick', productId: tyres, fromLocationId: await t.ids.location('KOE', 'C-04'), quantity: 1 });
    expect(steal.status).toBe(409);
    expect((await t.call(op, 'POST', `/sales-orders/${so.id}/cancel`)).body.status).toBe('cancelled');
    expect(await t.qty('TYR-225-65-17')).toEqual({ q: 18, r: 0 });
  });

  it('never allocates from quarantine', async () => {
    const productId = await t.ids.product('SHK-ABS-R');
    const dus = await t.ids.warehouse('DUS');
    await t.call(await t.login('manager'), 'POST', '/movements', { type: 'transfer', productId, fromLocationId: await t.ids.location('DUS', 'A-01'), toLocationId: await t.ids.location('DUS', 'Q-01'), quantity: 4 });
    const so = (await t.call(op, 'POST', '/sales-orders', { customer: 'Z', warehouseId: dus, lines: [{ productId, quantity: 1 }] })).body;
    expect((await t.call(op, 'POST', `/sales-orders/${so.id}/allocate`)).status).toBe(409);
  });
});
