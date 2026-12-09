import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/auth.js';
import { rows } from '../db/pg.js';
import type { Ctx } from '../services/context.js';
import * as O from '../services/orders.js';
import { optId, page, paramId } from './util.js';

const line = z.object({ productId: z.number().int(), quantity: z.number().int().positive(), unitCost: z.number().min(0).optional() });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function orderRoutes(ctx: Ctx) {
  const r = Router();
  const list = (table: string, extra: string) => async (req: import('express').Request, res: import('express').Response) => {
    const q = page.extend({ status: z.string().optional(), warehouseId: optId, q: z.string().optional() }).parse(req.query);
    res.json(await rows(ctx.pool, `SELECT o.*, w.code warehouse ${extra} FROM ${table} o JOIN warehouses w ON w.id=o.warehouse_id
      WHERE ($1::text IS NULL OR o.status=$1) AND ($2::int IS NULL OR o.warehouse_id=$2) AND ($3::text IS NULL OR o.number ILIKE '%'||$3||'%')
      ORDER BY o.id DESC LIMIT $4 OFFSET $5`, [q.status || null, q.warehouseId ?? null, q.q || null, q.limit, q.offset]));
  };

  // purchase orders
  r.get('/purchase-orders', list('purchase_orders', `, (SELECT name FROM suppliers s WHERE s.id=o.supplier_id) supplier,
    (SELECT coalesce(sum(quantity*unit_cost),0) FROM purchase_order_lines l WHERE l.po_id=o.id) total,
    (SELECT coalesce(sum(received_qty),0)::int FROM purchase_order_lines l WHERE l.po_id=o.id) received, (SELECT coalesce(sum(quantity),0)::int FROM purchase_order_lines l WHERE l.po_id=o.id) ordered`));
  r.get('/purchase-orders/:id', async (req, res) => res.json(await O.getOrder(ctx, 'purchase', paramId(req.params))));
  r.post('/purchase-orders', requireRole('manager'), async (req, res) => {
    const b = z.object({ supplierId: z.number().int(), warehouseId: z.number().int(), expectedAt: date.nullish(), lines: z.array(line).min(1) }).parse(req.body);
    res.status(201).json(await O.createPurchaseOrder(ctx, req.user!, b));
  });
  r.post('/purchase-orders/:id/submit', requireRole('manager'), async (req, res) => res.json(await O.submitPurchaseOrder(ctx, req.user!, paramId(req.params))));
  r.post('/purchase-orders/:id/cancel', requireRole('manager'), async (req, res) => res.json(await O.cancelPurchaseOrder(ctx, req.user!, paramId(req.params))));
  r.post('/purchase-orders/:id/receive', requireRole('operator'), async (req, res) => {
    const b = z.object({ lines: z.array(z.object({ productId: z.number().int(), quantity: z.number().int().positive(), locationId: z.number().int(), lot: z.string().optional(), expiryDate: date.nullish() })).min(1) }).parse(req.body);
    res.json(await O.receivePurchaseOrder(ctx, req.user!, paramId(req.params), b.lines));
  });

  // sales orders
  r.get('/sales-orders', list('sales_orders', `, (SELECT coalesce(sum(quantity),0)::int FROM sales_order_lines l WHERE l.so_id=o.id) units,
    (SELECT count(*)::int FROM sales_order_lines l WHERE l.so_id=o.id) line_count`));
  r.get('/sales-orders/:id', async (req, res) => res.json(await O.getOrder(ctx, 'sales', paramId(req.params))));
  r.post('/sales-orders', requireRole('operator'), async (req, res) => {
    const b = z.object({ customer: z.string().min(1).max(200), warehouseId: z.number().int(), priority: z.enum(['low', 'normal', 'high', 'express']).default('normal'), shipBy: date.nullish(),
      lines: z.array(line.omit({ unitCost: true })).min(1) }).parse(req.body);
    res.status(201).json(await O.createSalesOrder(ctx, req.user!, b));
  });
  r.post('/sales-orders/:id/allocate', requireRole('operator'), async (req, res) => res.json(await O.allocateSalesOrder(ctx, req.user!, paramId(req.params))));
  r.post('/sales-orders/:id/pick', requireRole('operator'), async (req, res) => res.json(await O.pickSalesOrder(ctx, req.user!, paramId(req.params))));
  r.post('/sales-orders/:id/ship', requireRole('operator'), async (req, res) => {
    const b = z.object({ carrier: z.string().min(1), trackingNo: z.string().optional() }).parse(req.body);
    res.json(await O.shipSalesOrder(ctx, req.user!, paramId(req.params), b.carrier, b.trackingNo));
  });
  r.post('/sales-orders/:id/cancel', requireRole('operator'), async (req, res) => res.json(await O.cancelSalesOrder(ctx, req.user!, paramId(req.params))));
  return r;
}
