import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import type { EventStore } from '../events/store.js';
import { one, tx, type Db } from './pg.js';

export const DEMO_USERS = [
  ['admin', 'Anna Admin', 'admin'],
  ['manager', 'Max Manager', 'manager'],
  ['operator', 'Olga Operator', 'operator'],
  ['viewer', 'Victor Viewer', 'viewer'],
] as const;
export const DEMO_PASSWORD = 'lagerpuls-demo';

/** Automotive spare-parts distribution: two warehouses in the Rhineland. Safe to call on every start: only seeds an empty DB. */
export async function seed(pool: Db, events?: EventStore) {
  if ((await one<{ n: number }>(pool, 'SELECT count(*)::int n FROM warehouses'))!.n > 0) return false;
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  await tx(pool, async (c) => {
    const ins = async (sql: string, p: unknown[]) => (await c.query(sql + ' RETURNING id', p)).rows[0].id as number;
    const users: Record<string, number> = {};
    for (const [u, n, r] of DEMO_USERS) users[u] = await ins("INSERT INTO users(username, display_name, email, role, source, password_hash) VALUES ($1,$2,$3,$4,'local',$5)", [u, n, `${u}@lagerpuls.local`, r, hash]);

    const wh = { KOE: await ins("INSERT INTO warehouses(code,name,city) VALUES ('KOE','Zentrallager Köln','Köln')", []),
      DUS: await ins("INSERT INTO warehouses(code,name,city) VALUES ('DUS','Filiallager Düsseldorf','Düsseldorf')", []) };
    const loc: Record<string, number> = {};
    const L = async (w: 'KOE' | 'DUS', code: string, zone: string, max: number | null) => { loc[`${w}:${code}`] = await ins('INSERT INTO locations(warehouse_id,code,zone,max_units) VALUES ($1,$2,$3,$4)', [wh[w], code, zone, max]); };
    for (const w of ['KOE', 'DUS'] as const) {
      await L(w, 'WE-01', 'receiving', null); await L(w, 'WA-01', 'shipping', null); await L(w, 'Q-01', 'quarantine', 200);
      for (const a of ['A', 'B', 'C']) for (let r = 1; r <= (w === 'KOE' ? 4 : 2); r++) await L(w, `${a}-${String(r).padStart(2, '0')}`, 'storage', 600);
      for (let r = 1; r <= 3; r++) await L(w, `P-0${r}`, 'picking', 250);
      await L(w, 'K-01', 'cold', 300);
    }

    const sup: Record<string, number> = {};
    for (const [name, email, lead, rating] of [['Rhein Autoteile GmbH', 'order@rhein-autoteile.example', 3, 4.6], ['Bosch Mobility Parts', 'b2b@bosch-parts.example', 5, 4.8],
      ['Continental Reifen Vertrieb', 'vertrieb@conti-reifen.example', 7, 4.3], ['ChemTec Klebstoffe', 'service@chemtec.example', 10, 3.9]] as const)
      sup[name.split(' ')[0]] = await ins('INSERT INTO suppliers(name,email,lead_time_days,rating) VALUES ($1,$2,$3,$4)', [name, email, lead, rating]);

    const P: Record<string, number> = {};
    const products: Array<[string, string, string, string, number, number, number, string, boolean?, number?, number?]> = [
      ['BRK-PAD-F01', '4006633012345', 'Bremsbeläge vorne (Satz) Corolla', 'Bremsen', 38.5, 40, 100, 'Bosch'],
      ['BRK-DSC-F01', '4006633012352', 'Bremsscheibe vorne Corolla', 'Bremsen', 54.9, 20, 50, 'Bosch'],
      ['OIL-FLT-T01', '4006633012369', 'Ölfilter Toyota 1.8 Hybrid', 'Filter', 7.9, 150, 400, 'Rhein'],
      ['AIR-FLT-T02', '4006633012376', 'Luftfilter RAV4', 'Filter', 14.2, 60, 150, 'Rhein'],
      ['CAB-FLT-T03', '4006633012383', 'Innenraumfilter Aktivkohle', 'Filter', 18.4, 60, 150, 'Rhein'],
      ['OIL-0W20-5L', '4006633012390', 'Motoröl 0W-20 Hybrid 5 L', 'Flüssigkeiten', 42.0, 80, 200, 'Rhein'],
      ['WSH-FLD-3L', '4006633012406', 'Scheibenreiniger Winter 3 L', 'Flüssigkeiten', 6.5, 100, 300, 'Rhein'],
      ['WPR-BLD-650', '4006633012413', 'Wischerblatt 650 mm', 'Karosserie', 16.9, 40, 120, 'Bosch'],
      ['BAT-12V-60', '4006633012420', 'Starterbatterie 12 V 60 Ah', 'Elektrik', 119.0, 15, 30, 'Bosch'],
      ['SPK-PLG-IR', '4006633012437', 'Zündkerze Iridium', 'Motor', 12.3, 120, 300, 'Bosch'],
      ['LMP-H11', '4006633012444', 'Glühlampe H11 Halogen', 'Elektrik', 8.9, 50, 150, 'Bosch'],
      ['TYR-205-55-16', '4006633012451', 'Winterreifen 205/55 R16 91H', 'Reifen', 89.0, 32, 64, 'Continental'],
      ['TYR-225-65-17', '4006633012468', 'Ganzjahresreifen 225/65 R17 102V', 'Reifen', 132.0, 24, 48, 'Continental'],
      ['ADH-WSC-310', '4006633012475', 'Scheibenklebstoff 310 ml', 'Chemie', 24.0, 30, 60, 'ChemTec', true, 5, 25],
      ['SEA-2K-50', '4006633012482', '2K-Dichtmasse 50 ml', 'Chemie', 19.5, 20, 40, 'ChemTec', true, 2, 8],
      ['HYB-COOL-1L', '4006633012499', 'Kühlmittel Hybrid-Inverter 1 L', 'Flüssigkeiten', 21.0, 40, 100, 'Rhein'],
      ['BLT-AUX-01', '4006633012505', 'Keilrippenriemen Nebenaggregate', 'Motor', 33.0, 15, 40, 'Bosch'],
      ['SHK-ABS-R', '4006633012512', 'Stoßdämpfer hinten C-HR', 'Fahrwerk', 96.0, 10, 20, 'Rhein'],
    ];
    for (const [sku, barcode, name, cat, cost, rp, rq, s, cold, lo, hi] of products)
      P[sku] = await ins(`INSERT INTO products(sku,barcode,name,category,unit_cost,reorder_point,reorder_qty,supplier_id,cold_chain,min_temp_c,max_temp_c) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [sku, barcode, name, cat, cost, rp, rq, sup[s], !!cold, lo ?? null, hi ?? null]);

    // Opening stock + 14 days of history so the dashboard charts have something to show.
    const day = (d: number, h = 9) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(h, 0, 0, 0); return t.toISOString(); };
    const iso = (d: number) => day(d).slice(0, 10);
    const stock = async (sku: string, l: string, qty: number, lot = '', expiry: string | null = null) => {
      await c.query('INSERT INTO stock(product_id,location_id,lot,expiry_date,quantity) VALUES ($1,$2,$3,$4,$5)', [P[sku], loc[l], lot, expiry, qty]);
      await c.query("INSERT INTO movements(type,product_id,to_location_id,lot,quantity,reference,user_id,created_at) VALUES ('receipt',$1,$2,$3,$4,'Opening stock',$5,$6)", [P[sku], loc[l], lot, qty, users.operator, day(-14, 7)]);
    };
    await stock('BRK-PAD-F01', 'KOE:A-01', 140); await stock('BRK-PAD-F01', 'KOE:P-01', 30); await stock('BRK-PAD-F01', 'DUS:A-01', 45);
    await stock('BRK-DSC-F01', 'KOE:A-02', 36);
    await stock('OIL-FLT-T01', 'KOE:B-01', 380); await stock('OIL-FLT-T01', 'KOE:P-02', 90); await stock('OIL-FLT-T01', 'DUS:B-01', 120);
    await stock('AIR-FLT-T02', 'KOE:B-02', 48); await stock('CAB-FLT-T03', 'KOE:B-02', 140);
    await stock('OIL-0W20-5L', 'KOE:C-01', 210, 'L2611', iso(400)); await stock('OIL-0W20-5L', 'DUS:C-01', 60, 'L2611', iso(400));
    await stock('WSH-FLD-3L', 'KOE:C-02', 85); await stock('WPR-BLD-650', 'KOE:P-03', 110);
    await stock('BAT-12V-60', 'KOE:A-03', 9); await stock('SPK-PLG-IR', 'KOE:P-03', 220); await stock('LMP-H11', 'DUS:A-02', 70);
    await stock('TYR-205-55-16', 'KOE:C-03', 96); await stock('TYR-225-65-17', 'KOE:C-04', 18);
    await stock('ADH-WSC-310', 'KOE:K-01', 40, 'CH-0921', iso(12)); await stock('ADH-WSC-310', 'KOE:K-01', 35, 'CH-1104', iso(160));
    await stock('SEA-2K-50', 'KOE:K-01', 22, 'CH-0877', iso(25));
    await stock('HYB-COOL-1L', 'KOE:C-02', 64); await stock('BLT-AUX-01', 'KOE:A-04', 12); await stock('SHK-ABS-R', 'DUS:A-01', 4);

    // Daily picks/receipts for the throughput chart (history only: stock above already reflects the net result).
    const skus = Object.keys(P);
    for (let d = -13; d <= 0; d++) for (let i = 0; i < 6; i++) {
      const sku = skus[(d * 7 + i * 5 + 100) % skus.length];
      const type = i < 4 ? 'pick' : 'receipt';
      await c.query(`INSERT INTO movements(type,product_id,${type === 'pick' ? 'from_location_id' : 'to_location_id'},quantity,reference,user_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [type, P[sku], loc['KOE:P-01'], 3 + ((i * 7 + d * 3 + 40) % 18), type === 'pick' ? `SO-H${String(14 + d).padStart(2, '0')}-${i}` : 'Delivery', users.operator, day(d, 8 + i)]);
    }

    // Orders in every state.
    const po = await ins("INSERT INTO purchase_orders(number,supplier_id,warehouse_id,status,expected_at,created_by) VALUES ('PO-DEMO-00001',$1,$2,'ordered',$3,$4)", [sup.Bosch, wh.KOE, iso(2), users.manager]);
    await c.query('INSERT INTO purchase_order_lines(po_id,product_id,quantity,unit_cost) VALUES ($1,$2,30,110),($1,$3,40,31)', [po, P['BAT-12V-60'], P['BLT-AUX-01']]);
    const po2 = await ins("INSERT INTO purchase_orders(number,supplier_id,warehouse_id,status,created_by) VALUES ('PO-DEMO-00002',$1,$2,'draft',$3)", [sup.Continental, wh.KOE, users.manager]);
    await c.query('INSERT INTO purchase_order_lines(po_id,product_id,quantity,unit_cost) VALUES ($1,$2,48,128)', [po2, P['TYR-225-65-17']]);
    for (const [n, cust, prio, ship, lines] of [
      ['SO-DEMO-00001', 'Autohaus Rheinufer (Werkstatt)', 'express', iso(0), [['BRK-PAD-F01', 4], ['BRK-DSC-F01', 2]]],
      ['SO-DEMO-00002', 'Kfz-Meisterbetrieb Ehrenfeld', 'normal', iso(2), [['OIL-FLT-T01', 25], ['OIL-0W20-5L', 10], ['CAB-FLT-T03', 12]]],
      ['SO-DEMO-00003', 'Flottenservice Porz', 'high', iso(-1), [['TYR-205-55-16', 16], ['WPR-BLD-650', 8]]],
    ] as const) {
      const so = await ins('INSERT INTO sales_orders(number,customer,warehouse_id,priority,ship_by,created_by) VALUES ($1,$2,$3,$4,$5,$6)', [n, cust, wh.KOE, prio, ship, users.operator]);
      for (const [sku, q] of lines) await c.query('INSERT INTO sales_order_lines(so_id,product_id,quantity) VALUES ($1,$2,$3)', [so, P[sku], q]);
    }
    // keep sequences ahead of the hand-numbered demo orders
    await c.query("SELECT setval(pg_get_serial_sequence('purchase_orders','id'), 100), setval(pg_get_serial_sequence('sales_orders','id'), 100)");
  });

  if (events) await seedTelemetry(pool, events);
  return true;
}

