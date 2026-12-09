import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { api, dateTime } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useAllProducts, useLocations } from '../lib/queries';
import { useRealtime } from '../lib/realtime';
import { Badge, ErrorBox, Field, Modal, PageHeader, Table } from '../components/ui';

const TYPES = { receipt: 'Wareneingang', pick: 'Entnahme', transfer: 'Umlagerung', adjustment: 'Korrektur', return: 'Retoure' } as const;
type MType = keyof typeof TYPES;

export function Movements() {
  const { t } = useI18n();
  const { can } = useAuth();
  const { warehouseId } = useRealtime();
  const [type, setType] = useState('');
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['movements', warehouseId, type], queryFn: () => api<any[]>('/movements', { query: { warehouseId, type, limit: 200 } }) });
  return (
    <>
      <PageHeader title={t('movements')} subtitle="Unveränderliches Buchungsjournal">
        <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}><option value="">Alle Arten</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {can('operator') && <button className="btn btn-primary" onClick={() => setOpen(true)}>+ Buchung / Scan</button>}
      </PageHeader>
      <div className="card p-0">
        <Table rows={data} cols={[
          { key: 'id', label: '#', className: 'text-slate-400' },
          { key: 'created_at', label: 'Zeit', render: (m) => dateTime(m.created_at) },
          { key: 'type', label: 'Art', render: (m) => <Badge>{m.type}</Badge> },
          { key: 'sku', label: 'SKU', render: (m) => <b>{m.sku}</b> },
          { key: 'quantity', label: 'Menge', align: 'right' },
          { key: 'route', label: 'Von → Nach', render: (m) => <span className="font-mono text-xs">{m.from_location ?? '–'} → {m.to_location ?? '–'}</span> },
          { key: 'lot', label: 'Charge', render: (m) => m.lot || '–' },
          { key: 'reference', label: 'Referenz' },
          { key: 'reason', label: 'Grund' },
          { key: 'user_name', label: 'Benutzer', render: (m) => m.user_name ?? <Badge tone="blue">NiFi</Badge> },
        ]} />
      </div>
      {open && <MovementDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** Booking form. The barcode field works with USB/Bluetooth scanners, which "type" the code and press Enter. */
export function MovementDialog({ productId, onClose }: { productId?: number; onClose(): void }) {
  const qc = useQueryClient();
  const { warehouseId } = useRealtime();
  const { data: products } = useAllProducts();
  const { data: locations } = useLocations(warehouseId);
  const scanRef = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState('');
  const [scanMsg, setScanMsg] = useState('');
  const [f, setF] = useState({ type: 'pick' as MType, productId: productId ? String(productId) : '', fromLocationId: '', toLocationId: '', lot: '', expiryDate: '', quantity: '1', reason: '', reference: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { data: detail } = useQuery({ queryKey: ['product', Number(f.productId)], queryFn: () => api(`/products/${f.productId}`), enabled: !!f.productId });

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    try { const p = await api(`/products/scan/${encodeURIComponent(scan.trim())}`); setF((x) => ({ ...x, productId: String(p.id) })); setScanMsg(`✓ ${p.sku} · ${p.name} · Bestand ${p.on_hand}`); }
    catch (err) { setScanMsg('✗ ' + (err as Error).message); }
    setScan(''); scanRef.current?.focus();
  };
  const save = useMutation({
    mutationFn: () => api('/movements', { body: {
      type: f.type, productId: Number(f.productId), quantity: Number(f.quantity), lot: f.lot || undefined, expiryDate: f.expiryDate || null, reason: f.reason || null, reference: f.reference || null,
      fromLocationId: f.fromLocationId ? Number(f.fromLocationId) : null, toLocationId: f.toLocationId ? Number(f.toLocationId) : null,
    } }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const needsFrom = f.type === 'pick' || f.type === 'transfer' || (f.type === 'adjustment' && Number(f.quantity) < 0);
  const needsTo = f.type === 'receipt' || f.type === 'return' || f.type === 'transfer' || (f.type === 'adjustment' && Number(f.quantity) > 0);
  const stockHere = (detail?.stock ?? []).filter((s: any) => !warehouseId || s.warehouse_id === warehouseId);

  return (
    <Modal title="Lagerbuchung" onClose={onClose} wide>
      {!productId && (
        <form onSubmit={lookup} className="mb-4 rounded-lg bg-slate-50 p-3">
          <Field label="📷 Barcode scannen oder SKU eingeben"><input ref={scanRef} autoFocus className="input font-mono" value={scan} onChange={(e) => setScan(e.target.value)} placeholder="4006633012369" /></Field>
          {scanMsg && <p className="mt-1 text-sm">{scanMsg}</p>}
        </form>)}
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <ErrorBox error={save.error} />
        <div className="mb-3 flex flex-wrap gap-1">{(Object.keys(TYPES) as MType[]).map((k) => (
          <button type="button" key={k} onClick={() => setF({ ...f, type: k })} className={`btn ${f.type === k ? 'btn-primary' : ''}`}>{TYPES[k]}</button>))}</div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Artikel" className="col-span-2"><select className="input" value={f.productId} onChange={set('productId')} required>
            <option value="">–</option>{products?.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></Field>
          <Field label={f.type === 'adjustment' ? 'Menge (+ / −)' : 'Menge'}><input className="input" type="number" value={f.quantity} onChange={set('quantity')} required /></Field>
          {needsFrom && <Field label="Von Platz"><select className="input" value={f.fromLocationId ? `${f.fromLocationId}|${f.lot}` : ''} onChange={(e) => {
            const s = stockHere.find((x: any) => `${x.location_id}|${x.lot}` === e.target.value);
            setF({ ...f, fromLocationId: s ? String(s.location_id) : '', lot: s?.lot ?? '' });
          }} required>
            <option value="">–</option>{stockHere.map((s: any) => <option key={`${s.location_id}|${s.lot}`} value={`${s.location_id}|${s.lot}`}>{s.warehouse} {s.location}{s.lot ? ` · ${s.lot}` : ''} ({s.quantity - s.reserved} frei)</option>)}</select></Field>}
          {needsTo && <Field label="Nach Platz"><select className="input" value={f.toLocationId} onChange={set('toLocationId')} required>
            <option value="">–</option>{locations?.map((l) => <option key={l.id} value={l.id}>{l.warehouse} {l.code} · {l.zone}{l.max_units ? ` (${l.max_units - l.used} frei)` : ''}</option>)}</select></Field>}
          {(f.type === 'receipt' || f.type === 'return') && <>
            <Field label="Charge"><input className="input" value={f.lot} onChange={set('lot')} /></Field>
            <Field label="MHD"><input className="input" type="date" value={f.expiryDate} onChange={set('expiryDate')} /></Field></>}
          <Field label={f.type === 'adjustment' ? 'Grund (Pflicht)' : 'Grund'}><input className="input" value={f.reason} onChange={set('reason')} required={f.type === 'adjustment'} /></Field>
          <Field label="Referenz"><input className="input" value={f.reference} onChange={set('reference')} placeholder="Lieferschein, Auftrag…" /></Field>
        </div>
        <div className="mt-5 flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn btn-primary" disabled={save.isPending}>Buchen</button></div>
      </form>
    </Modal>
  );
}
