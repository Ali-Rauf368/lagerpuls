import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => { t = await setupApp(); });
afterAll(() => t.close());

describe('Apache NiFi ingestion', () => {
  it('rejects calls without the API key', async () => {
    expect((await t.call(null, 'POST', '/ingest/asn', {})).status).toBe(401);
    expect((await t.call(null, 'POST', '/ingest/asn', {}, { 'X-Api-Key': 'wrong' })).status).toBe(401);
  });

  it('books an advance shipping notice once, even when NiFi retries', async () => {
    const asn = { externalId: 'ASN-RHEIN-7781', source: 'sftp://rhein', warehouse: 'KOE', lines: [{ barcode: '4006633012376', quantity: 30, lot: 'L-77' }, { sku: 'WSH-FLD-3L', quantity: 50 }] };
    const first = await t.nifi('/asn', asn);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ duplicate: false, status: 'processed', result: { movements: 2 } });
    expect((await t.nifi('/asn', asn)).body).toMatchObject({ duplicate: true, status: 'processed' });
    expect((await t.qty('AIR-FLT-T02', 'KOE', 'WE-01')).q).toBe(30);
    expect(t.live.some((e) => e.type === 'inbound')).toBe(true);
  });

  it('receives an ASN against an open purchase order', async () => {
    const r = await t.nifi('/asn', { externalId: 'ASN-BOSCH-1', warehouse: 'KOE', poNumber: 'PO-DEMO-00001', lines: [{ sku: 'BAT-12V-60', quantity: 30 }, { sku: 'BLT-AUX-01', quantity: 10 }] });
    expect(r.body.result).toMatchObject({ number: 'PO-DEMO-00001', status: 'partially_received' });
  });

  it('records rejected messages so the same broken file is not retried forever', async () => {
    const bad = { externalId: 'ASN-BAD-1', warehouse: 'KOE', lines: [{ sku: 'DOES-NOT-EXIST', quantity: 1 }] };
    const r = await t.nifi('/asn', bad);
    expect(r.status).toBe(422);
    expect((await t.nifi('/asn', bad)).body).toMatchObject({ duplicate: true, status: 'rejected', error: 'Unknown product DOES-NOT-EXIST' });
    expect((await t.nifi('/asn', { externalId: 'x', warehouse: 'KOE', lines: [] })).status).toBe(400);
  });

  it('turns cycle counts into adjustments', async () => {
    const r = await t.nifi('/stock-count', { externalId: 'CNT-1', warehouse: 'KOE', counts: [{ sku: 'SPK-PLG-IR', location: 'P-03', counted: 214 }, { sku: 'WPR-BLD-650', location: 'P-03', counted: 110 }] });
    expect(r.body.result).toEqual({ adjusted: 1, diffs: [{ location: 'P-03', sku: 'SPK-PLG-IR', expected: 220, counted: 214 }] });
    const mv = (await t.pool.query("SELECT type, quantity, reason FROM movements WHERE reference='COUNT CNT-1'")).rows;
    expect(mv).toEqual([{ type: 'adjustment', quantity: 6, reason: 'cycle count' }]);
  });

  it('stores telemetry and raises a cold-chain alert outside the product limits', async () => {
    t.live.length = 0;
    const r = await t.nifi('/telemetry', { externalId: 'TEL-1', readings: [
      { sensorId: 'KOE-K01-T1', warehouse: 'KOE', location: 'K-01', metric: 'temperature', value: 6.5 },
      { sensorId: 'KOE-K01-T1', warehouse: 'KOE', location: 'K-01', metric: 'temperature', value: 11.2 }, // 2K sealant allows 2–8 °C
    ] });
    expect(r.body.result).toEqual({ stored: 2, breaches: 1 });
    const alert = t.live.find((e) => e.type === 'alert');
    expect(alert?.data).toMatchObject({ level: 'critical', code: 'cold_chain' });
    expect(alert?.data.message).toMatch(/SEA-2K-50/);
    const latest = await t.events.latestReadings();
    expect(latest.find((x) => x.sensorId === 'KOE-K01-T1')?.value).toBe(11.2);
  });

  it('lists inbound messages for managers', async () => {
    const list = (await t.call(await t.login('manager'), 'GET', '/inbound')).body as Array<{ external_id: string; status: string }>;
    expect(list.map((m) => m.status)).toContain('rejected');
  });
});
