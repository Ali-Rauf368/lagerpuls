import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, dateTime, date, eur, num } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useSuppliers, type Product } from '../lib/queries';
import { Badge, ErrorBox, Field, Modal, PageHeader, Spinner, Stat, Table } from '../components/ui';
import { MovementDialog } from './Movements';

export function Products() {
  const { t } = useI18n();
  const { can } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const [editing, setEditing] = useState<Partial<Product> | null>(null);
  const { data } = useQuery({ queryKey: ['products', q, low], queryFn: () => api<{ rows: Product[]; total: number }>('/products', { query: { q, lowStock: low || undefined, limit: 200 } }), placeholderData: (p) => p });
  return (
    <>
      <PageHeader title={t('products')} subtitle={data && `${data.total} Artikel`}>
        <input className="input w-64" placeholder={t('search') + ' SKU, Name, Barcode'} value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> {t('lowStock')}</label>
        {can('manager') && <button className="btn btn-primary" onClick={() => setEditing({})}>+ {t('new')}</button>}
      </PageHeader>
      <div className="card p-0">
        <Table<Product> rows={data?.rows} onRow={(p) => nav(`/products/${p.id}`)} cols={[
          { key: 'sku', label: 'SKU', render: (p) => <span className="font-medium">{p.sku}{p.cold_chain && ' ❄️'}</span> },
          { key: 'name', label: 'Name' },
          { key: 'category', label: 'Kategorie' },
          { key: 'supplier', label: 'Lieferant' },
          { key: 'unit_cost', label: 'EK', align: 'right', render: (p) => eur(p.unit_cost) },
          { key: 'on_hand', label: 'Bestand', align: 'right', render: (p) => <span className={p.on_hand <= p.reorder_point ? 'font-semibold text-amber-700' : ''}>{num(p.on_hand)}</span> },
          { key: 'reorder_point', label: 'Meldebestand', align: 'right' },
          { key: 'stock_value', label: 'Wert', align: 'right', render: (p) => eur(p.stock_value) },
        ]} />
      </div>
      {editing && <ProductForm product={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function ProductDetail() {
  const id = Number(useParams().id);
  const { can } = useAuth();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const { data: p } = useQuery({ queryKey: ['product', id], queryFn: () => api<Product & { stock: any[]; movements: any[] }>(`/products/${id}`) });
  if (!p) return <Spinner />;
  return (
    <>
      <PageHeader title={`${p.sku} · ${p.name}`} subtitle={[p.category, p.supplier, p.barcode && `EAN ${p.barcode}`].filter(Boolean).join(' · ')}>
        <Link to="/products" className="btn">← Artikel</Link>
        {can('operator') && <button className="btn" onClick={() => setMoving(true)}>🔁 Buchen</button>}
        {can('manager') && <button className="btn btn-primary" onClick={() => setEditing(true)}>Bearbeiten</button>}
      </PageHeader>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Bestand" value={num(p.on_hand)} tone={p.on_hand <= p.reorder_point ? 'amber' : undefined} />
        <Stat label="Meldebestand / Losgröße" value={`${p.reorder_point} / ${p.reorder_qty}`} />
        <Stat label="EK-Preis" value={eur(p.unit_cost)} />
        <Stat label="Lagerwert" value={eur(p.on_hand * p.unit_cost)} />
        <Stat label="Kühlkette" value={p.cold_chain ? `${p.min_temp_c}–${p.max_temp_c} °C` : 'nein'} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card p-0"><h2 className="px-4 pt-4 font-semibold">Bestand nach Platz</h2>
          <Table rows={p.stock} rowKey={(s) => `${s.location_id}-${s.lot}`} cols={[
            { key: 'warehouse', label: 'Lager' }, { key: 'location', label: 'Platz' }, { key: 'zone', label: 'Zone', render: (s) => <Badge>{s.zone}</Badge> },
            { key: 'lot', label: 'Charge', render: (s) => s.lot || '–' }, { key: 'expiry_date', label: 'MHD', render: (s) => date(s.expiry_date) },
            { key: 'quantity', label: 'Menge', align: 'right' }, { key: 'reserved', label: 'Res.', align: 'right' },
          ]} /></section>
        <section className="card p-0"><h2 className="px-4 pt-4 font-semibold">Letzte Buchungen</h2>
          <Table rows={p.movements} cols={[
            { key: 'created_at', label: 'Zeit', render: (m) => dateTime(m.created_at) }, { key: 'type', label: 'Art', render: (m) => <Badge>{m.type}</Badge> },
            { key: 'quantity', label: 'Menge', align: 'right' }, { key: 'from', label: 'Von → Nach', render: (m) => `${m.from_location ?? '–'} → ${m.to_location ?? '–'}` },
            { key: 'reference', label: 'Referenz' }, { key: 'user_name', label: 'Benutzer', render: (m) => m.user_name ?? 'NiFi' },
          ]} /></section>
      </div>
      {editing && <ProductForm product={p} onClose={() => setEditing(false)} />}
      {moving && <MovementDialog productId={p.id} onClose={() => setMoving(false)} />}
    </>
  );
}

function ProductForm({ product, onClose }: { product: Partial<Product>; onClose(): void }) {
  const qc = useQueryClient();
  const { data: suppliers } = useSuppliers();
  const [f, setF] = useState({
    sku: product.sku ?? '', barcode: product.barcode ?? '', name: product.name ?? '', category: product.category ?? '', unit: product.unit ?? 'pcs',
    unitCost: product.unit_cost ?? 0, reorderPoint: product.reorder_point ?? 0, reorderQty: product.reorder_qty ?? 0, supplierId: product.supplier_id ?? '',
    coldChain: product.cold_chain ?? false, minTempC: product.min_temp_c ?? '', maxTempC: product.max_temp_c ?? '', active: product.active ?? true,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string; checked?: boolean; type?: string } }) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, barcode: f.barcode || null, category: f.category || null, unitCost: Number(f.unitCost), reorderPoint: Number(f.reorderPoint), reorderQty: Number(f.reorderQty),
        supplierId: f.supplierId ? Number(f.supplierId) : null, minTempC: f.minTempC === '' ? null : Number(f.minTempC), maxTempC: f.maxTempC === '' ? null : Number(f.maxTempC) };
      return product.id ? api(`/products/${product.id}`, { method: 'PUT', body }) : api('/products', { body });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); qc.invalidateQueries({ queryKey: ['product'] }); onClose(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  return (
    <Modal title={product.id ? `Artikel ${product.sku} bearbeiten` : 'Neuer Artikel'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <ErrorBox error={save.error} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="SKU"><input className="input" value={f.sku} onChange={set('sku')} required /></Field>
          <Field label="Barcode (EAN)"><input className="input" value={f.barcode} onChange={set('barcode')} /></Field>
          <Field label="Name" className="col-span-2"><input className="input" value={f.name} onChange={set('name')} required /></Field>
          <Field label="Kategorie"><input className="input" value={f.category} onChange={set('category')} /></Field>
          <Field label="Einheit"><input className="input" value={f.unit} onChange={set('unit')} /></Field>
          <Field label="EK-Preis (€)"><input className="input" type="number" step="0.01" min="0" value={f.unitCost} onChange={set('unitCost')} /></Field>
          <Field label="Lieferant"><select className="input" value={f.supplierId} onChange={set('supplierId')}><option value="">–</option>{suppliers?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Meldebestand"><input className="input" type="number" min="0" value={f.reorderPoint} onChange={set('reorderPoint')} /></Field>
          <Field label="Bestellmenge"><input className="input" type="number" min="0" value={f.reorderQty} onChange={set('reorderQty')} /></Field>
          <label className="flex items-center gap-2 pt-5 text-sm"><input type="checkbox" checked={f.coldChain} onChange={set('coldChain')} /> Kühlkette</label>
          <label className="flex items-center gap-2 pt-5 text-sm"><input type="checkbox" checked={f.active} onChange={set('active')} /> Aktiv</label>
          {f.coldChain && <><Field label="Min. °C"><input className="input" type="number" step="0.1" value={f.minTempC} onChange={set('minTempC')} /></Field>
            <Field label="Max. °C"><input className="input" type="number" step="0.1" value={f.maxTempC} onChange={set('maxTempC')} /></Field></>}
        </div>
        <div className="mt-5 flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn btn-primary" disabled={save.isPending}>Speichern</button></div>
      </form>
    </Modal>
  );
}
