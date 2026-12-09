import { one, rows, tx, type Tx } from '../db/pg.js';
import { fail } from '../errors.js';
import type { Actor, Ctx } from './context.js';
import { move, newEffects, publish, type Effects } from './inventory.js';

/** Reserve the next id from the table's sequence: concurrency-safe, so numbers never collide. */
const nextNumber = async (c: Tx, prefix: string, table: 'purchase_orders' | 'sales_orders') => {
  const r = await one<{ id: number }>(c, `SELECT nextval(pg_get_serial_sequence('${table}','id'))::int id`);
  return { id: r!.id, number: `${prefix}-${new Date().getFullYear()}-${String(r!.id).padStart(5, '0')}` };
};

async function lockOrder<T extends { status: string }>(c: Tx, table: string, id: number, allowed: string[], action: string) {
  const o = await one<T & { id: number; number: string; warehouse_id: number }>(c, `SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
  if (!o) fail(404, 'Order not found');
  if (!allowed.includes(o!.status)) fail(409, `Cannot ${action} an order that is ${o!.status.replace(/_/g, ' ')}`);
  return o!;
}

async function finish(ctx: Ctx, actor: Actor, kind: 'purchase' | 'sales', id: number, action: string, fx?: Effects) {
  const o = await one<{ number: string; status: string; warehouse_id: number }>(ctx.pool, `SELECT number, status, warehouse_id FROM ${kind === 'purchase' ? 'purchase_orders' : 'sales_orders'} WHERE id=$1`, [id]);
  if (fx) await publish(ctx, actor, fx);
  ctx.bus.publish({ type: 'order', warehouseIds: [o!.warehouse_id], data: { kind, id, number: o!.number, status: o!.status } });
  await ctx.events.audit({ userId: actor.id, username: actor.username, action: `${kind}_order.${action}`, entity: `${kind}_order`, entityId: id, details: { number: o!.number, status: o!.status } });
  return getOrder(ctx, kind, id);
}

export async function getOrder(ctx: Ctx, kind: 'purchase' | 'sales', id: number) {
  if (kind === 'purchase') {
    const o = await one(ctx.pool, `SELECT o.*, s.name supplier, w.code warehouse FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id JOIN warehouses w ON w.id=o.warehouse_id WHERE o.id=$1`, [id]);
    if (!o) fail(404, 'Order not found');
    const lines = await rows(ctx.pool, `SELECT l.*, p.sku, p.name FROM purchase_order_lines l JOIN products p ON p.id=l.product_id WHERE po_id=$1 ORDER BY l.id`, [id]);
    return { ...o, lines, total: lines.reduce((a, l) => a + Number(l.quantity) * Number(l.unit_cost), 0) };
  }
  const o = await one(ctx.pool, `SELECT o.*, w.code warehouse FROM sales_orders o JOIN warehouses w ON w.id=o.warehouse_id WHERE o.id=$1`, [id]);
  if (!o) fail(404, 'Order not found');
  const lines = await rows(ctx.pool, `SELECT l.*, p.sku, p.name, coalesce(json_agg(json_build_object('id',a.id,'location_id',a.location_id,'location',loc.code,'zone',loc.zone,'lot',a.lot,'quantity',a.quantity,'picked',a.picked) ORDER BY loc.code) FILTER (WHERE a.id IS NOT NULL),'[]') allocations
    FROM sales_order_lines l JOIN products p ON p.id=l.product_id LEFT JOIN allocations a ON a.so_line_id=l.id LEFT JOIN locations loc ON loc.id=a.location_id
    WHERE so_id=$1 GROUP BY l.id, p.sku, p.name ORDER BY l.id`, [id]);
  return { ...o, lines };
}

// ------------------------------------------------------------------ purchase orders
export interface PoInput { supplierId: number; warehouseId: number; expectedAt?: string | null; lines: Array<{ productId: number; quantity: number; unitCost?: number }> }

export async function createPurchaseOrder(ctx: Ctx, actor: Actor, input: PoInput) {
  if (!input.lines.length) fail(400, 'An order needs at least one line');
  const id = await tx(ctx.pool, async (c) => {
    const { id: newId, number } = await nextNumber(c, 'PO', 'purchase_orders');
    const o = await one<{ id: number }>(c, 'INSERT INTO purchase_orders(id, number, supplier_id, warehouse_id, expected_at, created_by) VALUES ($6,$1,$2,$3,$4,$5) RETURNING id',
      [number, input.supplierId, input.warehouseId, input.expectedAt ?? null, actor.id, newId]);
    for (const l of input.lines) {
      const cost = l.unitCost ?? (await one<{ unit_cost: number }>(c, 'SELECT unit_cost FROM products WHERE id=$1', [l.productId]))?.unit_cost ?? 0;
      await c.query('INSERT INTO purchase_order_lines(po_id, product_id, quantity, unit_cost) VALUES ($1,$2,$3,$4)', [o!.id, l.productId, l.quantity, cost]);
    }
    return o!.id;
  });
  return finish(ctx, actor, 'purchase', id, 'create');
}

/** One draft PO per supplier from the reorder suggestions. */
export async function createReorderDrafts(ctx: Ctx, actor: Actor, warehouseId: number, suggestions: Array<{ id: number; supplier_id: number | null; suggested_qty: number }>) {
  const bySupplier = new Map<number, PoInput['lines']>();
  for (const s of suggestions) if (s.supplier_id) bySupplier.set(s.supplier_id, [...(bySupplier.get(s.supplier_id) ?? []), { productId: s.id, quantity: s.suggested_qty }]);
  const out = [];
  for (const [supplierId, lines] of bySupplier) out.push(await createPurchaseOrder(ctx, actor, { supplierId, warehouseId, lines }));
  return out;
}

export async function submitPurchaseOrder(ctx: Ctx, actor: Actor, id: number) {
  await tx(ctx.pool, async (c) => { await lockOrder(c, 'purchase_orders', id, ['draft'], 'submit'); await c.query("UPDATE purchase_orders SET status='ordered' WHERE id=$1", [id]); });
  return finish(ctx, actor, 'purchase', id, 'submit');
}

export async function cancelPurchaseOrder(ctx: Ctx, actor: Actor, id: number) {
  await tx(ctx.pool, async (c) => { await lockOrder(c, 'purchase_orders', id, ['draft', 'ordered'], 'cancel'); await c.query("UPDATE purchase_orders SET status='cancelled' WHERE id=$1", [id]); });
  return finish(ctx, actor, 'purchase', id, 'cancel');
}

export interface ReceiptLine { productId: number; quantity: number; locationId: number; lot?: string; expiryDate?: string | null }

/** Goods receipt against an order: books stock in, tracks partial deliveries, refuses over-delivery. */
export async function receivePurchaseOrder(ctx: Ctx, actor: Actor, id: number, lines: ReceiptLine[], reference?: string) {
  if (!lines.length) fail(400, 'Nothing to receive');
  const fx = newEffects();
  await tx(ctx.pool, async (c) => {
    const o = await lockOrder<{ status: string }>(c, 'purchase_orders', id, ['ordered', 'partially_received'], 'receive');
    for (const r of lines) {
      const l = await one<{ id: number; quantity: number; received_qty: number }>(c,
        'SELECT id, quantity, received_qty FROM purchase_order_lines WHERE po_id=$1 AND product_id=$2 AND received_qty < quantity ORDER BY id LIMIT 1 FOR UPDATE', [id, r.productId]);
      if (!l) fail(409, `Product ${r.productId} is not open on ${o.number}`);
      if (l!.received_qty + r.quantity > l!.quantity) fail(409, `Over-delivery: only ${l!.quantity - l!.received_qty} open for product ${r.productId}`);
      const loc = await one<{ warehouse_id: number }>(c, 'SELECT warehouse_id FROM locations WHERE id=$1', [r.locationId]);
      if (loc?.warehouse_id !== o.warehouse_id) fail(409, 'Receiving location is not in the order\'s warehouse');
      await move(c, actor, { type: 'receipt', productId: r.productId, toLocationId: r.locationId, lot: r.lot, expiryDate: r.expiryDate ?? null, quantity: r.quantity, reference: reference ?? o.number }, fx);
      await c.query('UPDATE purchase_order_lines SET received_qty=received_qty+$2 WHERE id=$1', [l!.id, r.quantity]);
    }
    const open = await one<{ n: number }>(c, 'SELECT count(*)::int n FROM purchase_order_lines WHERE po_id=$1 AND received_qty < quantity', [id]);
    await c.query('UPDATE purchase_orders SET status=$2 WHERE id=$1', [id, open!.n ? 'partially_received' : 'received']);
  });
  return finish(ctx, actor, 'purchase', id, 'receive', fx);
}

// ------------------------------------------------------------------ sales orders
export interface SoInput { customer: string; warehouseId: number; priority?: string; shipBy?: string | null; lines: Array<{ productId: number; quantity: number }> }

export async function createSalesOrder(ctx: Ctx, actor: Actor, input: SoInput) {
  if (!input.lines.length) fail(400, 'An order needs at least one line');
  const id = await tx(ctx.pool, async (c) => {
    const { id: newId, number } = await nextNumber(c, 'SO', 'sales_orders');
    const o = await one<{ id: number }>(c, 'INSERT INTO sales_orders(id, number, customer, warehouse_id, priority, ship_by, created_by) VALUES ($7,$1,$2,$3,$4,$5,$6) RETURNING id',
      [number, input.customer, input.warehouseId, input.priority ?? 'normal', input.shipBy ?? null, actor.id, newId]);
    for (const l of input.lines) await c.query('INSERT INTO sales_order_lines(so_id, product_id, quantity) VALUES ($1,$2,$3)', [o!.id, l.productId, l.quantity]);
    return o!.id;
  });
  return finish(ctx, actor, 'sales', id, 'create');
}

/**
 * Reserve stock for every line, all or nothing. FEFO: lots that expire first are used first,
 * then the picking zone before bulk storage. Quarantine and receiving stock is never allocated.
 */
export async function allocateSalesOrder(ctx: Ctx, actor: Actor, id: number) {
  await tx(ctx.pool, async (c) => {
    const o = await lockOrder(c, 'sales_orders', id, ['open'], 'allocate');
    const lines = await rows<{ id: number; product_id: number; quantity: number; sku: string }>(c,
      'SELECT l.id, l.product_id, l.quantity, p.sku FROM sales_order_lines l JOIN products p ON p.id=l.product_id WHERE so_id=$1 ORDER BY l.id', [id]);
    const short: string[] = [];
    for (const l of lines) {
      let need = l.quantity;
      const cand = await rows<{ location_id: number; lot: string; free: number }>(c, `
        SELECT s.location_id, s.lot, s.quantity - s.reserved free FROM stock s JOIN locations loc ON loc.id=s.location_id
        WHERE s.product_id=$1 AND loc.warehouse_id=$2 AND loc.zone NOT IN ('quarantine','receiving') AND s.quantity > s.reserved
          AND (s.expiry_date IS NULL OR s.expiry_date >= current_date)
        ORDER BY s.expiry_date NULLS LAST, (loc.zone='picking') DESC, loc.code
        FOR UPDATE OF s`, [l.product_id, o.warehouse_id]);
      for (const s of cand) {
        if (need === 0) break;
        const q = Math.min(need, s.free);
        await c.query('UPDATE stock SET reserved=reserved+$4 WHERE product_id=$1 AND location_id=$2 AND lot=$3', [l.product_id, s.location_id, s.lot, q]);
        await c.query('INSERT INTO allocations(so_line_id, product_id, location_id, lot, quantity) VALUES ($1,$2,$3,$4,$5)', [l.id, l.product_id, s.location_id, s.lot, q]);
        need -= q;
      }
      if (need > 0) short.push(`${l.sku}: short ${need}`);
    }
    if (short.length) fail(409, 'Not enough available stock', short); // rolls back every reservation
    await c.query("UPDATE sales_orders SET status='allocated' WHERE id=$1", [id]);
  });
  return finish(ctx, actor, 'sales', id, 'allocate');
}

/** Confirm the pick list: takes the reserved stock out of its locations. */
export async function pickSalesOrder(ctx: Ctx, actor: Actor, id: number) {
  const fx = newEffects();
  await tx(ctx.pool, async (c) => {
    const o = await lockOrder(c, 'sales_orders', id, ['allocated'], 'pick');
    const allocs = await rows<{ id: number; product_id: number; location_id: number; lot: string; quantity: number }>(c,
      'SELECT a.* FROM allocations a JOIN sales_order_lines l ON l.id=a.so_line_id WHERE l.so_id=$1 AND NOT a.picked ORDER BY a.id', [id]);
    for (const a of allocs) {
      await move(c, actor, { type: 'pick', productId: a.product_id, fromLocationId: a.location_id, lot: a.lot, quantity: a.quantity, reference: o.number, consumesReservation: true }, fx);
      await c.query('UPDATE allocations SET picked=true WHERE id=$1', [a.id]);
    }
    await c.query("UPDATE sales_orders SET status='picked' WHERE id=$1", [id]);
  });
  return finish(ctx, actor, 'sales', id, 'pick', fx);
}

export async function shipSalesOrder(ctx: Ctx, actor: Actor, id: number, carrier: string, trackingNo?: string) {
  await tx(ctx.pool, async (c) => {
    await lockOrder(c, 'sales_orders', id, ['picked'], 'ship');
    await c.query("UPDATE sales_orders SET status='shipped', carrier=$2, tracking_no=$3, shipped_at=now() WHERE id=$1", [id, carrier, trackingNo ?? null]);
  });
  return finish(ctx, actor, 'sales', id, 'ship');
}

/** Cancel before picking; releases reservations. */
export async function cancelSalesOrder(ctx: Ctx, actor: Actor, id: number) {
  await tx(ctx.pool, async (c) => {
    await lockOrder(c, 'sales_orders', id, ['open', 'allocated'], 'cancel');
    const allocs = await rows<{ id: number; product_id: number; location_id: number; lot: string; quantity: number }>(c,
      'SELECT a.* FROM allocations a JOIN sales_order_lines l ON l.id=a.so_line_id WHERE l.so_id=$1 AND NOT a.picked', [id]);
    for (const a of allocs) await c.query('UPDATE stock SET reserved=reserved-$4 WHERE product_id=$1 AND location_id=$2 AND lot=$3', [a.product_id, a.location_id, a.lot, a.quantity]);
    await c.query('DELETE FROM allocations a USING sales_order_lines l WHERE l.id=a.so_line_id AND l.so_id=$1', [id]);
    await c.query("UPDATE sales_orders SET status='cancelled' WHERE id=$1", [id]);
  });
  return finish(ctx, actor, 'sales', id, 'cancel');
}
