import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Badge, Table } from './ui';

it('colours statuses and replaces underscores', () => {
  render(<Badge>partially_received</Badge>);
  expect(screen.getByText('partially received').className).toMatch(/amber/);
});

it('renders rows with custom cells and handles clicks', async () => {
  const onRow = vi.fn();
  render(<Table rows={[{ id: 1, sku: 'A', qty: 5 }, { id: 2, sku: 'B', qty: 0 }]} onRow={onRow}
    cols={[{ key: 'sku', label: 'SKU' }, { key: 'qty', label: 'Qty', align: 'right', render: (r) => <b>{r.qty} pcs</b> }]} />);
  expect(screen.getByText('5 pcs')).toBeInTheDocument();
  await userEvent.click(screen.getByText('B'));
  expect(onRow).toHaveBeenCalledWith({ id: 2, sku: 'B', qty: 0 });
});

it('shows an empty state', () => {
  render(<Table rows={[]} cols={[{ key: 'x', label: 'X' }]} />);
  expect(screen.getByText('Keine Einträge')).toBeInTheDocument();
});
