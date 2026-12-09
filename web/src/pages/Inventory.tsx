import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, date, num } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useRealtime } from '../lib/realtime';
import { Badge, PageHeader, Table } from '../components/ui';
import { downloadCsv } from '../lib/csv';

interface StockRow { product_id: number; location_id: number; lot: string; sku: string; name: string; unit: string; warehouse: string; location: string; zone: string; quantity: number; reserved: number; available: number; expiry_date: string | null; days_to_expiry: number | null; cold_chain: boolean }

export function Inventory() {
  const { t } = useI18n();
  const { warehouseId } = useRealtime();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [expiring, setExpiring] = useState(false);
  const [offset, setOffset] = useState(0);
  const query = { warehouseId, q, expiringDays: expiring ? 30 : undefined, limit: 50, offset };
  const { data } = useQuery({ queryKey: ['stock', query], queryFn: () => api<{ rows: StockRow[]; total: number }>('/stock', { query }), placeholderData: (p) => p });

  return (
    <>
      <PageHeader title={t('inventory')} subtitle={data ? `${num(data.total)} Bestandspositionen` : undefined}>
        <input className="input w-64" placeholder={t('search') + ' SKU, Platz, Charge'} value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={expiring} onChange={(e) => setExpiring(e.target.checked)} /> MHD ≤ 30 Tage</label>
        <button className="btn" onClick={async () => downloadCsv('bestand.csv', (await api<{ rows: StockRow[] }>('/stock', { query: { ...query, limit: 500, offset: 0 } })).rows,
          ['warehouse', 'location', 'zone', 'sku', 'name', 'lot', 'expiry_date', 'quantity', 'reserved', 'available'])}>⬇ CSV</button>
      </PageHeader>
      <div className="card p-0">
        <Table<StockRow> rows={data?.rows} rowKey={(r) => `${r.product_id}-${r.location_id}-${r.lot}`} onRow={(r) => nav(`/products/${r.product_id}`)} cols={[
          { key: 'warehouse', label: 'Lager' },
          { key: 'location', label: 'Platz', render: (r) => <span className="font-mono">{r.location}</span> },
          { key: 'zone', label: 'Zone', render: (r) => <Badge>{r.zone}</Badge> },
          { key: 'sku', label: 'SKU', render: (r) => <span className="font-medium">{r.sku}{r.cold_chain && ' ❄️'}</span> },
          { key: 'name', label: 'Artikel', className: 'max-w-xs truncate' },
          { key: 'lot', label: 'Charge', render: (r) => r.lot || '–' },
          { key: 'expiry_date', label: 'MHD', render: (r) => r.expiry_date ? <Badge tone={r.days_to_expiry! < 0 ? 'red' : r.days_to_expiry! <= 30 ? 'amber' : 'slate'}>{date(r.expiry_date)}</Badge> : '–' },
          { key: 'quantity', label: 'Bestand', align: 'right', render: (r) => num(r.quantity) },
          { key: 'reserved', label: 'Reserviert', align: 'right', render: (r) => r.reserved ? num(r.reserved) : '–' },
          { key: 'available', label: 'Verfügbar', align: 'right', render: (r) => <b>{num(r.available)}</b> },
        ]} />
        {data && data.total > 50 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-sm text-slate-500">
            <span>{offset + 1}–{Math.min(offset + 50, data.total)} von {data.total}</span>
            <span className="space-x-2"><button className="btn" disabled={!offset} onClick={() => setOffset(offset - 50)}>‹</button><button className="btn" disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>›</button></span>
          </div>)}
      </div>
    </>
  );
}
