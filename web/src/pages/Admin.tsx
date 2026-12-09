import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, dateTime, num } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useLocations, useSuppliers, useWarehouses } from '../lib/queries';
import { useRealtime } from '../lib/realtime';
import { Badge, ErrorBox, Field, Modal, PageHeader, Table } from '../components/ui';

export function Suppliers() {
  const { t } = useI18n();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useSuppliers();
  const [f, setF] = useState<null | { name: string; email: string; phone: string; leadTimeDays: string; rating: string }>(null);
  const save = useMutation({
    mutationFn: () => api('/suppliers', { body: { name: f!.name, email: f!.email || null, phone: f!.phone || null, leadTimeDays: Number(f!.leadTimeDays), rating: f!.rating ? Number(f!.rating) : null } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['suppliers'] }); setF(null); },
  });
  return (
    <>
      <PageHeader title={t('suppliers')}>{can('manager') && <button className="btn btn-primary" onClick={() => setF({ name: '', email: '', phone: '', leadTimeDays: '7', rating: '' })}>+ {t('new')}</button>}</PageHeader>
      <div className="card p-0"><Table rows={data} cols={[
        { key: 'name', label: 'Name', render: (s) => <b>{s.name}</b> }, { key: 'email', label: 'E-Mail' }, { key: 'phone', label: 'Telefon' },
        { key: 'lead_time_days', label: 'Lieferzeit', align: 'right', render: (s) => `${s.lead_time_days} T.` },
        { key: 'rating', label: 'Bewertung', align: 'right', render: (s) => (s.rating != null ? `★ ${s.rating}` : '–') },
        { key: 'products', label: 'Artikel', align: 'right' }, { key: 'open_orders', label: 'Offene Bestellungen', align: 'right' },
      ]} /></div>
      {f && (
        <Modal title="Neuer Lieferant" onClose={() => setF(null)}>
          <ErrorBox error={save.error} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" className="col-span-2"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="E-Mail"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Telefon"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
            <Field label="Lieferzeit (Tage)"><input className="input" type="number" min="0" value={f.leadTimeDays} onChange={(e) => setF({ ...f, leadTimeDays: e.target.value })} /></Field>
            <Field label="Bewertung (0–5)"><input className="input" type="number" min="0" max="5" step="0.1" value={f.rating} onChange={(e) => setF({ ...f, rating: e.target.value })} /></Field>
          </div>
          <div className="mt-5 flex justify-end"><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Speichern</button></div>
        </Modal>)}
    </>
  );
}

export function Warehouses() {
  const { t } = useI18n();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { warehouseId } = useRealtime();
  const { data: warehouses } = useWarehouses();
  const { data: locations } = useLocations(warehouseId);
  const [loc, setLoc] = useState<null | { warehouseId: string; code: string; zone: string; maxUnits: string }>(null);
  const save = useMutation({
    mutationFn: () => api('/locations', { body: { warehouseId: Number(loc!.warehouseId), code: loc!.code, zone: loc!.zone, maxUnits: loc!.maxUnits ? Number(loc!.maxUnits) : null } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['locations'] }); qc.invalidateQueries({ queryKey: ['warehouses'] }); setLoc(null); },
  });
  return (
    <>
      <PageHeader title={t('warehouses')}>{can('manager') && <button className="btn btn-primary" onClick={() => setLoc({ warehouseId: String(warehouseId ?? warehouses?.[0]?.id ?? ''), code: '', zone: 'storage', maxUnits: '' })}>+ Lagerplatz</button>}</PageHeader>
      <div className="mb-4 grid gap-3 md:grid-cols-2">{warehouses?.map((w) => (
        <div key={w.id} className="card"><div className="flex justify-between"><div><b>{w.code}</b> · {w.name}</div><span className="text-sm text-slate-500">{w.city}</span></div>
          <div className="mt-2 text-sm text-slate-600">{w.locations} Plätze · {num(w.units)} Einheiten{w.capacity ? ` · ${Math.round((100 * w.units) / w.capacity)} % belegt` : ''}</div></div>))}</div>
      <div className="card p-0"><Table rows={locations} cols={[
        { key: 'warehouse', label: 'Lager' }, { key: 'code', label: 'Platz', render: (l) => <span className="font-mono font-medium">{l.code}</span> }, { key: 'zone', label: 'Zone', render: (l) => <Badge>{l.zone}</Badge> },
        { key: 'used', label: 'Belegt', align: 'right', render: (l) => num(l.used) }, { key: 'max_units', label: 'Kapazität', align: 'right', render: (l) => (l.max_units ? num(l.max_units) : '∞') },
        { key: 'fill', label: 'Füllgrad', render: (l) => l.max_units ? (
          <div className="h-2 w-32 rounded bg-slate-100"><div className={`h-2 rounded ${l.used / l.max_units > 0.85 ? 'bg-red-500' : 'bg-brand-500'}`} style={{ width: `${Math.min(100, (100 * l.used) / l.max_units)}%` }} /></div>) : '–' },
      ]} /></div>
      {loc && (
        <Modal title="Neuer Lagerplatz" onClose={() => setLoc(null)}>
          <ErrorBox error={save.error} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Lager"><select className="input" value={loc.warehouseId} onChange={(e) => setLoc({ ...loc, warehouseId: e.target.value })}>{warehouses?.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></Field>
            <Field label="Platz-Code"><input className="input font-mono" placeholder="A-05" value={loc.code} onChange={(e) => setLoc({ ...loc, code: e.target.value })} /></Field>
            <Field label="Zone"><select className="input" value={loc.zone} onChange={(e) => setLoc({ ...loc, zone: e.target.value })}>{['receiving', 'storage', 'picking', 'shipping', 'cold', 'quarantine'].map((z) => <option key={z}>{z}</option>)}</select></Field>
            <Field label="Max. Einheiten"><input className="input" type="number" min="1" value={loc.maxUnits} onChange={(e) => setLoc({ ...loc, maxUnits: e.target.value })} /></Field>
          </div>
          <div className="mt-5 flex justify-end"><button className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Speichern</button></div>
        </Modal>)}
    </>
  );
}

