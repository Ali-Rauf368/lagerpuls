import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Warehouse { id: number; code: string; name: string; city: string | null; units: number; capacity: number | null; locations: number }
export interface Location { id: number; warehouse_id: number; warehouse: string; code: string; zone: string; max_units: number | null; used: number }
export interface Product { id: number; sku: string; barcode: string | null; name: string; category: string | null; unit: string; unit_cost: number; reorder_point: number; reorder_qty: number;
  supplier_id: number | null; supplier: string | null; cold_chain: boolean; min_temp_c: number | null; max_temp_c: number | null; active: boolean; on_hand: number; reserved: number; stock_value: number }
export interface Supplier { id: number; name: string; email: string | null; phone: string | null; lead_time_days: number; rating: number | null; products: number; open_orders: number }

export const useWarehouses = () => useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
export const useLocations = (warehouseId?: number | null) => useQuery({ queryKey: ['locations', warehouseId], queryFn: () => api<Location[]>('/locations', { query: { warehouseId } }) });
export const useSuppliers = () => useQuery({ queryKey: ['suppliers'], queryFn: () => api<Supplier[]>('/suppliers') });
export const useAllProducts = () => useQuery({ queryKey: ['products', 'all'], queryFn: async () => (await api<{ rows: Product[] }>('/products', { query: { limit: 500 } })).rows });
