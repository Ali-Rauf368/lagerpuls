import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, date, dateTime, eur, num } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useAllProducts, useLocations, useSuppliers, useWarehouses } from '../lib/queries';
import { useRealtime } from '../lib/realtime';
import { Badge, ErrorBox, Field, Modal, PageHeader, Spinner, Table } from '../components/ui';

const SO_STATUS = ['open', 'allocated', 'picked', 'shipped', 'cancelled'];
const PO_STATUS = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'];

// ------------------------------------------------------------------ sales
export function SalesOrders() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { warehouseId } = useRealtime();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const { data } = useQuery({ queryKey: ['sales-orders', warehouseId, status], queryFn: () => api<any[]>('/sales-orders', { query: { warehouseId, status, limit: 200 } }) });
  return (
    <>
      <PageHeader title={t('sales')} subtitle="Auftrag → Reservieren (FEFO) → Kommissionieren → Versenden">
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Alle</option>{SO_STATUS.map((s) => <option key={s}>{s}</option>)}</select>
        {can('operator') && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ Auftrag</button>}
      </PageHeader>
      <div className="card p-0">
        <Table rows={data} onRow={(o) => nav(`/sales-orders/${o.id}`)} cols={[
          { key: 'number', label: 'Nummer', render: (o) => <b>{o.number}</b> }, { key: 'customer', label: 'Kunde' }, { key: 'warehouse', label: 'Lager' },
          { key: 'priority', label: 'Priorität', render: (o) => <Badge>{o.priority}</Badge> },
          { key: 'ship_by', label: 'Versand bis', render: (o) => <span className={o.ship_by && o.ship_by < new Date().toISOString().slice(0, 10) && !['shipped', 'cancelled'].includes(o.status) ? 'font-semibold text-red-600' : ''}>{date(o.ship_by)}</span> },
          { key: 'line_count', label: 'Pos.', align: 'right' }, { key: 'units', label: 'Stück', align: 'right' },
          { key: 'status', label: 'Status', render: (o) => <Badge>{o.status}</Badge> },
        ]} />
      </div>
      {creating && <OrderForm kind="sales" onClose={() => setCreating(false)} />}
    </>
  );
}

export function SalesOrderDetail() {
  const id = Number(useParams().id);
  const qc = useQueryClient();
  const { can } = useAuth();
  const [shipping, setShipping] = useState(false);
  const [ship, setShip] = useState({ carrier: 'DHL', trackingNo: '' });
  const { data: o } = useQuery({ queryKey: ['order', 'sales', id], queryFn: () => api(`/sales-orders/${id}`) });
  const act = useMutation({ mutationFn: ({ a, body }: { a: string; body?: unknown }) => api(`/sales-orders/${id}/${a}`, { body: body ?? {} }), onSuccess: () => { qc.invalidateQueries(); setShipping(false); } });
  if (!o) return <Spinner />;
  const op = can('operator');
  return (
    <>
      <PageHeader title={`${o.number} · ${o.customer}`} subtitle={`${o.warehouse} · angelegt ${dateTime(o.created_at)}${o.ship_by ? ' · Versand bis ' + date(o.ship_by) : ''}`}>
        <Link to="/sales-orders" className="btn">← Aufträge</Link>
        <Badge>{o.priority}</Badge><Badge>{o.status}</Badge>
        {op && o.status === 'open' && <button className="btn btn-primary" onClick={() => act.mutate({ a: 'allocate' })}>Reservieren</button>}
        {op && o.status === 'allocated' && <><button className="btn" onClick={() => print()}>🖨 Pickliste</button><button className="btn btn-primary" onClick={() => act.mutate({ a: 'pick' })}>Kommissioniert</button></>}
        {op && o.status === 'picked' && <button className="btn btn-primary" onClick={() => setShipping(true)}>Versenden</button>}
        {op && ['open', 'allocated'].includes(o.status) && <button className="btn btn-danger" onClick={() => confirm('Auftrag stornieren?') && act.mutate({ a: 'cancel' })}>Stornieren</button>}
      </PageHeader>
      <ErrorBox error={act.error} />
      {o.status === 'shipped' && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Versendet {dateTime(o.shipped_at)} mit {o.carrier} {o.tracking_no && `· Sendung ${o.tracking_no}`}</div>}
      <div className="card p-0">
        <Table rows={o.lines} cols={[
          { key: 'sku', label: 'SKU', render: (l: any) => <Link className="font-medium hover:underline" to={`/products/${l.product_id}`}>{l.sku}</Link> },
          { key: 'name', label: 'Artikel' }, { key: 'quantity', label: 'Menge', align: 'right' },
          { key: 'alloc', label: 'Pickliste (Platz · Charge · Menge)', render: (l: any) => l.allocations.length ? (
            <ul className="space-y-0.5 font-mono text-xs">{l.allocations.map((a: any) => <li key={a.id} className={a.picked ? 'text-slate-400 line-through' : ''}>{a.location} · {a.lot || '–'} · {a.quantity}</li>)}</ul>) : '–' },
        ]} />
      </div>
      {shipping && (
        <Modal title="Versand" onClose={() => setShipping(false)}>
          <Field label="Spediteur" className="mb-3"><select className="input" value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })}>{['DHL', 'DPD', 'UPS', 'GLS', 'Hermes', 'Eigenauslieferung'].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Sendungsnummer"><input className="input" value={ship.trackingNo} onChange={(e) => setShip({ ...ship, trackingNo: e.target.value })} /></Field>
          <div className="mt-5 flex justify-end"><button className="btn btn-primary" onClick={() => act.mutate({ a: 'ship', body: ship })}>Versand buchen</button></div>
        </Modal>)}
    </>
  );
}

