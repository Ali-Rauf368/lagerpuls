export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

const TOKEN_KEY = 'lagerpuls.token';
export const tokenStore = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (t: string | null) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY)),
};

/** Thin fetch wrapper: JSON in/out, bearer token, readable errors, global sign-out on 401. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}): Promise<T> {
  const qs = opts.query ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])) : '';
  const token = tokenStore.get();
  const res = await fetch('/api' + path + qs, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) { tokenStore.set(null); window.dispatchEvent(new Event('lagerpuls:signed-out')); }
    const details = data?.details;
    const extra = Array.isArray(details) ? ': ' + details.map((d) => (typeof d === 'string' ? d : `${d.path ? d.path + ' – ' : ''}${d.message}`)).join('; ') : '';
    throw new ApiError(res.status, (data?.error ?? res.statusText) + extra, details);
  }
  return data as T;
}

export const eur = (n: number | null | undefined) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(n ?? 0));
export const num = (n: number | null | undefined) => new Intl.NumberFormat('de-DE').format(Number(n ?? 0));
export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
export const date = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString('de-DE') : '–');
