import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/auth.js';
import { one, rows } from '../db/pg.js';
import { fail } from '../errors.js';
import type { Ctx } from '../services/context.js';
import { optId, page, paramId } from './util.js';

const warehouseIn = z.object({ code: z.string().min(1).max(20).toUpperCase(), name: z.string().min(1), city: z.string().nullish(), country: z.string().length(2).nullish() });
const locationIn = z.object({ warehouseId: z.number().int(), code: z.string().min(1).max(30).toUpperCase(), zone: z.enum(['receiving', 'storage', 'picking', 'shipping', 'cold', 'quarantine']).default('storage'), maxUnits: z.number().int().positive().nullish() });
const supplierIn = z.object({ name: z.string().min(1), email: z.string().email().nullish(), phone: z.string().nullish(), leadTimeDays: z.number().int().min(0).default(7), rating: z.number().min(0).max(5).nullish() });
const productIn = z.object({
  sku: z.string().min(1).max(40).toUpperCase(), barcode: z.string().max(40).nullish(), name: z.string().min(1), category: z.string().nullish(), unit: z.string().default('pcs'),
  unitCost: z.number().min(0).default(0), reorderPoint: z.number().int().min(0).default(0), reorderQty: z.number().int().min(0).default(0), supplierId: z.number().int().nullish(),
  coldChain: z.boolean().default(false), minTempC: z.number().nullish(), maxTempC: z.number().nullish(), active: z.boolean().default(true),
}).refine((p) => !p.coldChain || (p.minTempC != null && p.maxTempC != null && p.minTempC < p.maxTempC), 'Cold-chain products need a valid temperature range');