/** 24 h of cold-store readings. Also used by the dev server, whose in-memory store starts empty on every restart. */
export async function seedTelemetry(pool: Db, events: EventStore) {
  {
    const now = Date.now();
    const koeCold = (await one<{ id: number }>(pool, "SELECT l.id FROM locations l JOIN warehouses w ON w.id=l.warehouse_id WHERE w.code='KOE' AND l.code='K-01'"))!.id;
    const readings = [];
    for (let i = 48; i >= 0; i--) {
      const at = new Date(now - i * 30 * 60000);
      readings.push({ sensorId: 'KOE-K01-T1', locationId: koeCold, metric: 'temperature' as const, value: Math.round((6 + Math.sin(i / 5) * 1.2) * 10) / 10, at });
      readings.push({ sensorId: 'KOE-K01-H1', locationId: koeCold, metric: 'humidity' as const, value: Math.round((48 + Math.cos(i / 7) * 4) * 10) / 10, at });
    }
    await events.addReadings(readings);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { loadConfig } = await import('../config.js');
  const { createPool } = await import('./pg.js');
  const { migrate } = await import('./migrate.js');
  const cfg = loadConfig();
  const pool = createPool(cfg.DATABASE_URL);
  await migrate(pool);
  let events: EventStore | undefined;
  if (cfg.MONGO_URL) { const { MongoEventStore } = await import('../events/store.js'); events = await MongoEventStore.connect(cfg.MONGO_URL, cfg.MONGO_DB, cfg.TELEMETRY_RETENTION_DAYS); }
  console.log((await seed(pool, events)) ? `Seeded demo data. Users: ${DEMO_USERS.map((u) => u[0]).join(', ')} / ${DEMO_PASSWORD}` : 'Database not empty, skipped');
  await pool.end(); await events?.close();
}
