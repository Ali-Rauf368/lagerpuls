import { z } from 'zod';
import { one, tx, type Tx } from '../db/pg.js';
import { fail, HttpError } from '../errors.js';
import { SYSTEM_NIFI, type Ctx } from './context.js';
import { move, newEffects, publish } from './inventory.js';
import { receivePurchaseOrder, type ReceiptLine } from './orders.js';

// Payloads as Apache NiFi posts them (see nifi/README.md). Products may be referenced by SKU or barcode.
const productRef = z.object({ sku: z.string().optional(), barcode: z.string().optional() }).refine((p) => p.sku || p.barcode, 'sku or barcode required');

export const asnSchema = z.object({
  externalId: z.string().min(1),
  source: z.string().optional(),
  warehouse: z.string().min(1),           // warehouse code
  poNumber: z.string().optional(),         // match against an open PO, else free receipt
  receivingLocation: z.string().optional(),// default: first 'receiving' location
  lines: z.array(productRef.and(z.object({ quantity: z.coerce.number().int().positive(), lot: z.string().optional(), expiryDate: z.string().optional() }))).min(1),
});

export const countSchema = z.object({
  externalId: z.string().min(1),
  source: z.string().optional(),
  warehouse: z.string().min(1),
  counts: z.array(productRef.and(z.object({ location: z.string(), lot: z.string().optional(), counted: z.coerce.number().int().min(0) }))).min(1),
});

export const telemetrySchema = z.object({
  externalId: z.string().min(1),
  source: z.string().optional(),
  readings: z.array(z.object({
    sensorId: z.string(), location: z.string().optional(), warehouse: z.string().optional(),
    metric: z.enum(['temperature', 'humidity', 'door']), value: z.coerce.number(), at: z.coerce.date().optional(),
  })).min(1).max(5000),
});

type Kind = 'asn' | 'stock_count' | 'telemetry';

/** Idempotency: NiFi retries on timeouts; a repeated externalId returns the first result instead of booking twice. */
async function once(ctx: Ctx, kind: Kind, externalId: string, source: string | undefined, lineCount: number, fn: () => Promise<unknown>) {
  const prev = await one<{ status: string; error: string | null }>(ctx.pool, 'SELECT status, error FROM inbound_messages WHERE external_id=$1', [externalId]);
  if (prev) return { duplicate: true, status: prev.status, error: prev.error };
  try {
    const result = await fn();
    await ctx.pool.query("INSERT INTO inbound_messages(external_id, kind, source, status, line_count) VALUES ($1,$2,$3,'processed',$4) ON CONFLICT DO NOTHING", [externalId, kind, source ?? null, lineCount]);
    ctx.bus.publish({ type: 'inbound', warehouseIds: [], data: { externalId, kind, status: 'processed', lineCount } });
    return { duplicate: false, status: 'processed', result };
  } catch (e) {
    // Business rejections are recorded so the same broken file isn't retried forever; NiFi routes them to its failure queue.
    if (e instanceof HttpError && e.status < 500) {
      await ctx.pool.query("INSERT INTO inbound_messages(external_id, kind, source, status, error, line_count) VALUES ($1,$2,$3,'rejected',$4,$5) ON CONFLICT DO NOTHING", [externalId, kind, source ?? null, e.message, lineCount]);
      ctx.bus.publish({ type: 'inbound', warehouseIds: [], data: { externalId, kind, status: 'rejected', error: e.message } });
    }
    throw e;
  }
}

const findProduct = async (c: Tx | Ctx['pool'], ref: { sku?: string; barcode?: string }) => {
  const p = await one<{ id: number }>(c, 'SELECT id FROM products WHERE ($1::text IS NOT NULL AND sku=$1) OR ($2::text IS NOT NULL AND barcode=$2) LIMIT 1', [ref.sku ?? null, ref.barcode ?? null]);
  return p?.id ?? fail(422, `Unknown product ${ref.sku ?? ref.barcode}`);
};
const findWarehouse = async (c: Tx | Ctx['pool'], code: string) => (await one<{ id: number }>(c, 'SELECT id FROM warehouses WHERE code=$1', [code]))?.id ?? fail(422, `Unknown warehouse ${code}`);
const findLocation = async (c: Tx | Ctx['pool'], warehouseId: number, code: string) =>
  (await one<{ id: number }>(c, 'SELECT id FROM locations WHERE warehouse_id=$1 AND code=$2', [warehouseId, code]))?.id ?? fail(422, `Unknown location ${code}`);

