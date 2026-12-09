import { MongoClient, type Collection } from 'mongodb';

/** Who did what. Stored in MongoDB: schemaless details, append-only, high volume. */
export interface AuditEvent {
  at: Date;
  userId: number | null;
  username: string | null;
  action: string;          // e.g. movement.pick, auth.login, gdpr.erase
  entity?: string;         // e.g. product
  entityId?: string | number;
  details?: Record<string, unknown>;
  ip?: string | null;
}

/** Sensor reading (cold-store temperature, humidity, dock door …), usually delivered by NiFi. */
export interface Reading {
  sensorId: string;
  locationId?: number | null;
  metric: 'temperature' | 'humidity' | 'door';
  value: number;
  at: Date;
}

export interface AuditQuery { userId?: number; action?: string; entity?: string; entityId?: string; limit?: number }

export interface EventStore {
  audit(e: Omit<AuditEvent, 'at'> & { at?: Date }): Promise<void>;
  listAudit(q?: AuditQuery): Promise<AuditEvent[]>;
  addReadings(r: Reading[]): Promise<void>;
  latestReadings(): Promise<Reading[]>;
  history(sensorId: string, since: Date): Promise<Reading[]>;
  /** GDPR Art. 15: everything stored about a user. */
  exportUser(userId: number): Promise<AuditEvent[]>;
  /** GDPR Art. 17: replace identifying data on a user's events, keep the business facts. */
  pseudonymizeUser(userId: number): Promise<number>;
  /** Pseudonymise events older than `days`; returns how many changed. */
  applyRetention(days: number): Promise<number>;
  close(): Promise<void>;
}

const ANON = { username: 'erased-user', ip: null };
const cutoff = (days: number) => new Date(Date.now() - days * 86400000);
const strip = <T extends object>(d: T & { _id?: unknown }): T => { const { _id, ...rest } = d; void _id; return rest as T; };

export class MongoEventStore implements EventStore {
  private constructor(private client: MongoClient, private events: Collection<AuditEvent>, private readings: Collection<Reading>) {}

  static async connect(url: string, dbName: string, telemetryRetentionDays: number) {
    const client = await MongoClient.connect(url);
    const db = client.db(dbName);
    const events = db.collection<AuditEvent>('audit_events');
    const readings = db.collection<Reading>('telemetry');
    await events.createIndexes([{ key: { at: -1 } }, { key: { userId: 1, at: -1 } }, { key: { entity: 1, entityId: 1 } }]);
    // TTL index: MongoDB itself deletes telemetry after the retention period (GDPR storage limitation).
    await readings.createIndexes([{ key: { sensorId: 1, at: -1 } }, { key: { at: 1 }, expireAfterSeconds: telemetryRetentionDays * 86400 }]);
    return new MongoEventStore(client, events, readings);
  }

  async audit(e: Omit<AuditEvent, 'at'> & { at?: Date }) { await this.events.insertOne({ ...e, at: e.at ?? new Date() }); }

  async listAudit(q: AuditQuery = {}) {
    const f: Record<string, unknown> = {};
    if (q.userId != null) f.userId = q.userId;
    if (q.action) f.action = { $regex: '^' + q.action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') };
    if (q.entity) f.entity = q.entity;
    if (q.entityId != null) f.entityId = { $in: [q.entityId, Number(q.entityId)] };
    return (await this.events.find(f).sort({ at: -1 }).limit(Math.min(q.limit ?? 100, 1000)).toArray()).map(strip);
  }

  async addReadings(r: Reading[]) { if (r.length) await this.readings.insertMany(r.map((x) => ({ ...x }))); }

  async latestReadings() {
    const docs = await this.readings.aggregate<Reading>([
      { $sort: { at: -1 } }, { $group: { _id: { s: '$sensorId', m: '$metric' }, doc: { $first: '$$ROOT' } } }, { $replaceRoot: { newRoot: '$doc' } }, { $sort: { sensorId: 1 } },
    ]).toArray();
    return docs.map(strip);
  }

  async history(sensorId: string, since: Date) { return (await this.readings.find({ sensorId, at: { $gte: since } }).sort({ at: 1 }).limit(5000).toArray()).map(strip); }

  async exportUser(userId: number) { return (await this.events.find({ userId }).sort({ at: -1 }).toArray()).map(strip); }

  async pseudonymizeUser(userId: number) { return (await this.events.updateMany({ userId }, { $set: ANON })).modifiedCount; }

  async applyRetention(days: number) {
    return (await this.events.updateMany({ at: { $lt: cutoff(days) }, username: { $ne: ANON.username } }, { $set: ANON })).modifiedCount;
  }

  async close() { await this.client.close(); }
}

/** Same behaviour without a database: for local development and unit tests. */
export class MemoryEventStore implements EventStore {
  events: AuditEvent[] = [];
  readings: Reading[] = [];

  async audit(e: Omit<AuditEvent, 'at'> & { at?: Date }) { this.events.push({ ...e, at: e.at ?? new Date() }); }

  async listAudit(q: AuditQuery = {}) {
    return this.events
      .filter((e) => (q.userId == null || e.userId === q.userId) && (!q.action || e.action.startsWith(q.action)) && (!q.entity || e.entity === q.entity)
        && (q.entityId == null || String(e.entityId) === String(q.entityId)))
      .sort((a, b) => +b.at - +a.at).slice(0, Math.min(q.limit ?? 100, 1000)).map((e) => ({ ...e }));
  }

  async addReadings(r: Reading[]) { this.readings.push(...r); }

  async latestReadings() {
    const m = new Map<string, Reading>();
    for (const r of this.readings) { const k = r.sensorId + '|' + r.metric; const cur = m.get(k); if (!cur || r.at > cur.at) m.set(k, r); }
    return [...m.values()].sort((a, b) => a.sensorId.localeCompare(b.sensorId));
  }

  async history(sensorId: string, since: Date) { return this.readings.filter((r) => r.sensorId === sensorId && r.at >= since).sort((a, b) => +a.at - +b.at); }

  async exportUser(userId: number) { return this.listAudit({ userId, limit: 1000 }); }

  async pseudonymizeUser(userId: number) {
    let n = 0;
    for (const e of this.events) if (e.userId === userId && e.username !== ANON.username) { Object.assign(e, ANON); n++; }
    return n;
  }

  async applyRetention(days: number) {
    let n = 0; const c = cutoff(days);
    for (const e of this.events) if (e.at < c && e.username !== ANON.username) { Object.assign(e, ANON); n++; }
    return n;
  }

  async close() {}
}
