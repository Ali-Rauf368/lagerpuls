import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth/auth.js';
import { one, rows } from '../db/pg.js';
import type { Ctx } from '../services/context.js';
import { optId, page } from './util.js';

export function dashboardRoutes(ctx: Ctx) {
  const r = Router();

  r.get('/dashboard', async (req, res) => {
    const { warehouseId } = z.object({ warehouseId: optId }).parse(req.query);
    const w = warehouseId ?? null;
    const inWh = `($1::int IS NULL OR l.warehouse_id=$1)`;
    const kpis = await one(ctx.pool, `SELECT
      (SELECT count(*)::int FROM products WHERE active) skus,
      (SELECT coalesce(sum(s.quantity),0)::int FROM stock s JOIN locations l ON l.id=s.location_id WHERE ${inWh}) units,
      (SELECT coalesce(sum(s.quantity*p.unit_cost),0)::float FROM stock s JOIN products p ON p.id=s.product_id JOIN locations l ON l.id=s.location_id WHERE ${inWh}) stock_value,
      (SELECT count(*)::int FROM products p WHERE active AND coalesce((SELECT sum(quantity) FROM stock WHERE product_id=p.id),0) <= reorder_point) low_stock,
      (SELECT count(*)::int FROM stock s JOIN locations l ON l.id=s.location_id WHERE ${inWh} AND s.expiry_date <= current_date + 30) expiring_lots,
      (SELECT count(*)::int FROM sales_orders WHERE status IN ('open','allocated','picked') AND ($1::int IS NULL OR warehouse_id=$1)) open_sales,
      (SELECT count(*)::int FROM sales_orders WHERE status IN ('open','allocated','picked') AND ship_by < current_date AND ($1::int IS NULL OR warehouse_id=$1)) late_sales,
      (SELECT count(*)::int FROM purchase_orders WHERE status IN ('ordered','partially_received') AND ($1::int IS NULL OR warehouse_id=$1)) open_purchases,
      (SELECT count(*)::int FROM movements WHERE created_at >= current_date) movements_today,
      (SELECT count(*)::int FROM sales_orders WHERE shipped_at >= current_date AND ($1::int IS NULL OR warehouse_id=$1)) shipped_today,
      (SELECT count(*)::int FROM inbound_messages WHERE received_at >= current_date) inbound_today,
      (SELECT count(*)::int FROM inbound_messages WHERE status='rejected' AND received_at >= current_date - 7) inbound_rejected`, [w]);
    const throughput = await rows(ctx.pool, `SELECT to_char(d,'YYYY-MM-DD') AS day,
        coalesce(sum(m.quantity) FILTER (WHERE m.type IN ('receipt','return')),0)::int inbound, coalesce(sum(m.quantity) FILTER (WHERE m.type='pick'),0)::int outbound
      FROM generate_series(current_date - 13, current_date, '1 day') d LEFT JOIN movements m ON m.created_at::date = d GROUP BY d ORDER BY d`);
    const utilization = await rows(ctx.pool, `SELECT w.id, w.code, w.name, l.zone, count(*)::int locations, sum(l.max_units)::int capacity,
        sum((SELECT coalesce(sum(quantity),0) FROM stock s WHERE s.location_id=l.id))::int used
      FROM warehouses w JOIN locations l ON l.warehouse_id=w.id WHERE ($1::int IS NULL OR w.id=$1) GROUP BY w.id, l.zone ORDER BY w.code, l.zone`, [w]);
    const topMovers = await rows(ctx.pool, `SELECT p.id, p.sku, p.name, sum(m.quantity)::int picked FROM movements m JOIN products p ON p.id=m.product_id
      WHERE m.type='pick' AND m.created_at >= current_date - 30 GROUP BY p.id ORDER BY picked DESC LIMIT 8`);
    const recent = await rows(ctx.pool, `SELECT m.*, p.sku, p.name, fl.code from_location, tl.code to_location, coalesce(u.display_name,'NiFi') user_name FROM movements m
      JOIN products p ON p.id=m.product_id LEFT JOIN locations fl ON fl.id=m.from_location_id LEFT JOIN locations tl ON tl.id=m.to_location_id LEFT JOIN users u ON u.id=m.user_id
      ORDER BY m.id DESC LIMIT 15`);
    const expiring = await rows(ctx.pool, `SELECT s.product_id, p.sku, p.name, s.lot, s.quantity, s.expiry_date, l.code location, w.code warehouse, (s.expiry_date - current_date) days
      FROM stock s JOIN products p ON p.id=s.product_id JOIN locations l ON l.id=s.location_id JOIN warehouses w ON w.id=l.warehouse_id
      WHERE s.expiry_date <= current_date + 30 AND ${inWh} ORDER BY s.expiry_date LIMIT 10`, [w]);
    res.json({ kpis, throughput, utilization, topMovers, recent, expiring, sensors: await ctx.events.latestReadings() });
  });

  r.get('/telemetry/:sensorId', async (req, res) => {
    const { hours } = z.object({ hours: z.coerce.number().min(1).max(24 * 30).default(24) }).parse(req.query);
    res.json(await ctx.events.history(req.params.sensorId, new Date(Date.now() - hours * 3600000)));
  });

  r.get('/inbound', requireRole('manager'), async (req, res) => {
    const q = page.parse(req.query);
    res.json(await rows(ctx.pool, 'SELECT * FROM inbound_messages ORDER BY id DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]));
  });

  r.get('/audit', requireRole('manager'), async (req, res) => {
    const q = z.object({ userId: optId, action: z.string().optional(), entity: z.string().optional(), entityId: z.string().optional(), limit: z.coerce.number().int().max(1000).optional() }).parse(req.query);
    res.json(await ctx.events.listAudit(q));
  });
  return r;
}
