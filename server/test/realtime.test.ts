import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupApp, type TestApp } from './helpers.js';

let t: TestApp;
const sockets: Socket[] = [];
beforeAll(async () => { t = await setupApp(); });
afterAll(async () => { sockets.forEach((s) => s.close()); await t.close(); });

const connect = (token: string) => new Promise<Socket>((resolve, reject) => {
  const s = io(t.base, { auth: { token }, transports: ['websocket'], reconnection: false });
  sockets.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const next = (s: Socket, ev: string, ms = 3000) => new Promise<any>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout waiting for ' + ev)), ms);
  s.once(ev, (d) => { clearTimeout(timer); resolve(d); });
});

describe('real-time updates (Socket.IO)', () => {
  it('rejects connections without a valid token', async () => {
    await expect(connect('nope')).rejects.toThrow(/unauthorized/);
  });

  it('pushes movements to the warehouse room within the same second', async () => {
    const s = await connect(await t.login('viewer'));
    const dus = await t.ids.warehouse('DUS'), koe = await t.ids.warehouse('KOE');
    s.emit('subscribe', koe);
    await new Promise((r) => setTimeout(r, 100));
    const got = next(s, 'movement');
    const t0 = Date.now();
    await t.call(await t.login('operator'), 'POST', '/movements', { type: 'pick', productId: await t.ids.product('WPR-BLD-650'), fromLocationId: await t.ids.location('KOE', 'P-03'), quantity: 2 });
    const ev = await got;
    expect(ev).toMatchObject({ type: 'pick', quantity: 2, username: 'operator', warehouseIds: [koe] });
    expect(Date.now() - t0).toBeLessThan(1000);

    // A Düsseldorf movement must not reach a Köln-only subscriber.
    let leaked = false;
    s.once('movement', () => { leaked = true; });
    await t.call(await t.login('operator'), 'POST', '/movements', { type: 'pick', productId: await t.ids.product('LMP-H11'), fromLocationId: await t.ids.location('DUS', 'A-02'), quantity: 1 });
    await new Promise((r) => setTimeout(r, 300));
    expect(leaked).toBe(false);
    void dus;
  });

  it('broadcasts NiFi inbound events and order status changes', async () => {
    const s = await connect(await t.login('manager'));
    const inbound = next(s, 'inbound');
    await t.nifi('/asn', { externalId: 'RT-1', warehouse: 'KOE', lines: [{ sku: 'LMP-H11', quantity: 5 }] });
    expect(await inbound).toMatchObject({ externalId: 'RT-1', status: 'processed' });
    const order = next(s, 'order');
    await t.call(await t.login('manager'), 'POST', '/purchase-orders/2/submit');
    expect(await order).toMatchObject({ kind: 'purchase', status: 'ordered' });
  });
});
