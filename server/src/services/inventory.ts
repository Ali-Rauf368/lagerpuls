import { one, rows, tx, type Tx } from '../db/pg.js';
import { fail } from '../errors.js';
import type { Actor, Ctx } from './context.js';

export type MovementType = 'receipt' | 'pick' | 'transfer' | 'adjustment' | 'return';

export interface MoveInput {
  type: MovementType;
  productId: number;
  fromLocationId?: number | null;
  toLocationId?: number | null;
  lot?: string;
  expiryDate?: string | null;
  quantity: number;
  reason?: string | null;
  reference?: string | null;
  /** pick of stock that was reserved for an order: reduces `reserved` too */
  consumesReservation?: boolean;
}

export interface Movement { id: number; type: MovementType; product_id: number; from_location_id: number | null; to_location_id: number | null; lot: string; quantity: number; reference: string | null; created_at: string }

const NEEDS: Record<MovementType, { from: boolean; to: boolean }> = {
  receipt: { from: false, to: true }, return: { from: false, to: true }, pick: { from: true, to: false }, transfer: { from: true, to: true }, adjustment: { from: false, to: false },
};

/** Effects to publish once the transaction commits. */
export interface Effects { movements: Movement[]; productIds: Set<number>; warehouseIds: Set<number> }
export const newEffects = (): Effects => ({ movements: [], productIds: new Set(), warehouseIds: new Set() });

async function warehouseOf(c: Tx, locationId: number) {
  const l = await one<{ warehouse_id: number; zone: string }>(c, 'SELECT warehouse_id, zone FROM locations WHERE id=$1', [locationId]);
  return l ?? fail(404, `Location ${locationId} not found`);
}

async function take(c: Tx, productId: number, locationId: number, lot: string, qty: number, fromReserved: boolean) {
  const s = await one<{ quantity: number; reserved: number; expiry_date: string | null }>(c,
    'SELECT quantity, reserved, expiry_date FROM stock WHERE product_id=$1 AND location_id=$2 AND lot=$3 FOR UPDATE', [productId, locationId, lot]);
  const available = s ? s.quantity - (fromReserved ? 0 : s.reserved) : 0;
  if (!s || available < qty) fail(409, `Insufficient stock: ${Math.max(available, 0)} available${lot ? ` in lot ${lot}` : ''}, ${qty} requested`);
  await c.query(`UPDATE stock SET quantity=quantity-$4, reserved=reserved-$5, updated_at=now() WHERE product_id=$1 AND location_id=$2 AND lot=$3`,
    [productId, locationId, lot, qty, fromReserved ? qty : 0]);
  await c.query('DELETE FROM stock WHERE product_id=$1 AND location_id=$2 AND lot=$3 AND quantity=0', [productId, locationId, lot]);
  return s!.expiry_date;
}

async function put(c: Tx, productId: number, locationId: number, lot: string, qty: number, expiry: string | null | undefined) {
  const loc = await one<{ max_units: number | null; used: number }>(c,
    'SELECT l.max_units, coalesce((SELECT sum(quantity) FROM stock s WHERE s.location_id=l.id),0)::int used FROM locations l WHERE l.id=$1 FOR UPDATE', [locationId]);
  if (!loc) fail(404, `Location ${locationId} not found`);
  if (loc!.max_units != null && loc!.used + qty > loc!.max_units) fail(409, `Location is full: ${loc!.max_units - loc!.used} units of space left`);
  await c.query(`INSERT INTO stock(product_id, location_id, lot, expiry_date, quantity) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (product_id, location_id, lot) DO UPDATE SET quantity=stock.quantity+EXCLUDED.quantity, expiry_date=coalesce(EXCLUDED.expiry_date, stock.expiry_date), updated_at=now()`,
  [productId, locationId, lot, expiry ?? null, qty]);
}

/**
 * The single place where stock changes. Runs inside the caller's transaction; row locks (FOR UPDATE)
 * serialize concurrent movements on the same stock, and the CHECK (quantity >= 0) constraint backs it up.
 */