export function catalogRoutes(ctx: Ctx) {
  const r = Router();
  const audit = (req: { user?: { id: number; username: string } }, action: string, entity: string, entityId: number, details?: Record<string, unknown>) =>
    ctx.events.audit({ userId: req.user!.id, username: req.user!.username, action, entity, entityId, details });

  // ---------------- warehouses & locations
  r.get('/warehouses', async (_req, res) => res.json(await rows(ctx.pool, `
    SELECT w.*, (SELECT count(*)::int FROM locations l WHERE l.warehouse_id=w.id) locations,
      coalesce((SELECT sum(s.quantity)::int FROM stock s JOIN locations l ON l.id=s.location_id WHERE l.warehouse_id=w.id),0) units,
      (SELECT sum(max_units)::int FROM locations l WHERE l.warehouse_id=w.id) capacity
    FROM warehouses w ORDER BY code`)));
  r.post('/warehouses', requireRole('admin'), async (req, res) => {
    const w = warehouseIn.parse(req.body);
    const row = await one<{ id: number }>(ctx.pool, 'INSERT INTO warehouses(code,name,city,country) VALUES ($1,$2,$3,$4) RETURNING *', [w.code, w.name, w.city ?? null, w.country ?? 'DE']);
    await audit(req, 'warehouse.create', 'warehouse', row!.id, w);
    res.status(201).json(row);
  });
  r.get('/locations', async (req, res) => {
    const q = z.object({ warehouseId: optId, zone: z.string().optional() }).parse(req.query);
    res.json(await rows(ctx.pool, `SELECT l.*, w.code warehouse, coalesce((SELECT sum(quantity)::int FROM stock s WHERE s.location_id=l.id),0) used
      FROM locations l JOIN warehouses w ON w.id=l.warehouse_id WHERE ($1::int IS NULL OR warehouse_id=$1) AND ($2::text IS NULL OR zone=$2) ORDER BY w.code, l.code`, [q.warehouseId ?? null, q.zone ?? null]));
  });
  r.post('/locations', requireRole('manager'), async (req, res) => {
    const l = locationIn.parse(req.body);
    const row = await one<{ id: number }>(ctx.pool, 'INSERT INTO locations(warehouse_id,code,zone,max_units) VALUES ($1,$2,$3,$4) RETURNING *', [l.warehouseId, l.code, l.zone, l.maxUnits ?? null]);
    await audit(req, 'location.create', 'location', row!.id, l);
    res.status(201).json(row);
  });

  // ---------------- suppliers
  r.get('/suppliers', async (_req, res) => res.json(await rows(ctx.pool, `SELECT s.*, (SELECT count(*)::int FROM products p WHERE p.supplier_id=s.id) products,
    (SELECT count(*)::int FROM purchase_orders o WHERE o.supplier_id=s.id AND o.status IN ('ordered','partially_received')) open_orders FROM suppliers s ORDER BY name`)));
  r.post('/suppliers', requireRole('manager'), async (req, res) => {
    const s = supplierIn.parse(req.body);
    const row = await one<{ id: number }>(ctx.pool, 'INSERT INTO suppliers(name,email,phone,lead_time_days,rating) VALUES ($1,$2,$3,$4,$5) RETURNING *', [s.name, s.email ?? null, s.phone ?? null, s.leadTimeDays, s.rating ?? null]);
    await audit(req, 'supplier.create', 'supplier', row!.id);
    res.status(201).json(row);
  });
  r.put('/suppliers/:id', requireRole('manager'), async (req, res) => {
    const s = supplierIn.parse(req.body);
    const row = await one(ctx.pool, 'UPDATE suppliers SET name=$2,email=$3,phone=$4,lead_time_days=$5,rating=$6 WHERE id=$1 RETURNING *', [paramId(req.params), s.name, s.email ?? null, s.phone ?? null, s.leadTimeDays, s.rating ?? null]);
    res.json(row ?? fail(404, 'Supplier not found'));
  });

  // ---------------- products
  r.get('/products', async (req, res) => {
    const q = page.extend({ q: z.string().optional(), category: z.string().optional(), lowStock: z.enum(['true', 'false']).optional(), includeArchived: z.enum(['true', 'false']).optional() }).parse(req.query);
    const where = `WHERE ($1::text IS NULL OR p.sku ILIKE '%'||$1||'%' OR p.name ILIKE '%'||$1||'%' OR p.barcode=$1) AND ($2::text IS NULL OR p.category=$2)
      AND ($3 OR p.active) AND (NOT $4 OR coalesce(st.total,0) <= p.reorder_point)`;
    const from = `FROM products p LEFT JOIN suppliers s ON s.id=p.supplier_id
      LEFT JOIN (SELECT product_id, sum(quantity)::int total, sum(reserved)::int reserved FROM stock GROUP BY product_id) st ON st.product_id=p.id`;
    const args = [q.q || null, q.category || null, q.includeArchived === 'true', q.lowStock === 'true'];
    const [{ n }] = await rows<{ n: number }>(ctx.pool, `SELECT count(*)::int n ${from} ${where}`, args);
    const list = await rows(ctx.pool, `SELECT p.*, s.name supplier, coalesce(st.total,0) on_hand, coalesce(st.reserved,0) reserved, coalesce(st.total,0)*p.unit_cost stock_value
      ${from} ${where} ORDER BY p.sku LIMIT $5 OFFSET $6`, [...args, q.limit, q.offset]);
    res.json({ rows: list, total: n });
  });
  r.get('/products/categories', async (_req, res) => res.json((await rows<{ category: string }>(ctx.pool, 'SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY 1')).map((x) => x.category)));
  /** Scanner lookup: barcode or SKU → product with stock per location. */
  r.get('/products/scan/:code', async (req, res) => {
    const p = await one<{ id: number }>(ctx.pool, 'SELECT id FROM products WHERE barcode=$1 OR sku=upper($1)', [req.params.code]);
    if (!p) fail(404, 'No product with that barcode');
    res.json(await productDetail(ctx, p!.id));
  });
  r.get('/products/:id', async (req, res) => res.json(await productDetail(ctx, paramId(req.params))));
  r.post('/products', requireRole('manager'), async (req, res) => {
    const p = productIn.parse(req.body);
    const row = await one<{ id: number }>(ctx.pool, `INSERT INTO products(sku,barcode,name,category,unit,unit_cost,reorder_point,reorder_qty,supplier_id,cold_chain,min_temp_c,max_temp_c,active)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [p.sku, p.barcode ?? null, p.name, p.category ?? null, p.unit, p.unitCost, p.reorderPoint, p.reorderQty, p.supplierId ?? null, p.coldChain, p.minTempC ?? null, p.maxTempC ?? null, p.active]);
    await audit(req, 'product.create', 'product', row!.id, { sku: p.sku });
    res.status(201).json(row);
  });
  r.put('/products/:id', requireRole('manager'), async (req, res) => {
    const p = productIn.parse(req.body);
    const id = paramId(req.params);
    const before = await one(ctx.pool, 'SELECT * FROM products WHERE id=$1', [id]);
    if (!before) fail(404, 'Product not found');
    const row = await one<Record<string, unknown>>(ctx.pool, `UPDATE products SET sku=$2,barcode=$3,name=$4,category=$5,unit=$6,unit_cost=$7,reorder_point=$8,reorder_qty=$9,supplier_id=$10,
      cold_chain=$11,min_temp_c=$12,max_temp_c=$13,active=$14 WHERE id=$1 RETURNING *`,
    [id, p.sku, p.barcode ?? null, p.name, p.category ?? null, p.unit, p.unitCost, p.reorderPoint, p.reorderQty, p.supplierId ?? null, p.coldChain, p.minTempC ?? null, p.maxTempC ?? null, p.active]);
    const changed = Object.fromEntries(Object.entries(row!).filter(([k, v]) => k !== 'created_at' && JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])).map(([k, v]) => [k, { from: (before as Record<string, unknown>)[k], to: v }]));
    await audit(req, 'product.update', 'product', id, changed);
    res.json(row);
  });
  return r;
}

async function productDetail(ctx: Ctx, id: number) {
  const p = await one(ctx.pool, 'SELECT p.*, s.name supplier FROM products p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE p.id=$1', [id]);
  if (!p) fail(404, 'Product not found');
  const stock = await rows(ctx.pool, `SELECT s.*, l.code location, l.zone, w.code warehouse, w.id warehouse_id FROM stock s JOIN locations l ON l.id=s.location_id JOIN warehouses w ON w.id=l.warehouse_id
    WHERE product_id=$1 ORDER BY w.code, s.expiry_date NULLS LAST, l.code`, [id]);
  const movements = await rows(ctx.pool, `SELECT m.*, fl.code from_location, tl.code to_location, u.display_name user_name FROM movements m
    LEFT JOIN locations fl ON fl.id=m.from_location_id LEFT JOIN locations tl ON tl.id=m.to_location_id LEFT JOIN users u ON u.id=m.user_id
    WHERE product_id=$1 ORDER BY m.id DESC LIMIT 50`, [id]);
  return { ...p, stock, movements, on_hand: stock.reduce((a, s) => a + Number(s.quantity), 0) };
}
