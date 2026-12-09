import clsx from 'clsx';
import { NavLink, Outlet } from 'react-router';
import { useAuth, type Role } from '../lib/auth';
import { useI18n, type Key } from '../lib/i18n';
import { useWarehouses } from '../lib/queries';
import { useRealtime } from '../lib/realtime';
import { Badge } from './ui';

const NAV: Array<[string, Key, string, Role]> = [
  ['/', 'dashboard', '📊', 'viewer'], ['/inventory', 'inventory', '📦', 'viewer'], ['/products', 'products', '🏷️', 'viewer'], ['/movements', 'movements', '🔁', 'viewer'],
  ['/sales-orders', 'sales', '🚚', 'viewer'], ['/purchase-orders', 'purchase', '🧾', 'viewer'], ['/suppliers', 'suppliers', '🏭', 'viewer'], ['/warehouses', 'warehouses', '🗺️', 'viewer'],
  ['/inbound', 'inbound', '🌊', 'manager'], ['/audit', 'audit', '🕵️', 'manager'], ['/users', 'users', '👥', 'admin'], ['/privacy', 'privacy', '🔒', 'viewer'],
];

export function Layout() {
  const { user, logout, can } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { connected, warehouseId, setWarehouseId, alerts, dismiss } = useRealtime();
  const { data: warehouses } = useWarehouses();
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-slate-900 text-slate-300 md:flex">
        <div className="flex items-center gap-2 px-5 py-5 text-white">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /><span className="text-lg font-semibold tracking-tight">Lagerpuls</span>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.filter((n) => can(n[3])).map(([to, key, icon]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => clsx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm', isActive ? 'bg-brand-700 text-white' : 'hover:bg-slate-800 hover:text-white')}>
              <span aria-hidden>{icon}</span>{t(key)}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-800 p-4 text-sm">
          <div className="font-medium text-white">{user?.displayName}</div>
          <div className="mb-3 flex items-center gap-2 text-xs"><Badge>{user?.role}</Badge></div>
          <div className="flex gap-2">
            <button className="rounded px-2 py-1 text-xs hover:bg-slate-800" onClick={() => setLang(lang === 'de' ? 'en' : 'de')}>{lang === 'de' ? 'EN' : 'DE'}</button>
            <button className="rounded px-2 py-1 text-xs hover:bg-slate-800" onClick={logout}>{t('signOut')}</button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-6 py-3 backdrop-blur">
          <select aria-label="Warehouse" className="input w-auto" value={warehouseId ?? ''} onChange={(e) => setWarehouseId(Number(e.target.value) || null)}>
            <option value="">{t('allWarehouses')}</option>
            {warehouses?.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
          </select>
          <div className="ml-auto flex items-center gap-2 text-xs text-slate-500" title="Socket.IO">
            <span className={clsx('h-2 w-2 rounded-full', connected ? 'animate-pulse bg-emerald-500' : 'bg-slate-300')} />{connected ? t('live') : t('offline')}
          </div>
        </header>
        <main className="flex-1 p-6"><Outlet /></main>
      </div>

      <div className="fixed right-4 bottom-4 z-50 w-96 space-y-2" aria-live="polite">
        {alerts.map((a) => (
          <div key={a.id} className={clsx('flex gap-3 rounded-lg border p-3 text-sm shadow-lg', a.level === 'critical' ? 'border-red-300 bg-red-50 text-red-800' : a.level === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-sky-200 bg-white')}>
            <span aria-hidden>{a.code === 'cold_chain' ? '🌡️' : a.level === 'critical' ? '⛔' : '⚠️'}</span>
            <span className="flex-1">{a.message}</span>
            <button onClick={() => dismiss(a.id)} aria-label="Dismiss" className="opacity-50 hover:opacity-100">✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}
