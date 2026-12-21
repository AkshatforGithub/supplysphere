import net from "node:net";
import pg from "pg";

// On some networks the IPv6 attempt to Neon hangs; fall back to IPv4 quickly.
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

pg.types.setTypeParser(1700, (v) => Number(v)); // numeric -> number (quantities are 4 dp)
pg.types.setTypeParser(20, (v) => Number(v)); // bigint cents -> number
pg.types.setTypeParser(1082, (v) => v); // date stays 'YYYY-MM-DD'

const g = globalThis as unknown as { __pool?: pg.Pool };

export const pool =
  g.__pool ??
  (g.__pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 8,
    idleTimeoutMillis: 20_000,
  }));

export type Db = pg.Pool | pg.PoolClient;

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}

export async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T | null> {
  const rows = await q<T>(sql, params, db);
  return rows[0] ?? null;
}

const RETRYABLE = new Set(["40001", "40P01"]); // serialization failure, deadlock

/** Run fn in a transaction; retried a few times on deadlock/serialization failures. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const out = await fn(c);
      await c.query("COMMIT");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      const code = (e as { code?: string }).code;
      if (code && RETRYABLE.has(code) && attempt < 4) continue;
      throw e;
    } finally {
      c.release();
    }
  }
}

export async function nextNo(c: Db, prefix: string): Promise<string> {
  const r = await one<{ n: number }>("SELECT nextval('doc_no_seq') AS n", [], c);
  return `${prefix}-${r!.n}`;
}