// ------------------------------------------------------------------ purchase
export function PurchaseOrders() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { warehouseId } = useRealtime();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const { data } = useQuery({ queryKey: ['purchase-orders', warehouseId, status], queryFn: () => api<any[]>('/purchase-orders', { query: { warehouseId, status, limit: 200 } }) });
  const { data: reorder } = useQuery({ queryKey: ['reorder'], queryFn: () => api<any[]>('/reorder') });
  const { data: warehouses } = useWarehouses();
  const drafts = useMutation({ mutationFn: () => api('/reorder/drafts', { body: { warehouseId: warehouseId ?? warehouses?.[0]?.id } }), onSuccess: () => qc.invalidateQueries() });
  return (
    <>
      <PageHeader title={t('purchase')}>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Alle</option>{PO_STATUS.map((s) => <option key={s}>{s}</option>)}</select>
        {can('manager') && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ Bestellung</button>}
      </PageHeader>
      {!!reorder?.length && (
        <section className="card mb-4 border-amber-200 bg-amber-50/40">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">⚠️ {t('reorder')}: {reorder.length} Artikel unter Meldebestand</h2>
            {can('manager') && <button className="btn btn-primary" disabled={drafts.isPending} onClick={() => drafts.mutate()}>Bestellentwürfe je Lieferant anlegen</button>}
          </div>
          <ErrorBox error={drafts.error} />
          <Table rows={reorder} cols={[
            { key: 'sku', label: 'SKU', render: (r) => <b>{r.sku}</b> }, { key: 'name', label: 'Artikel' }, { key: 'supplier', label: 'Lieferant' },
            { key: 'on_hand', label: 'Bestand', align: 'right' }, { key: 'on_order', label: 'Bestellt', align: 'right' }, { key: 'reorder_point', label: 'Meldebestand', align: 'right' },
            { key: 'suggested_qty', label: 'Vorschlag', align: 'right', render: (r) => <b>{r.suggested_qty}</b> }, { key: 'lead_time_days', label: 'Lieferzeit', align: 'right', render: (r) => `${r.lead_time_days ?? '–'} T.` },
          ]} />
        </section>)}
      <div className="card p-0">
        <Table rows={data} onRow={(o) => nav(`/purchase-orders/${o.id}`)} cols={[
          { key: 'number', label: 'Nummer', render: (o) => <b>{o.number}</b> }, { key: 'supplier', label: 'Lieferant' }, { key: 'warehouse', label: 'Lager' },
          { key: 'expected_at', label: 'Erwartet', render: (o) => date(o.expected_at) },
          { key: 'progress', label: 'Geliefert', align: 'right', render: (o) => `${num(o.received)} / ${num(o.ordered)}` },
          { key: 'total', label: 'Summe', align: 'right', render: (o) => eur(o.total) }, { key: 'status', label: 'Status', render: (o) => <Badge>{o.status}</Badge> },
        ]} />
      </div>
      {creating && <OrderForm kind="purchase" onClose={() => setCreating(false)} />}
    </>
  );
}

