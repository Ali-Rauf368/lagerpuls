import { toCsv } from './csv';

it('writes Excel-friendly CSV with BOM, semicolons and quoting', () => {
  const csv = toCsv([{ sku: 'A-1', name: 'Öl; 5 L', qty: 3 }, { sku: 'B"2', name: null, qty: 0 }], ['sku', 'name', 'qty']);
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv.slice(1).split('\n')).toEqual(['sku;name;qty', 'A-1;"Öl; 5 L";3', '"B""2";;0']);
});
