import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './auth';

export interface Alert { id: number; level: 'info' | 'warning' | 'critical'; code: string; message: string; at: string }
export interface LiveMovement { id: number; type: string; product_id: number; sku?: string; quantity: number; username: string; reference: string | null; at: string; from_location_id: number | null; to_location_id: number | null }

interface RealtimeCtx {
  connected: boolean;
  warehouseId: number | null;
  setWarehouseId(id: number | null): void;
  alerts: Alert[];
  dismiss(id: number): void;
  feed: LiveMovement[];
  sensors: Record<string, { value: number; at: string; metric: string }>;
}
const Ctx = createContext<RealtimeCtx>(null!);
let alertSeq = 0;

/**
 * One Socket.IO connection per session. Server events refresh the affected React Query caches,
 * so every open screen updates itself without polling.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const qc = useQueryClient();
  const sock = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [warehouseId, setWh] = useState<number | null>(() => Number(localStorage.getItem('lagerpuls.wh')) || null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [feed, setFeed] = useState<LiveMovement[]>([]);
  const [sensors, setSensors] = useState<RealtimeCtx['sensors']>({});

  useEffect(() => {
    if (!token) return;
    const s = io({ auth: { token }, transports: ['websocket', 'polling'] });
    sock.current = s;
    s.on('connect', () => { setConnected(true); s.emit('subscribe', Number(localStorage.getItem('lagerpuls.wh')) || null); });
    s.on('disconnect', () => setConnected(false));
    const refresh = (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    s.on('movement', (m: LiveMovement) => { setFeed((f) => [m, ...f].slice(0, 30)); refresh('dashboard', 'stock', 'products', 'movements', 'product', 'reorder'); });
    s.on('order', () => refresh('purchase-orders', 'sales-orders', 'order', 'dashboard', 'reorder'));
    s.on('inbound', () => refresh('inbound', 'dashboard'));
    s.on('telemetry', (r: { sensorId: string; value: number; at: string; metric: string }) => setSensors((x) => ({ ...x, [`${r.sensorId}|${r.metric}`]: r })));
    s.on('alert', (a: Omit<Alert, 'id'>) => {
      const id = ++alertSeq;
      setAlerts((x) => [{ ...a, id }, ...x.filter((y) => y.message !== a.message)].slice(0, 5));
      if (a.level !== 'critical') setTimeout(() => setAlerts((x) => x.filter((y) => y.id !== id)), 8000);
    });
    return () => { s.close(); sock.current = null; setConnected(false); };
  }, [token, qc]);

  const setWarehouseId = (id: number | null) => {
    localStorage.setItem('lagerpuls.wh', id ? String(id) : '');
    setWh(id);
    sock.current?.emit('subscribe', id);
    qc.invalidateQueries();
  };
  return <Ctx.Provider value={{ connected, warehouseId, setWarehouseId, alerts, dismiss: (id) => setAlerts((x) => x.filter((a) => a.id !== id)), feed, sensors }}>{children}</Ctx.Provider>;
}
export const useRealtime = () => useContext(Ctx);
