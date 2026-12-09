import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, date, eur, num } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useRealtime } from '../lib/realtime';
import { Badge, Empty, PageHeader, Spinner, Stat } from '../components/ui';

interface Dash {
  kpis: Record<string, number>;
  throughput: Array<{ day: string; inbound: number; outbound: number }>;
  utilization: Array<{ id: number; code: string; zone: string; used: number; capacity: number | null }>;
  topMovers: Array<{ id: number; sku: string; name: string; picked: number }>;
  recent: Array<{ id: number; type: string; sku: string; name: string; quantity: number; from_location: string | null; to_location: string | null; user_name: string; created_at: string; reference: string | null }>;
  expiring: Array<{ product_id: number; sku: string; lot: string; quantity: number; expiry_date: string; location: string; warehouse: string; days: number }>;
  sensors: Array<{ sensorId: string; metric: string; value: number; at: string }>;
}

export function Dashboard() {
  const { t } = useI18n();
  const { warehouseId, feed, sensors: liveSensors } = useRealtime();
  const { data } = useQuery({ queryKey: ['dashboard', warehouseId], queryFn: () => api<Dash>('/dashboard', { query: { warehouseId } }) });
  if (!data) return <Spinner />;
  const k = data.kpis;
  const sensors = data.sensors.map((s) => ({ ...s, ...(liveSensors[`${s.sensorId}|${s.metric}`] ?? {}) }));
  const zones = Object.values(data.utilization.reduce<Record<string, { code: string; rows: Dash['utilization'] }>>((a, u) => ((a[u.code] ||= { code: u.code, rows: [] }).rows.push(u), a), {}));

  return (
    <>
      <PageHeader title={t('dashboard')} subtitle={new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-8">
        <Stat label={t('units')} value={num(k.units)} hint={`${k.skus} SKUs`} />
        <Stat label={t('stockValue')} value={eur(k.stock_value)} />
        <Stat label={t('lowStock')} value={k.low_stock} tone={k.low_stock ? 'amber' : undefined} />
        <Stat label={t('expiring')} value={k.expiring_lots} tone={k.expiring_lots ? 'amber' : undefined} />
        <Stat label={t('openSales')} value={k.open_sales} hint={k.late_sales ? `${k.late_sales} überfällig` : undefined} tone={k.late_sales ? 'red' : undefined} />
        <Stat label={t('openPurchases')} value={k.open_purchases} />
        <Stat label={t('movementsToday')} value={k.movements_today} hint={`${k.shipped_today} ${t('shippedToday').toLowerCase()}`} />
        <Stat label="NiFi" value={k.inbound_today} hint={k.inbound_rejected ? `${k.inbound_rejected} abgelehnt (7 T.)` : 'Nachrichten heute'} tone={k.inbound_rejected ? 'red' : undefined} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <section className="card xl:col-span-2">
          <h2 className="mb-2 font-semibold">{t('throughput')}</h2>
          <div className="h-64">
            <ResponsiveContainer>
              <AreaChart data={data.throughput.map((d) => ({ ...d, day: d.day.slice(5) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="day" fontSize={11} /><YAxis fontSize={11} />
                <Tooltip /><Legend />
                <Area type="monotone" dataKey="inbound" name="Wareneingang" stroke="#0d9488" fill="#99f6e4" />
                <Area type="monotone" dataKey="outbound" name="Kommissionierung" stroke="#6366f1" fill="#c7d2fe" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="card">
          <h2 className="mb-3 flex items-center justify-between font-semibold">{t('liveFeed')} <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /></h2>
          <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
            {[...feed.map((m) => ({ key: 'l' + m.id, type: m.type, text: m.sku ?? `#${m.product_id}`, qty: m.quantity, who: m.username, at: m.at, live: true })),
              ...data.recent.filter((r) => !feed.some((f) => f.id === r.id)).map((r) => ({ key: 'r' + r.id, type: r.type, text: `${r.sku}`, qty: r.quantity, who: r.user_name, at: r.created_at, live: false }))]
              .slice(0, 20).map((m) => (
                <li key={m.key} className={m.live ? 'animate-[pulse_1s_ease-in-out_1] rounded bg-brand-50 px-1' : 'px-1'}>
                  <Badge>{m.type}</Badge> <b className="tabular-nums">{m.qty}</b> × {m.text} <span className="text-xs text-slate-400">· {m.who} · {new Date(m.at).toLocaleTimeString('de-DE', { timeStyle: 'short' })}</span>
                </li>))}
          </ul>
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">{t('sensors')}</h2>
          {sensors.length ? (
            <div className="grid grid-cols-2 gap-3">
              {sensors.map((s) => (
                <div key={s.sensorId + s.metric} className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">{s.sensorId}</div>
                  <div className="text-2xl font-semibold tabular-nums">{s.value}{s.metric === 'temperature' ? ' °C' : s.metric === 'humidity' ? ' %' : ''}</div>
                  <div className="text-xs text-slate-400">{new Date(s.at).toLocaleTimeString('de-DE')}</div>
                </div>))}
            </div>) : <Empty>Keine Sensordaten</Empty>}
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">{t('utilization')}</h2>
          <div className="space-y-4">
            {zones.map((w) => (
              <div key={w.code}>
                <div className="mb-1 text-sm font-medium">{w.code}</div>
                {w.rows.filter((r) => r.capacity).map((r) => {
                  const pct = Math.round((100 * r.used) / (r.capacity || 1));
                  return (
                    <div key={r.zone} className="mb-1 flex items-center gap-2 text-xs">
                      <span className="w-20 text-slate-500">{r.zone}</span>
                      <div className="h-2 flex-1 rounded bg-slate-100"><div className={`h-2 rounded ${pct > 85 ? 'bg-red-500' : pct > 65 ? 'bg-amber-500' : 'bg-brand-500'}`} style={{ width: `${Math.min(pct, 100)}%` }} /></div>
                      <span className="w-10 text-right tabular-nums">{pct}%</span>
                    </div>);
                })}
              </div>))}
          </div>
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">{t('expiring')}</h2>
          {data.expiring.length ? (
            <ul className="space-y-2 text-sm">{data.expiring.map((e) => (
              <li key={e.sku + e.lot + e.location} className="flex justify-between gap-2">
                <Link to={`/products/${e.product_id}`} className="hover:underline"><b>{e.sku}</b> · Charge {e.lot || '–'} · {e.warehouse} {e.location}</Link>
                <Badge tone={e.days < 0 ? 'red' : e.days <= 14 ? 'amber' : 'slate'}>{e.days < 0 ? 'abgelaufen' : `${e.days} T. · ${date(e.expiry_date)}`}</Badge>
              </li>))}</ul>) : <Empty>Nichts läuft bald ab</Empty>}
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">{t('topMovers')}</h2>
          <ul className="space-y-1.5 text-sm">{data.topMovers.map((p) => {
            const max = data.topMovers[0]?.picked || 1;
            return (
              <li key={p.id}><Link to={`/products/${p.id}`} className="flex items-center gap-2 hover:underline">
                <span className="w-28 truncate font-medium">{p.sku}</span>
                <div className="h-2 flex-1 rounded bg-slate-100"><div className="h-2 rounded bg-indigo-400" style={{ width: `${(100 * p.picked) / max}%` }} /></div>
                <span className="w-10 text-right tabular-nums">{p.picked}</span></Link></li>);
          })}</ul>
        </section>
      </div>
    </>
  );
}