export function PurchaseOrderDetail() {
  const id = Number(useParams().id);
  const qc = useQueryClient();
  const { can } = useAuth();
  const [receiving, setReceiving] = useState(false);
  const { data: o } = useQuery({ queryKey: ['order', 'purchase', id], queryFn: () => api(`/purchase-orders/${id}`) });
  const act = useMutation({ mutationFn: (a: string) => api(`/purchase-orders/${id}/${a}`, { body: {} }), onSuccess: () => qc.invalidateQueries() });
  if (!o) return <Spinner />;
  return (
    <>
      <PageHeader title={`${o.number} · ${o.supplier}`} subtitle={`${o.warehouse} · ${eur(o.total)}${o.expected_at ? ' · erwartet ' + date(o.expected_at) : ''}`}>
        <Link to="/purchase-orders" className="btn">← Bestellungen</Link><Badge>{o.status}</Badge>
        {can('manager') && o.status === 'draft' && <button className="btn btn-primary" onClick={() => act.mutate('submit')}>Bestellen</button>}
        {can('operator') && ['ordered', 'partially_received'].includes(o.status) && <button className="btn btn-primary" onClick={() => setReceiving(true)}>Wareneingang</button>}
        {can('manager') && ['draft', 'ordered'].includes(o.status) && <button className="btn btn-danger" onClick={() => confirm('Bestellung stornieren?') && act.mutate('cancel')}>Stornieren</button>}
      </PageHeader>
      <ErrorBox error={act.error} />
      <div className="card p-0">
        <Table rows={o.lines} cols={[
          { key: 'sku', label: 'SKU', render: (l: any) => <b>{l.sku}</b> }, { key: 'name', label: 'Artikel' }, { key: 'quantity', label: 'Bestellt', align: 'right' },
          { key: 'received_qty', label: 'Geliefert', align: 'right', render: (l: any) => <span className={l.received_qty >= l.quantity ? 'text-emerald-700' : ''}>{l.received_qty}</span> },
          { key: 'unit_cost', label: 'EK', align: 'right', render: (l: any) => eur(l.unit_cost) }, { key: 'sum', label: 'Summe', align: 'right', render: (l: any) => eur(l.quantity * l.unit_cost) },
        ]} />
      </div>
      {receiving && <ReceiveDialog order={o} onClose={() => setReceiving(false)} />}
    </>
  );
}

