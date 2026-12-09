import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4100),
  DATABASE_URL: z.string().default('postgres://lagerpuls:lagerpuls@localhost:5432/lagerpuls'),
  /** Optional: without it, audit events & telemetry use an in-memory store (dev/test only). */
  MONGO_URL: z.string().optional(),
  MONGO_DB: z.string().default('lagerpuls'),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  JWT_TTL: z.string().default('8h'),
  /** Optional LDAP / Active Directory. Without it only local accounts can sign in. */
  LDAP_URL: z.string().optional(),
  LDAP_BIND_DN: z.string().optional(),
  LDAP_BIND_PASSWORD: z.string().optional(),
  LDAP_BASE_DN: z.string().default('dc=lagerpuls,dc=local'),
  /** `(uid={{username}})` for OpenLDAP, `(sAMAccountName={{username}})` for Active Directory */
  LDAP_USER_FILTER: z.string().default('(uid={{username}})'),
  /** Map directory groups to app roles, highest first: "cn=wh-admins,...=admin;cn=wh-managers,...=manager" */
  LDAP_GROUP_ROLES: z.string().default(''),
  /** Shared secret NiFi sends in X-Api-Key when posting to /api/ingest */
  NIFI_API_KEY: z.string().default('dev-nifi-key'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  /** GDPR: personal data in audit events older than this is pseudonymised. */
  AUDIT_RETENTION_DAYS: z.coerce.number().default(365),
  TELEMETRY_RETENTION_DAYS: z.coerce.number().default(90),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cfg = schema.parse(env);
  if (cfg.NODE_ENV === 'production') {
    if (cfg.JWT_SECRET.startsWith('dev-only')) throw new Error('JWT_SECRET must be set in production');
    if (cfg.NIFI_API_KEY === 'dev-nifi-key') throw new Error('NIFI_API_KEY must be set in production');
    if (!cfg.MONGO_URL) throw new Error('MONGO_URL must be set in production');
  }
  return cfg;
}