export function Inbound() {
  const { t } = useI18n();
  const { data } = useQuery({ queryKey: ['inbound'], queryFn: () => api<any[]>('/inbound', { query: { limit: 200 } }) });
  return (
    <>
      <PageHeader title={t('inbound')} subtitle="Nachrichten, die Apache NiFi an /api/ingest geliefert hat (ASN, Inventur, Sensoren)" />
      <div className="card p-0"><Table rows={data} cols={[
        { key: 'received_at', label: 'Empfangen', render: (m) => dateTime(m.received_at) }, { key: 'external_id', label: 'Externe ID', render: (m) => <span className="font-mono text-xs">{m.external_id}</span> },
        { key: 'kind', label: 'Art', render: (m) => <Badge tone="blue">{m.kind}</Badge> }, { key: 'source', label: 'Quelle' }, { key: 'line_count', label: 'Zeilen', align: 'right' },
        { key: 'status', label: 'Status', render: (m) => <Badge>{m.status}</Badge> }, { key: 'error', label: 'Fehler', className: 'text-red-700' },
      ]} /></div>
    </>
  );
}

export function Audit() {
  const { t } = useI18n();
  const [action, setAction] = useState('');
  const { data } = useQuery({ queryKey: ['audit', action], queryFn: () => api<any[]>('/audit', { query: { action, limit: 300 } }) });
  return (
    <>
      <PageHeader title={t('audit')} subtitle="Gespeichert in MongoDB · personenbezogene Daten werden nach Ablauf der Frist pseudonymisiert">
        <select className="input w-auto" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Alle Aktionen</option>{['auth', 'movement', 'sales_order', 'purchase_order', 'product', 'user', 'gdpr', 'alert'].map((a) => <option key={a} value={a}>{a}.*</option>)}</select>
      </PageHeader>
      <div className="card p-0"><Table rows={data} rowKey={(e) => e.at + e.action + (e.entityId ?? '')} cols={[
        { key: 'at', label: 'Zeit', render: (e) => dateTime(e.at) }, { key: 'username', label: 'Benutzer', render: (e) => e.username ?? '–' },
        { key: 'action', label: 'Aktion', render: (e) => <span className="font-mono text-xs">{e.action}</span> }, { key: 'entity', label: 'Objekt', render: (e) => (e.entity ? `${e.entity} #${e.entityId}` : '–') },
        { key: 'details', label: 'Details', render: (e) => <code className="block max-w-md truncate text-xs text-slate-500">{e.details ? JSON.stringify(e.details) : ''}</code> },
        { key: 'ip', label: 'IP', render: (e) => e.ip ?? '–' },
      ]} /></div>
    </>
  );
}