export async function ingestAsn(ctx: Ctx, body: unknown) {
  const a = asnSchema.parse(body);
  return once(ctx, 'asn', a.externalId, a.source, a.lines.length, async () => {
    const wh = await findWarehouse(ctx.pool, a.warehouse);
    const loc = a.receivingLocation ? await findLocation(ctx.pool, wh, a.receivingLocation)
      : (await one<{ id: number }>(ctx.pool, "SELECT id FROM locations WHERE warehouse_id=$1 AND zone='receiving' ORDER BY code LIMIT 1", [wh]))?.id ?? fail(422, 'Warehouse has no receiving location');
    const lines: Array<ReceiptLine & { locationId: number }> = [];
    for (const l of a.lines) lines.push({ productId: await findProduct(ctx.pool, l), quantity: l.quantity, locationId: loc, lot: l.lot, expiryDate: l.expiryDate ?? null });
    if (a.poNumber) {
      const po = await one<{ id: number }>(ctx.pool, 'SELECT id FROM purchase_orders WHERE number=$1', [a.poNumber]);
      if (!po) fail(422, `Unknown purchase order ${a.poNumber}`);
      return receivePurchaseOrder(ctx, SYSTEM_NIFI, po!.id, lines, `ASN ${a.externalId}`);
    }
    const fx = newEffects();
    await tx(ctx.pool, async (c) => { for (const l of lines) await move(c, SYSTEM_NIFI, { type: 'receipt', ...l, toLocationId: l.locationId, reference: `ASN ${a.externalId}` }, fx); });
    await publish(ctx, SYSTEM_NIFI, fx);
    return { movements: fx.movements.length };
  });
}

/** Cycle count from handheld scanners: books the difference to what the system expected as an adjustment. */
export async function ingestStockCount(ctx: Ctx, body: unknown) {
  const s = countSchema.parse(body);
  return once(ctx, 'stock_count', s.externalId, s.source, s.counts.length, async () => {
    const fx = newEffects();
    const diffs: Array<{ location: string; sku?: string; expected: number; counted: number }> = [];
    await tx(ctx.pool, async (c) => {
      const wh = await findWarehouse(c, s.warehouse);
      for (const n of s.counts) {
        const productId = await findProduct(c, n), locationId = await findLocation(c, wh, n.location), lot = n.lot ?? '';
        const cur = await one<{ quantity: number; reserved: number }>(c, 'SELECT quantity, reserved FROM stock WHERE product_id=$1 AND location_id=$2 AND lot=$3 FOR UPDATE', [productId, locationId, lot]);
        const expected = cur?.quantity ?? 0, delta = n.counted - expected;
        if (!delta) continue;
        if (n.counted < (cur?.reserved ?? 0)) fail(409, `Count for ${n.sku ?? n.barcode} at ${n.location} is below reserved quantity – resolve the open order first`);
        diffs.push({ location: n.location, sku: n.sku ?? n.barcode, expected, counted: n.counted });
        await move(c, SYSTEM_NIFI, { type: 'adjustment', productId, fromLocationId: locationId, toLocationId: locationId, lot, quantity: delta, reason: 'cycle count', reference: `COUNT ${s.externalId}` }, fx);
      }
    });
    await publish(ctx, SYSTEM_NIFI, fx);
    return { adjusted: diffs.length, diffs };
  });
}

/** Sensor readings go to MongoDB; cold-chain breaches raise live alerts. */
export async function ingestTelemetry(ctx: Ctx, body: unknown) {
  const t = telemetrySchema.parse(body);
  return once(ctx, 'telemetry', t.externalId, t.source, t.readings.length, async () => {
    const readings = [];
    let breaches = 0;
    for (const r of t.readings) {
      let locationId: number | null = null, warehouseId: number | null = null;
      if (r.location && r.warehouse) {
        warehouseId = await findWarehouse(ctx.pool, r.warehouse);
        locationId = await findLocation(ctx.pool, warehouseId, r.location);
      }
      const reading = { sensorId: r.sensorId, locationId, metric: r.metric, value: r.value, at: r.at ?? new Date() };
      readings.push(reading);
      ctx.bus.publish({ type: 'telemetry', warehouseIds: warehouseId ? [warehouseId] : [], data: { ...reading } });
      if (r.metric === 'temperature' && locationId) {
        // Strictest limits of the cold-chain goods currently stored at that location.
        const lim = await one<{ lo: number | null; hi: number | null; skus: string | null }>(ctx.pool, `SELECT max(p.min_temp_c) lo, min(p.max_temp_c) hi, string_agg(DISTINCT p.sku, ', ') skus
          FROM stock s JOIN products p ON p.id=s.product_id WHERE s.location_id=$1 AND p.cold_chain`, [locationId]);
        if (lim?.skus && ((lim.lo != null && r.value < lim.lo) || (lim.hi != null && r.value > lim.hi))) {
          breaches++;
          ctx.bus.publish({ type: 'alert', warehouseIds: [warehouseId!], data: { level: 'critical', code: 'cold_chain', sensorId: r.sensorId,
            message: `Cold-chain breach at ${r.location}: ${r.value} °C (allowed ${lim.lo ?? '–'}…${lim.hi ?? '–'} °C) for ${lim.skus}` } });
          await ctx.events.audit({ userId: null, username: 'nifi', action: 'alert.cold_chain', entity: 'location', entityId: locationId, details: { sensorId: r.sensorId, value: r.value, limits: [lim.lo, lim.hi], skus: lim.skus } });
        }
      }
    }
    await ctx.events.addReadings(readings);
    return { stored: readings.length, breaches };
  });
}
