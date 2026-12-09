import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await setupApp(); });
afterAll(() => t.close());

describe('dashboard & reports', () => {
  it('returns KPIs, 14-day throughput, utilization, expiring lots and sensors', async () => {
    const r = await t.call(await t.login('viewer'), 'GET', '/dashboard');
    expect(r.status).toBe(200);
    const d = r.body;
    expect(d.kpis).toMatchObject({ skus: 18, open_sales: 3, open_purchases: 1 });
    expect(d.kpis.units).toBeGreaterThan(1000);
    expect(d.kpis.stock_value).toBeGreaterThan(10000);
    expect(d.throughput).toHaveLength(14);
    expect(d.throughput.at(-1).day).toBe(new Date().toLocaleDateString('sv-SE'));
    expect(d.expiring.map((e: { lot: string }) => e.lot)).toEqual(['CH-0921', 'CH-0877']);
    expect(d.utilization.some((u: { zone: string; capacity: number }) => u.zone === 'cold' && u.capacity === 300)).toBe(true);
    expect(d.sensors.map((s: { sensorId: string }) => s.sensorId).sort()).toEqual(['KOE-K01-H1', 'KOE-K01-T1']);
    expect(d.recent.length).toBe(15);
  });

  it('filters by warehouse', async () => {
    const dus = await t.ids.warehouse('DUS');
    const all = (await t.call(await t.login('viewer'), 'GET', '/dashboard')).body.kpis.units;
    const only = (await t.call(await t.login('viewer'), 'GET', `/dashboard?warehouseId=${dus}`)).body.kpis.units;
    expect(only).toBe(45 + 120 + 60 + 70 + 4);
    expect(only).toBeLessThan(all);
  });

  it('serves every list endpoint to a viewer', async () => {
    const v = await t.login('viewer');
    for (const p of ['/products', '/products/categories', '/stock', '/movements', '/warehouses', '/locations', '/suppliers', '/purchase-orders', '/sales-orders', '/reorder', '/purchase-orders/1', '/sales-orders/101', '/telemetry/KOE-K01-T1'])
      expect([p, (await t.call(v, 'GET', p)).status]).toEqual([p, p === '/sales-orders/101' ? 404 : 200]);
  });
});
