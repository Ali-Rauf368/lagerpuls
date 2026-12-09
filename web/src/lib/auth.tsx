import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, tokenStore } from './api';

export type Role = 'viewer' | 'operator' | 'manager' | 'admin';
export interface User { id: number; username: string; displayName: string; role: Role }
const ORDER: Role[] = ['viewer', 'operator', 'manager', 'admin'];

function decode(token: string | null): User | null {
  if (!token) return null;
  try {
    const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (p.exp * 1000 < Date.now()) return null;
    return { id: Number(p.sub), username: p.username, displayName: p.name, role: p.role };
  } catch { return null; }
}

interface AuthCtx { user: User | null; token: string | null; login(u: string, p: string): Promise<void>; logout(): void; can(r: Role): boolean }
const Ctx = createContext<AuthCtx>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => (decode(tokenStore.get()) ? tokenStore.get() : null));
  const user = decode(token);
  useEffect(() => {
    const out = () => setToken(null);
    window.addEventListener('lagerpuls:signed-out', out);
    return () => window.removeEventListener('lagerpuls:signed-out', out);
  }, []);
  const value: AuthCtx = {
    user, token,
    async login(username, password) {
      const r = await api<{ token: string }>('/auth/login', { body: { username, password } });
      tokenStore.set(r.token); setToken(r.token);
    },
    logout() { tokenStore.set(null); setToken(null); },
    can: (r) => !!user && ORDER.indexOf(user.role) >= ORDER.indexOf(r),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
