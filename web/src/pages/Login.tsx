import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { ErrorBox, Field } from '../components/ui';

export function Login() {
  const { login } = useAuth();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await login(username, password); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-brand-900 p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3"><img src="/favicon.svg" alt="" className="h-10 w-10" />
          <div><h1 className="text-xl font-semibold">Lagerpuls</h1><p className="text-sm text-slate-500">Supply Chain & Lagerverwaltung</p></div></div>
        <ErrorBox error={error} />
        <Field label="Benutzername / Username" className="mb-3"><input className="input" autoComplete="username" value={username} onChange={(e) => setU(e.target.value)} required autoFocus /></Field>
        <Field label="Passwort / Password" className="mb-5"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setP(e.target.value)} required /></Field>
        <button className="btn btn-primary w-full justify-center py-2" disabled={busy}>{busy ? '…' : 'Anmelden'}</button>
        <p className="mt-4 text-xs text-slate-400">Anmeldung mit Active-Directory-/LDAP-Konto oder lokalem Konto.<br />Demo: admin · manager · operator · viewer / lagerpuls-demo</p>
      </form>
    </div>
  );
}
