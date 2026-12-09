import clsx from 'clsx';
import { useEffect, type ReactNode } from 'react';

const TONES: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', amber: 'bg-amber-50 text-amber-800 ring-amber-600/20', red: 'bg-red-50 text-red-700 ring-red-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20', slate: 'bg-slate-100 text-slate-600 ring-slate-500/20', violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
};
const STATUS_TONE: Record<string, keyof typeof TONES> = {
  draft: 'slate', ordered: 'blue', partially_received: 'amber', received: 'green', cancelled: 'slate', open: 'blue', allocated: 'violet', picked: 'amber', shipped: 'green',
  processed: 'green', rejected: 'red', receipt: 'green', pick: 'blue', transfer: 'violet', adjustment: 'amber', return: 'slate',
  low: 'slate', normal: 'slate', high: 'amber', express: 'red', critical: 'red', warning: 'amber', info: 'blue',
  admin: 'red', manager: 'violet', operator: 'blue', viewer: 'slate', receiving: 'blue', storage: 'slate', picking: 'green', shipping: 'violet', cold: 'blue', quarantine: 'red',
};
export function Badge({ children, tone }: { children: ReactNode; tone?: keyof typeof TONES }) {
  const t = tone ?? STATUS_TONE[String(children)] ?? 'slate';
  return <span className={clsx('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', TONES[t])}>{String(children).replace(/_/g, ' ')}</span>;
}

export function Stat({ label, value, tone, hint }: { label: string; value: ReactNode; tone?: 'red' | 'amber'; hint?: string }) {
  return (
    <div className={clsx('card', tone === 'red' && 'border-red-200 bg-red-50/40', tone === 'amber' && 'border-amber-200 bg-amber-50/40')}>
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={clsx('mt-1 text-2xl font-semibold tabular-nums', tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-800' : 'text-slate-900')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

export function PageHeader({ title, children, subtitle }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-slate-900">{title}</h1>{subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} className={clsx('w-full rounded-xl bg-white shadow-xl', wide ? 'max-w-4xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button className="text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <label className={clsx('block', className)}><span className="label">{label}</span>{children}</label>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{(error as Error).message}</div>;
}

export function Empty({ children = 'Keine Einträge' }: { children?: ReactNode }) {
  return <div className="py-10 text-center text-sm text-slate-400">{children}</div>;
}

export function Spinner() {
  return <div className="flex justify-center py-10"><div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" /></div>;
}

/** Simple table driven by column definitions. */
export interface Col<T> { key: string; label: string; render?: (row: T) => ReactNode; align?: 'right'; className?: string }
export function Table<T extends Record<string, any>>({ cols, rows, onRow, rowKey = 'id' }: { cols: Col<T>[]; rows: T[] | undefined; onRow?: (r: T) => void; rowKey?: string | ((r: T) => string) }) {
  if (!rows) return <Spinner />;
  if (!rows.length) return <Empty />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>{cols.map((c) => <th key={c.key} className={clsx('th', c.align === 'right' && 'text-right')}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={typeof rowKey === 'function' ? rowKey(r) : (r[rowKey] ?? i)} onClick={onRow ? () => onRow(r) : undefined} className={clsx(onRow && 'cursor-pointer hover:bg-slate-50')}>
              {cols.map((c) => <td key={c.key} className={clsx('td', c.align === 'right' && 'text-right tabular-nums', c.className)}>{c.render ? c.render(r) : (r[c.key] ?? '–')}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
