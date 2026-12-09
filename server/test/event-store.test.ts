import { describe, expect, it } from 'vitest';
import { MemoryEventStore, MongoEventStore, type EventStore } from '../src/events/store.js';

/** The same contract for both implementations. Mongo runs when TEST_MONGO_URL is set (CI service container). */
const impls: Array<[string, () => Promise<EventStore>]> = [['memory', async () => new MemoryEventStore()]];
if (process.env.TEST_MONGO_URL) impls.push(['mongodb', () => MongoEventStore.connect(process.env.TEST_MONGO_URL!, 'contract_' + Date.now(), 90)]);

describe.each(impls)('EventStore contract: %s', (_name, make) => {
  it('stores, filters, exports and pseudonymises audit events', async () => {
    const s = await make();
    await s.audit({ userId: 1, username: 'anna', action: 'movement.pick', entity: 'product', entityId: 5 });
    await s.audit({ userId: 2, username: 'max', action: 'movement.receipt', entity: 'product', entityId: 6 });
    await s.audit({ userId: 1, username: 'anna', action: 'auth.login', at: new Date(Date.now() - 500 * 86400000) });
    expect((await s.listAudit({ action: 'movement' })).length).toBe(2);
    expect((await s.listAudit({ entity: 'product', entityId: '5' }))[0].username).toBe('anna');
    expect(await s.exportUser(1)).toHaveLength(2);
    expect(await s.applyRetention(365)).toBe(1);
    expect(await s.pseudonymizeUser(1)).toBe(1); // the old one is already pseudonymised
    expect((await s.exportUser(1)).every((e) => e.username === 'erased-user')).toBe(true);
    await s.close();
  });

  it('keeps the latest reading per sensor and metric', async () => {
    const s = await make();
    const at = (m: number) => new Date(Date.now() - m * 60000);
    await s.addReadings([{ sensorId: 'A', metric: 'temperature', value: 4, at: at(10) }, { sensorId: 'A', metric: 'temperature', value: 5, at: at(1) },
      { sensorId: 'A', metric: 'humidity', value: 40, at: at(5) }, { sensorId: 'B', metric: 'temperature', value: 9, at: at(2) }]);
    const latest = await s.latestReadings();
    expect(latest.map((r) => `${r.sensorId}:${r.metric}:${r.value}`).sort()).toEqual(['A:humidity:40', 'A:temperature:5', 'B:temperature:9']);
    expect((await s.history('A', at(6))).map((r) => r.value)).toEqual([40, 5]);
    await s.close();
  });
});