export async function move(c: Tx, actor: Actor, m: MoveInput, fx: Effects): Promise<Movement> {
  if (!Number.isInteger(m.quantity) || m.quantity === 0) fail(400, 'Quantity must be a non-zero whole number');
  const lot = (m.lot ?? '').trim();
  const product = await one<{ id: number; active: boolean }>(c, 'SELECT id, active FROM products WHERE id=$1', [m.productId]);
  if (!product) fail(404, 'Product not found');
  if (!product!.active && m.type === 'receipt') fail(409, 'Product is archived');

  let { fromLocationId: from = null, toLocationId: to = null } = m;
  let qty = m.quantity;
  if (m.type === 'adjustment') {
    // A positive adjustment adds stock (found), a negative one removes it (damaged, lost, count difference).
    if (qty > 0) { to = to ?? from; from = null; } else { from = from ?? to; to = null; qty = -qty; }
    if (!(m.reason ?? '').trim()) fail(400, 'Adjustments need a reason');
  } else if (qty < 0) fail(400, 'Quantity must be positive');
  const need = m.type === 'adjustment' ? { from: !!from, to: !!to } : NEEDS[m.type];
  if (need.from && !from) fail(400, `${m.type} needs a source location`);
  if (need.to && !to) fail(400, `${m.type} needs a destination location`);
  if (from && to && from === to) fail(400, 'Source and destination are the same');

  let expiry = m.expiryDate;
  if (from) {
    fx.warehouseIds.add((await warehouseOf(c, from)).warehouse_id);
    const sourceExpiry = await take(c, m.productId, from, lot, qty, !!m.consumesReservation);
    if (expiry === undefined) expiry = sourceExpiry; // a transfer keeps the lot's expiry date
  }
  if (to) {
    const w = await warehouseOf(c, to);
    fx.warehouseIds.add(w.warehouse_id);
    await put(c, m.productId, to, lot, qty, expiry);
  }

  const mv = await one<Movement>(c, `INSERT INTO movements(type, product_id, from_location_id, to_location_id, lot, quantity, reason, reference, user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [m.type, m.productId, from, to, lot, qty, m.reason ?? null, m.reference ?? null, actor.id]);
  fx.movements.push(mv!);
  fx.productIds.add(m.productId);
  return mv!;
}

/** Publish live updates, write the audit trail and raise low-stock alerts. Call after COMMIT. */
export async function publish(ctx: Ctx, actor: Actor, fx: Effects) {
  const wh = [...fx.warehouseIds];
  const skus = new Map((await rows<{ id: number; sku: string }>(ctx.pool, 'SELECT id, sku FROM products WHERE id = ANY($1)', [[...fx.productIds]])).map((p) => [p.id, p.sku]));
  for (const mv of fx.movements) {
    ctx.bus.publish({ type: 'movement', warehouseIds: wh, data: { ...mv, sku: skus.get(mv.product_id), username: actor.username } });
    await ctx.events.audit({ userId: actor.id, username: actor.username, action: 'movement.' + mv.type, entity: 'product', entityId: mv.product_id,
      details: { movementId: mv.id, quantity: mv.quantity, from: mv.from_location_id, to: mv.to_location_id, lot: mv.lot, reference: mv.reference } });
  }
  for (const productId of fx.productIds) {
    const p = await one<{ sku: string; name: string; reorder_point: number; total: number }>(ctx.pool,
      'SELECT p.sku, p.name, p.reorder_point, coalesce((SELECT sum(quantity) FROM stock WHERE product_id=p.id),0)::int total FROM products p WHERE p.id=$1', [productId]);
    if (!p) continue;
    ctx.bus.publish({ type: 'stock', warehouseIds: wh, data: { productId, total: p.total } });
    if (p.total <= p.reorder_point)
      ctx.bus.publish({ type: 'alert', warehouseIds: wh, data: { level: p.total === 0 ? 'critical' : 'warning', code: 'low_stock', productId,
        message: p.total === 0 ? `${p.sku} ${p.name} is out of stock` : `${p.sku} ${p.name} is low: ${p.total} left (reorder point ${p.reorder_point})` } });
  }
}

/** Convenience: one movement in its own transaction, then publish. */
export async function moveNow(ctx: Ctx, actor: Actor, m: MoveInput) {
  const fx = newEffects();
  const mv = await tx(ctx.pool, (c) => move(c, actor, m, fx));
  await publish(ctx, actor, fx);
  return mv;
}

/** Products at or below their reorder point, with a suggested order quantity covering the shortfall. */
export async function reorderSuggestions(ctx: Ctx) {
  return rows(ctx.pool, `
    SELECT p.id, p.sku, p.name, p.reorder_point, p.reorder_qty, p.supplier_id, s.name supplier, s.lead_time_days,
      coalesce(st.total,0)::int on_hand,
      coalesce(inc.qty,0)::int on_order,
      greatest(p.reorder_qty, p.reorder_point - coalesce(st.total,0) - coalesce(inc.qty,0) + p.reorder_qty)::int suggested_qty
    FROM products p
    LEFT JOIN suppliers s ON s.id=p.supplier_id
    LEFT JOIN (SELECT product_id, sum(quantity) total FROM stock GROUP BY product_id) st ON st.product_id=p.id
    LEFT JOIN (SELECT l.product_id, sum(l.quantity-l.received_qty) qty FROM purchase_order_lines l JOIN purchase_orders o ON o.id=l.po_id
               WHERE o.status IN ('draft','ordered','partially_received') GROUP BY l.product_id) inc ON inc.product_id=p.id
    WHERE p.active AND coalesce(st.total,0) + coalesce(inc.qty,0) <= p.reorder_point
    ORDER BY coalesce(st.total,0)::float / greatest(p.reorder_point,1), p.sku`);
}
