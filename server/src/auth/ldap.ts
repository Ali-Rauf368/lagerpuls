import { Client } from 'ldapts';
import type { Config } from '../config.js';
import type { Role } from './roles.js';

export interface DirectoryUser { username: string; displayName: string; email: string | null; role: Role | null; groups: string[] }

/** LDAP-safe escaping of a filter value (RFC 4515). */
export const escapeFilter = (s: string) => s.replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));

/** "cn=wh-admins,ou=groups,dc=x=admin;cn=..=manager" → ordered [dn, role] pairs (first match wins). */
export function parseGroupRoles(spec: string): Array<[string, Role]> {
  return spec.split(';').map((s) => s.trim()).filter(Boolean).map((pair) => {
    const i = pair.lastIndexOf('=');
    return [pair.slice(0, i).trim().toLowerCase(), pair.slice(i + 1).trim() as Role];
  });
}

export function roleFromGroups(groups: string[], mapping: Array<[string, Role]>): Role | null {
  const have = new Set(groups.map((g) => g.toLowerCase()));
  return mapping.find(([dn]) => have.has(dn))?.[1] ?? null;
}

/**
 * Works with OpenLDAP (groupOfNames / member) and Active Directory (memberOf, sAMAccountName).
 * 1. bind with the service account, 2. find the user's DN, 3. bind as the user to check the password,
 * 4. collect group DNs and map them to an application role.
 */
export async function ldapAuthenticate(cfg: Config, username: string, password: string): Promise<DirectoryUser | null> {
  if (!cfg.LDAP_URL || !password) return null;
  const client = new Client({ url: cfg.LDAP_URL, timeout: 5000, connectTimeout: 5000 });
  try {
    if (cfg.LDAP_BIND_DN) await client.bind(cfg.LDAP_BIND_DN, cfg.LDAP_BIND_PASSWORD ?? '');
    const filter = cfg.LDAP_USER_FILTER.replace(/\{\{username\}\}/g, escapeFilter(username));
    const { searchEntries } = await client.search(cfg.LDAP_BASE_DN, { scope: 'sub', filter, attributes: ['dn', 'cn', 'displayName', 'mail', 'memberOf'], sizeLimit: 2 });
    if (searchEntries.length !== 1) return null;
    const entry = searchEntries[0];

    const userClient = new Client({ url: cfg.LDAP_URL, timeout: 5000, connectTimeout: 5000 });
    try { await userClient.bind(entry.dn, password); } catch { return null; } finally { await userClient.unbind().catch(() => {}); }

    const list = (v: unknown) => (v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
    let groups = list(entry.memberOf);
    if (!groups.length) {
      const g = await client.search(cfg.LDAP_BASE_DN, { scope: 'sub', filter: `(|(member=${escapeFilter(entry.dn)})(uniqueMember=${escapeFilter(entry.dn)}))`, attributes: ['dn'] });
      groups = g.searchEntries.map((x) => x.dn);
    }
    const str = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : v == null ? '' : String(v));
    return {
      username,
      displayName: str(entry.displayName) || str(entry.cn) || username,
      email: str(entry.mail) || null,
      role: roleFromGroups(groups, parseGroupRoles(cfg.LDAP_GROUP_ROLES)),
      groups,
    };
  } finally {
    await client.unbind().catch(() => {});
  }
}
