import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { verifyToken } from './auth/auth.js';
import type { Ctx } from './services/context.js';

/**
 * Browsers connect with their JWT and subscribe to one warehouse (room `wh:<id>`) or all (`wh:all`).
 * Every committed change is pushed within milliseconds: movements, stock totals, alerts, orders, sensors.
 */
export function attachRealtime(server: HttpServer, ctx: Ctx) {
  const io = new Server(server, { cors: { origin: ctx.cfg.CORS_ORIGIN.split(','), credentials: true }, path: '/socket.io' });

  io.use((socket, next) => {
    try { socket.data.user = verifyToken(ctx.cfg, String(socket.handshake.auth?.token ?? '')); next(); } catch { next(new Error('unauthorized')); }
  });

  io.on('connection', (socket) => {
    socket.join('wh:all');
    socket.on('subscribe', (warehouseId: number | null) => {
      for (const room of socket.rooms) if (room.startsWith('wh:')) socket.leave(room);
      socket.join(warehouseId ? `wh:${Number(warehouseId)}` : 'wh:all');
    });
  });

  const unsubscribe = ctx.bus.subscribe((e) => {
    const payload = { ...e.data, warehouseIds: e.warehouseIds, at: new Date().toISOString() };
    // "all" listeners get everything; warehouse listeners get their warehouse plus global events (no warehouse).
    const rooms = e.warehouseIds.length ? ['wh:all', ...e.warehouseIds.map((id) => `wh:${id}`)] : [...io.sockets.adapter.rooms.keys()].filter((r) => r.startsWith('wh:'));
    io.to(rooms).emit(e.type, payload);
  });
  io.engine.on('close', unsubscribe);
  return io;
}
