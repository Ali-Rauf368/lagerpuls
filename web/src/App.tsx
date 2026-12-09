import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { useAuth, type Role } from './lib/auth';
import { RealtimeProvider } from './lib/realtime';
import { Audit, Inbound, Privacy, Suppliers, Users, Warehouses } from './pages/Admin';
import { Inventory } from './pages/Inventory';
import { Login } from './pages/Login';
import { Movements } from './pages/Movements';
import { PurchaseOrderDetail, PurchaseOrders, SalesOrderDetail, SalesOrders } from './pages/Orders';
import { ProductDetail, Products } from './pages/Products';
import { lazy, Suspense, type ReactElement } from 'react';
import { Spinner } from './components/ui';

// Charts (recharts) are only loaded with the dashboard.
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));

function Guard({ role, children }: { role: Role; children: ReactElement }) {
  return useAuth().can(role) ? children : <Navigate to="/" replace />;
}

export function App() {
  const { user } = useAuth();
  if (!user) return <Login />;
  return (
    <RealtimeProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Suspense fallback={<Spinner />}><Dashboard /></Suspense>} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="products" element={<Products />} />
          <Route path="products/:id" element={<ProductDetail />} />
          <Route path="movements" element={<Movements />} />
          <Route path="sales-orders" element={<SalesOrders />} />
          <Route path="sales-orders/:id" element={<SalesOrderDetail />} />
          <Route path="purchase-orders" element={<PurchaseOrders />} />
          <Route path="purchase-orders/:id" element={<PurchaseOrderDetail />} />
          <Route path="suppliers" element={<Suppliers />} />
          <Route path="warehouses" element={<Warehouses />} />
          <Route path="inbound" element={<Guard role="manager"><Inbound /></Guard>} />
          <Route path="audit" element={<Guard role="manager"><Audit /></Guard>} />
          <Route path="users" element={<Guard role="admin"><Users /></Guard>} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </RealtimeProvider>
  );
}
