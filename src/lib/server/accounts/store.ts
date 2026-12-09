// Customer accounts storage: Cloudflare D1 today (migrations/0006_customers.sql),
// Supabase when ORDERS_BACKEND is "supabase" (supabase/migrations/*_framore_customers.sql).
// Both behind one interface, like the orders store.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Customer, CustomerData } from '../../account';
import type { OrdersEnv } from '../orders/types';

export interface LoginCode {
  email: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  sent_at: string;
  window_start: string;
  sends: number;
}

export interface CustomerPatch {
  name?: string;
  phone?: string;
  data?: CustomerData;
}

export interface AccountStore {
  getCode(email: string): Promise<LoginCode | null>;
  putCode(code: LoginCode): Promise<void>;
  addAttempt(email: string): Promise<void>;
  deleteCode(email: string): Promise<void>;
  byEmail(email: string): Promise<Customer | null>;
  create(c: { email: string; name: string; phone: string }): Promise<Customer>;
  update(id: string, patch: CustomerPatch): Promise<Customer | null>;
  touchLogin(id: string): Promise<void>;
  createSession(tokenHash: string, customerId: string, expiresAt: string): Promise<void>;
  /** The customer for a live (unexpired) session, else null. */
  sessionCustomer(tokenHash: string): Promise<Customer | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Removes expired sessions and login codes. */
  deleteExpired(nowIso: string): Promise<void>;
}

const now = () => new Date().toISOString();

function parseData(v: unknown): CustomerData {
  if (v && typeof v === 'object') return v as CustomerData;
  try {
    return JSON.parse(String(v ?? '{}')) as CustomerData;
  } catch {
    return {};
  }
}
const toCustomer = (r: Record<string, unknown> | null): Customer | null => (r ? ({ ...(r as unknown as Customer), data: parseData(r.data) }) : null);

// ---------- D1 ----------

