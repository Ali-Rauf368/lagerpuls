import { EventEmitter } from 'node:events';

export type LiveEvent =
  | { type: 'movement'; warehouseIds: number[]; data: Record<string, unknown> }
  | { type: 'stock'; warehouseIds: number[]; data: { productId: number; total: number } }
  | { type: 'alert'; warehouseIds: number[]; data: { level: 'info' | 'warning' | 'critical'; code: string; message: string; productId?: number; sensorId?: string } }
  | { type: 'order'; warehouseIds: number[]; data: { kind: 'purchase' | 'sales'; id: number; number: string; status: string } }
  | { type: 'telemetry'; warehouseIds: number[]; data: Record<string, unknown> }
  | { type: 'inbound'; warehouseIds: number[]; data: Record<string, unknown> };

/** In-process pub/sub. Services publish after commit; the Socket.IO layer forwards to browsers. */
export class Bus extends EventEmitter {
  publish(e: LiveEvent) { this.emit('event', e); }
  subscribe(fn: (e: LiveEvent) => void) { this.on('event', fn); return () => this.off('event', fn); }
}
