import pg from 'pg';

// Return NUMERIC and BIGINT as JS numbers (values here stay far below 2^53).
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v); // DATE as 'YYYY-MM-DD'

export type Db = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = pg.Pool | pg.PoolClient;

export const createPool = (url: string) => new pg.Pool({ connectionString: url, max: 10 });

export async function tx<T>(pool: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

export const rows = async <T = Record<string, unknown>>(db: Queryable, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
export const one = async <T = Record<string, unknown>>(db: Queryable, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as T | undefined;