type Stmt = {
  bind(...v: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
};
type DB = { prepare(sql: string): Stmt; batch(s: Stmt[]): Promise<unknown[]> };

function d1Accounts(binding: unknown): AccountStore {
  const db = binding as DB;
  const byId = (id: string) => db.prepare('SELECT * FROM customers WHERE id = ?1').bind(id).first().then(toCustomer);
  return {
    getCode: (email) => db.prepare('SELECT * FROM login_codes WHERE email = ?1').bind(email).first<LoginCode>(),
    async putCode(c) {
      await db
        .prepare(
          `INSERT INTO login_codes (email, code_hash, expires_at, attempts, sent_at, window_start, sends) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = excluded.attempts,
             sent_at = excluded.sent_at, window_start = excluded.window_start, sends = excluded.sends`,
        )
        .bind(c.email, c.code_hash, c.expires_at, c.attempts, c.sent_at, c.window_start, c.sends)
        .run();
    },
    async addAttempt(email) {
      await db.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?1').bind(email).run();
    },
    async deleteCode(email) {
      await db.prepare('DELETE FROM login_codes WHERE email = ?1').bind(email).run();
    },
    byEmail: (email) => db.prepare('SELECT * FROM customers WHERE email = ?1').bind(email).first().then(toCustomer),
    async create({ email, name, phone }) {
      const at = now();
      const id = crypto.randomUUID();
      // INSERT OR IGNORE: two sign-ins at once for a new email end up with one row.
      await db
        .prepare(`INSERT OR IGNORE INTO customers (id, email, name, phone, data, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, '{}', ?5, ?5)`)
        .bind(id, email, name, phone, at)
        .run();
      return (await db.prepare('SELECT * FROM customers WHERE email = ?1').bind(email).first().then(toCustomer))!;
    },
    async update(id, patch) {
      const sets: string[] = [];
      const args: unknown[] = [];
      for (const k of ['name', 'phone'] as const) {
        if (patch[k] !== undefined) {
          args.push(patch[k]);
          sets.push(`${k} = ?${args.length}`);
        }
      }
      if (patch.data !== undefined) {
        args.push(JSON.stringify(patch.data));
        sets.push(`data = ?${args.length}`);
      }
      args.push(now());
      sets.push(`updated_at = ?${args.length}`);
      args.push(id);
      await db.prepare(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?${args.length}`).bind(...args).run();
      return byId(id);
    },
    async touchLogin(id) {
      await db.prepare('UPDATE customers SET last_login_at = ?1 WHERE id = ?2').bind(now(), id).run();
    },
    async createSession(tokenHash, customerId, expiresAt) {
      await db.prepare('INSERT INTO sessions (token_hash, customer_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)').bind(tokenHash, customerId, now(), expiresAt).run();
    },
    sessionCustomer: (tokenHash) =>
      db
        .prepare('SELECT c.* FROM sessions s JOIN customers c ON c.id = s.customer_id WHERE s.token_hash = ?1 AND s.expires_at > ?2')
        .bind(tokenHash, now())
        .first()
        .then(toCustomer),
    async deleteSession(tokenHash) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(tokenHash).run();
    },
    async deleteExpired(nowIso) {
      await db.batch([
        db.prepare('DELETE FROM sessions WHERE expires_at < ?1').bind(nowIso),
        db.prepare('DELETE FROM login_codes WHERE expires_at < ?1').bind(nowIso),
      ]);
    },
  };
}

// ---------- Supabase (ready, not live) ----------

const clients = new WeakMap<object, SupabaseClient>();
function sb(env: OrdersEnv): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Supabase is selected but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set');
  let c = clients.get(env);
  if (!c) {
    c = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    clients.set(env, c);
  }
  return c;
}
function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(`Supabase: ${r.error.message}`);
  return r.data;
}

function supabaseAccounts(env: OrdersEnv): AccountStore {
  const db = () => sb(env);
  return {
    getCode: async (email) => check(await db().from('login_codes').select('*').eq('email', email).maybeSingle()) as LoginCode | null,
    async putCode(c) {
      check(await db().from('login_codes').upsert(c));
    },
    async addAttempt(email) {
      const row = check(await db().from('login_codes').select('attempts').eq('email', email).maybeSingle()) as { attempts: number } | null;
      if (row) check(await db().from('login_codes').update({ attempts: row.attempts + 1 }).eq('email', email));
    },
    async deleteCode(email) {
      check(await db().from('login_codes').delete().eq('email', email));
    },
    byEmail: async (email) => toCustomer(check(await db().from('customers').select('*').eq('email', email).maybeSingle())),
    async create({ email, name, phone }) {
      check(await db().from('customers').upsert({ email, name, phone }, { onConflict: 'email', ignoreDuplicates: true }));
      return toCustomer(check(await db().from('customers').select('*').eq('email', email).single()))!;
    },
    async update(id, patch) {
      check(await db().from('customers').update({ ...patch, updated_at: now() }).eq('id', id));
      return toCustomer(check(await db().from('customers').select('*').eq('id', id).maybeSingle()));
    },
    async touchLogin(id) {
      check(await db().from('customers').update({ last_login_at: now() }).eq('id', id));
    },
    async createSession(token_hash, customer_id, expires_at) {
      check(await db().from('sessions').insert({ token_hash, customer_id, expires_at }));
    },
    async sessionCustomer(tokenHash) {
      const row = check(await db().from('sessions').select('customer_id').eq('token_hash', tokenHash).gt('expires_at', now()).maybeSingle()) as { customer_id: string } | null;
      if (!row) return null;
      return toCustomer(check(await db().from('customers').select('*').eq('id', row.customer_id).maybeSingle()));
    },
    async deleteSession(tokenHash) {
      check(await db().from('sessions').delete().eq('token_hash', tokenHash));
    },
    async deleteExpired(nowIso) {
      check(await db().from('sessions').delete().lt('expires_at', nowIso));
      check(await db().from('login_codes').delete().lt('expires_at', nowIso));
    },
  };
}

/** Accounts follow the orders switch, so customers and their orders always live together. */
export const accountStore = (env: OrdersEnv): AccountStore => (env.ORDERS_BACKEND === 'supabase' ? supabaseAccounts(env) : d1Accounts(env.DB));