function ReceiveDialog({ order, onClose }: { order: any; onClose(): void }) {
  const qc = useQueryClient();
  const { data: locations } = useLocations(order.warehouse_id);
  const open = order.lines.filter((l: any) => l.received_qty < l.quantity);
  const [rows, setRows] = useState(() => open.map((l: any) => ({ productId: l.product_id, sku: l.sku, max: l.quantity - l.received_qty, quantity: String(l.quantity - l.received_qty), lot: '', expiryDate: '' })));
  const [locationId, setLoc] = useState('');
  const save = useMutation({
    mutationFn: () => api(`/purchase-orders/${order.id}/receive`, { body: { lines: rows.filter((r: any) => Number(r.quantity) > 0).map((r: any) => ({ productId: r.productId, quantity: Number(r.quantity), locationId: Number(locationId), lot: r.lot || undefined, expiryDate: r.expiryDate || null })) } }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const upd = (i: number, k: string, v: string) => setRows(rows.map((r: any, j: number) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Modal title={`Wareneingang ${order.number}`} onClose={onClose} wide>
      <ErrorBox error={save.error} />
      <Field label="Einlagern auf" className="mb-3"><select className="input" value={locationId} onChange={(e) => setLoc(e.target.value)}>
        <option value="">–</option>{locations?.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.zone}</option>)}</select></Field>
      <table className="w-full"><thead><tr><th className="th">SKU</th><th className="th">Offen</th><th className="th">Menge</th><th className="th">Charge</th><th className="th">MHD</th></tr></thead>
        <tbody>{rows.map((r: any, i: number) => (
          <tr key={r.productId}><td className="td font-medium">{r.sku}</td><td className="td">{r.max}</td>
            <td className="td"><input className="input w-24" type="number" min="0" max={r.max} value={r.quantity} onChange={(e) => upd(i, 'quantity', e.target.value)} /></td>
            <td className="td"><input className="input w-28" value={r.lot} onChange={(e) => upd(i, 'lot', e.target.value)} /></td>
            <td className="td"><input className="input w-40" type="date" value={r.expiryDate} onChange={(e) => upd(i, 'expiryDate', e.target.value)} /></td></tr>))}</tbody></table>
      <div className="mt-5 flex justify-end gap-2"><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn btn-primary" disabled={!locationId || save.isPending} onClick={() => save.mutate()}>Einbuchen</button></div>
    </Modal>
  );
}

// ------------------------------------------------------------------ shared create form
function OrderForm({ kind, onClose }: { kind: 'sales' | 'purchase'; onClose(): void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { warehouseId } = useRealtime();
  const { data: warehouses } = useWarehouses();
  const { data: suppliers } = useSuppliers();
  const { data: products } = useAllProducts();
  const [head, setHead] = useState({ warehouseId: warehouseId ? String(warehouseId) : '', customer: '', supplierId: '', priority: 'normal', date: '' });
  const [lines, setLines] = useState([{ productId: '', quantity: '1' }]);
  const save = useMutation({
    mutationFn: () => {
      const l = lines.filter((x) => x.productId).map((x) => ({ productId: Number(x.productId), quantity: Number(x.quantity) }));
      return kind === 'sales'
        ? api('/sales-orders', { body: { customer: head.customer, warehouseId: Number(head.warehouseId), priority: head.priority, shipBy: head.date || null, lines: l } })
        : api('/purchase-orders', { body: { supplierId: Number(head.supplierId), warehouseId: Number(head.warehouseId), expectedAt: head.date || null, lines: l } });
    },
    onSuccess: (o: any) => { qc.invalidateQueries(); onClose(); nav(`/${kind}-orders/${o.id}`); },
  });
  return (
    <Modal title={kind === 'sales' ? 'Neuer Auftrag' : 'Neue Bestellung'} onClose={onClose} wide>
      <ErrorBox error={save.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="Lager"><select className="input" value={head.warehouseId} onChange={(e) => setHead({ ...head, warehouseId: e.target.value })}><option value="">–</option>{warehouses?.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></Field>
        {kind === 'sales' ? <>
          <Field label="Kunde"><input className="input" value={head.customer} onChange={(e) => setHead({ ...head, customer: e.target.value })} /></Field>
          <Field label="Priorität"><select className="input" value={head.priority} onChange={(e) => setHead({ ...head, priority: e.target.value })}>{['low', 'normal', 'high', 'express'].map((p) => <option key={p}>{p}</option>)}</select></Field>
        </> : <Field label="Lieferant" className="col-span-2"><select className="input" value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })}><option value="">–</option>{suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        <Field label={kind === 'sales' ? 'Versand bis' : 'Erwartet am'}><input className="input" type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} /></Field>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="mb-2 flex gap-2">
          <select aria-label="Artikel" className="input flex-1" value={l.productId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
            <option value="">Artikel…</option>{products?.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name} ({p.on_hand - p.reserved} verfügbar)</option>)}</select>
          <input aria-label="Menge" className="input w-24" type="number" min="1" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
          <button className="btn" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1} aria-label="Remove line">✕</button>
        </div>))}
      <button className="btn mt-1" onClick={() => setLines([...lines, { productId: '', quantity: '1' }])}>+ Position</button>
      <div className="mt-5 flex justify-end gap-2"><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Anlegen</button></div>
    </Modal>
  );
}
