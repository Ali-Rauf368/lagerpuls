/** Excel-friendly CSV (UTF-8 BOM, semicolon separator as German Excel expects). */
export function toCsv<T extends object>(rows: T[], cols: Array<keyof T & string>) {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\n');
}
export function downloadCsv<T extends object>(name: string, rows: T[], cols: Array<keyof T & string>) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv(rows, cols)], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