export function Users() {
  const { t } = useI18n();
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['users'], queryFn: () => api<any[]>('/users') });
  const [f, setF] = useState<null | { username: string; displayName: string; email: string; role: string; password: string }>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['users'] });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: number; body: unknown }) => api(`/users/${id}`, { method: 'PATCH', body }), onSuccess: done });
  const erase = useMutation({ mutationFn: (id: number) => api(`/users/${id}/erase`, { body: {} }), onSuccess: done });
  const create = useMutation({ mutationFn: () => api('/users', { body: { ...f, email: f!.email || null } }), onSuccess: () => { done(); setF(null); } });
  return (
    <>
      <PageHeader title={t('users')} subtitle="LDAP-/AD-Benutzer werden bei der ersten Anmeldung angelegt; die Rolle kommt aus der Gruppenmitgliedschaft.">
        <button className="btn btn-primary" onClick={() => setF({ username: '', displayName: '', email: '', role: 'operator', password: '' })}>+ Lokaler Benutzer</button>
      </PageHeader>
      <ErrorBox error={patch.error || erase.error} />
      <div className="card p-0"><Table rows={data} cols={[
        { key: 'username', label: 'Benutzer', render: (u) => <b>{u.username}</b> }, { key: 'display_name', label: 'Name' }, { key: 'email', label: 'E-Mail' },
        { key: 'source', label: 'Quelle', render: (u) => <Badge tone={u.source === 'ldap' ? 'violet' : 'slate'}>{u.source === 'ldap' ? 'LDAP/AD' : 'lokal'}</Badge> },
        { key: 'role', label: 'Rolle', render: (u) => u.source === 'local' && !u.anonymized_at && u.id !== me?.id ? (
          <select className="input w-32 py-0.5" value={u.role} onChange={(e) => patch.mutate({ id: u.id, body: { role: e.target.value } })}>{['viewer', 'operator', 'manager', 'admin'].map((r) => <option key={r}>{r}</option>)}</select>) : <Badge>{u.role}</Badge> },
        { key: 'last_login_at', label: 'Letzte Anmeldung', render: (u) => dateTime(u.last_login_at) },
        { key: 'active', label: 'Status', render: (u) => (u.anonymized_at ? <Badge tone="slate">gelöscht</Badge> : u.active ? <Badge tone="green">aktiv</Badge> : <Badge tone="amber">gesperrt</Badge>) },
        { key: 'actions', label: '', render: (u) => u.id !== me?.id && !u.anonymized_at && (
          <span className="flex gap-1">
            <button className="btn py-0.5 text-xs" onClick={() => patch.mutate({ id: u.id, body: { active: !u.active } })}>{u.active ? 'Sperren' : 'Entsperren'}</button>
            <button className="btn btn-danger py-0.5 text-xs" onClick={() => confirm(`Personenbezogene Daten von ${u.username} löschen (Art. 17 DSGVO)? Buchungen bleiben pseudonymisiert erhalten.`) && erase.mutate(u.id)}>DSGVO-Löschung</button>
          </span>) },
      ]} /></div>
      {f && (
        <Modal title="Lokaler Benutzer" onClose={() => setF(null)}>
          <ErrorBox error={create.error} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Benutzername"><input className="input" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
            <Field label="Name"><input className="input" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></Field>
            <Field label="E-Mail"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Rolle"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{['viewer', 'operator', 'manager', 'admin'].map((r) => <option key={r}>{r}</option>)}</select></Field>
            <Field label="Passwort (min. 10 Zeichen)" className="col-span-2"><input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          </div>
          <div className="mt-5 flex justify-end"><button className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>Anlegen</button></div>
        </Modal>)}
    </>
  );
}

export function Privacy() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [msg, setMsg] = useState('');
  const download = async () => {
    const data = await api('/privacy/my-data');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `lagerpuls-meine-daten-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  const retention = async () => setMsg(`${(await api('/privacy/retention', { body: {} })).pseudonymised} Protokolleinträge pseudonymisiert.`);
  return (
    <>
      <PageHeader title={t('privacy')} subtitle="Datenschutz nach DSGVO" />
      <div className="grid max-w-4xl gap-4">
        <section className="card">
          <h2 className="mb-1 font-semibold">Ihre Daten (Art. 15 & 20 DSGVO)</h2>
          <p className="mb-3 text-sm text-slate-600">Laden Sie alle zu Ihrer Person gespeicherten Daten herunter: Profil, Ihre Lagerbuchungen und Protokolleinträge, als maschinenlesbares JSON.</p>
          <button className="btn btn-primary" onClick={download}>⬇ Meine Daten herunterladen</button>
        </section>
        <section className="card text-sm text-slate-600">
          <h2 className="mb-2 font-semibold text-slate-900">Was wird gespeichert und wie lange?</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li><b>Benutzerkonto</b> (Name, E-Mail, Rolle): solange Sie Zugriff benötigen. Bei LDAP/AD wird das Passwort nie gespeichert.</li>
            <li><b>Lagerbuchungen</b>: 10 Jahre (handels- und steuerrechtliche Aufbewahrung, § 257 HGB / § 147 AO). Nach einer Löschung bleibt nur eine neutrale Kennung.</li>
            <li><b>Protokoll</b> (Anmeldungen, Änderungen, IP-Adresse): Name und IP werden nach der eingestellten Frist pseudonymisiert.</li>
            <li><b>Sensordaten</b> enthalten keine personenbezogenen Daten und werden von MongoDB automatisch gelöscht (TTL-Index).</li>
          </ul>
        </section>
        {can('admin') && (
          <section className="card">
            <h2 className="mb-1 font-semibold">Aufbewahrungsfrist anwenden</h2>
            <p className="mb-3 text-sm text-slate-600">Läuft täglich automatisch. Hier manuell auslösen.</p>
            <button className="btn" onClick={retention}>Jetzt ausführen</button> {msg && <span className="ml-2 text-sm text-emerald-700">{msg}</span>}
          </section>)}
      </div>
    </>
  );
}
