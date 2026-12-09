import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/auth.js';
import { rows } from '../db/pg.js';
import type { Ctx } from '../services/context.js';
import { moveNow, reorderSuggestions } from '../services/inventory.js';
import { createReorderDrafts } from '../services/orders.js';
import { optId, page } from './util.js';

const moveIn = z.object({
  type: z.enum(['receipt', 'pick', 'transfer', 'adjustment', 'return']),
  productId: z.number().int(), fromLocationId: z.number().int().nullish(), toLocationId: z.number().int().nullish(),
  lot: z.string().max(40).optional(), expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  quantity: z.number().int(), reason: z.string().max(500).nullish(), reference: z.string().max(100).nullish(),
});

export function stockRoutes(ctx: Ctx) {
  const r = Router();

  r.get('/stock', async (req, res) => {
    const q = page.extend({ warehouseId: optId, locationId: optId, productId: optId, q: z.string().optional(), expiringDays: z.coerce.number().int().optional() }).parse(req.query);
    const where = `WHERE ($1::int IS NULL OR l.warehouse_id=$1) AND ($2::int IS NULL OR s.location_id=$2) AND ($3::int IS NULL OR s.product_id=$3)
      AND ($4::text IS NULL OR p.sku ILIKE '%'||$4||'%' OR p.name ILIKE '%'||$4||'%' OR l.code ILIKE $4||'%' OR s.lot=$4)
      AND ($5::int IS NULL OR s.expiry_date <= current_date + $5::int)`;
    const args = [q.warehouseId ?? null, q.locationId ?? null, q.productId ?? null, q.q || null, q.expiringDays ?? null];
    const from = 'FROM stock s JOIN products p ON p.id=s.product_id JOIN locations l ON l.id=s.location_id JOIN warehouses w ON w.id=l.warehouse_id';
    const [{ n }] = await rows<{ n: number }>(ctx.pool, `SELECT count(*)::int n ${from} ${where}`, args);
    res.json({ total: n, rows: await rows(ctx.pool, `SELECT s.*, s.quantity - s.reserved available, p.sku, p.name, p.unit, p.cold_chain, l.code location, l.zone, w.code warehouse,
      (s.expiry_date - current_date) days_to_expiry ${from} ${where} ORDER BY w.code, l.code, p.sku LIMIT $6 OFFSET $7`, [...args, q.limit, q.offset]) });
  });

  r.post('/movements', requireRole('operator'), async (req, res) => {
    const m = moveIn.parse(req.body);
    if (m.type === 'adjustment' && req.user!.role === 'operator' && Math.abs(m.quantity) > 50) return void res.status(403).json({ error: 'Adjustments over 50 units need a manager' });
    res.status(201).json(await moveNow(ctx, req.user!, m));
  });

  r.get('/movements', async (req, res) => {
    const q = page.extend({ warehouseId: optId, productId: optId, type: z.string().optional(), from: z.string().optional(), to: z.string().optional() }).parse(req.query);
    res.json(await rows(ctx.pool, `SELECT m.*, p.sku, p.name, fl.code from_location, tl.code to_location, u.display_name user_name FROM movements m
      JOIN products p ON p.id=m.product_id LEFT JOIN locations fl ON fl.id=m.from_location_id LEFT JOIN locations tl ON tl.id=m.to_location_id LEFT JOIN users u ON u.id=m.user_id
      WHERE ($1::int IS NULL OR fl.warehouse_id=$1 OR tl.warehouse_id=$1) AND ($2::int IS NULL OR m.product_id=$2) AND ($3::text IS NULL OR m.type=$3)
        AND ($4::date IS NULL OR m.created_at >= $4::date) AND ($5::date IS NULL OR m.created_at < $5::date + 1)
      ORDER BY m.id DESC LIMIT $6 OFFSET $7`, [q.warehouseId ?? null, q.productId ?? null, q.type || null, q.from || null, q.to || null, q.limit, q.offset]));
  });

  r.get('/reorder', async (_req, res) => res.json(await reorderSuggestions(ctx)));
  r.post('/reorder/drafts', requireRole('manager'), async (req, res) => {
    const { warehouseId, productIds } = z.object({ warehouseId: z.number().int(), productIds: z.array(z.number().int()).optional() }).parse(req.body);
    const all = await reorderSuggestions(ctx) as Array<{ id: number; supplier_id: number | null; suggested_qty: number }>;
    res.status(201).json(await createReorderDrafts(ctx, req.user!, warehouseId, productIds ? all.filter((s) => productIds.includes(s.id)) : all));
  });
  return r;
}
