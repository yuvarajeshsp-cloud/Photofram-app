// Orders in Supabase: READY BUT NOT LIVE. Used only when ORDERS_BACKEND is
// "supabase" (and ORDER_FILES_BACKEND "supabase" for the photo files). Tables
// and the private "order-files" bucket: supabase/migrations/*_framore_orders.sql.
// Both Workers talk to Supabase with the service role key (a Worker secret),
// never from the browser.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CLOSED_STATUSES, type Order, type OrderEvent } from '../../orders';
import { closedAtFor, newToken, nowIso, type FileSlot, type FileStore, type NewEvent, type NewOrder, type OrderListQuery, type OrderPatch, type OrderStore, type OrdersEnv } from './types';

const BUCKET = 'order-files';
const clients = new WeakMap<object, SupabaseClient>();

function client(env: OrdersEnv): SupabaseClient {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase is selected for orders but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set on this Worker');
  }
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

// Postgres has a seq column D1 doesn't; drop it so both backends return the same shape.
const toOrder = (row: Record<string, unknown> | null): Order | null => {
  if (!row) return null;
  const { seq: _seq, ...rest } = row;
  return rest as unknown as Order;
};

const eventRow = (orderId: string, e: NewEvent, at = nowIso()) => ({ order_id: orderId, at, ...e });

export function supabaseOrders(env: OrdersEnv): OrderStore {
  const db = () => client(env);
  const byId = async (id: string) => toOrder(check(await db().from('orders').select('*').eq('id', id).maybeSingle()));

  return {
    async create(o: NewOrder, firstEvent: NewEvent) {
      // The order number comes from the identity column (FRM-1001, …).
      const row = check(await db().from('orders').insert({ ...o, token: newToken() }).select('*').single());
      const order = toOrder(row)!;
      check(await db().from('order_events').insert(eventRow(order.id, firstEvent, order.created_at)));
      return order;
    },

    get: byId,

    byNumber: async (number) => toOrder(check(await db().from('orders').select('*').eq('number', number).maybeSingle())),

    async byEmail(email: string, limit = 100) {
      if (!email) return [];
      const rows = check(await db().from('orders').select('*').eq('email', email).order('created_at', { ascending: false }).limit(limit)) as Record<string, unknown>[];
      return rows.map((r) => toOrder(r)!);
    },

    async list({ status = 'active', q = '', limit = 200 }: OrderListQuery) {
      let query = db().from('orders').select('*').order('created_at', { ascending: false }).limit(Math.min(500, Math.max(1, limit)));
      if (status === 'active') query = query.not('status', 'in', `(${CLOSED_STATUSES.join(',')})`);
      else if (status !== 'all') query = query.eq('status', status);
      const term = q.trim().replace(/[%_,()]/g, '');
      if (term) {
        const digits = term.replace(/\D/g, '');
        query = query.or([`number.ilike.%${term}%`, `name.ilike.%${term}%`, ...(digits ? [`phone.ilike.%${digits}%`] : [])].join(','));
      }
      const rows = check(await query) as Record<string, unknown>[];
      // Small shop: counting in the Worker is fine; move to a SQL view if orders grow large.
      const all = check(await db().from('orders').select('status')) as { status: string }[];
      const counts: Record<string, number> = {};
      for (const r of all) counts[r.status] = (counts[r.status] ?? 0) + 1;
      return { orders: rows.map((r) => toOrder(r)!), counts };
    },

    async update(id: string, patch: OrderPatch, events: NewEvent[]) {
      const current = await byId(id);
      if (!current) return null;
      const at = nowIso();
      const changes: Record<string, unknown> = { ...patch, updated_at: at };
      if (patch.status) changes.closed_at = closedAtFor(patch.status, current.closed_at);
      check(await db().from('orders').update(changes).eq('id', id));
      if (events.length) check(await db().from('order_events').insert(events.map((e) => eventRow(id, e, at))));
      return byId(id);
    },

    async recordFile(id: string, slot: FileSlot, fileName: string) {
      // Read-modify-write: fine because the browser uploads one file at a time.
      // (Swap for a jsonb_set RPC if uploads ever run in parallel.)
      const order = await byId(id);
      if (!order) return;
      const item = order.data.items[slot.item];
      if (!item) return;
      if (slot.photo === undefined) item.print = fileName;
      else if (item.photos[slot.photo]) item.photos[slot.photo].file = fileName;
      check(await db().from('orders').update({ data: order.data, updated_at: nowIso() }).eq('id', id));
    },

    async events(id: string, onlyPublic = false) {
      let query = db().from('order_events').select('*').eq('order_id', id).order('id');
      if (onlyPublic) query = query.eq('public', true);
      return check(await query) as OrderEvent[];
    },

    async addEvent(id: string, e: NewEvent) {
      check(await db().from('order_events').insert(eventRow(id, e)));
    },

    async dueForCleanup(beforeIso: string) {
      const rows = check(
        await db().from('orders').select('*').is('files_deleted_at', null).not('closed_at', 'is', null).lt('closed_at', beforeIso).limit(100),
      ) as Record<string, unknown>[];
      return rows.map((r) => toOrder(r)!);
    },

    async markFilesDeleted(id: string) {
      check(await db().from('orders').update({ files_deleted_at: nowIso() }).eq('id', id));
    },
  };
}

/** Order photos in the private Supabase Storage bucket. */
export function supabaseFiles(env: OrdersEnv): FileStore {
  const bucket = () => client(env).storage.from(BUCKET);
  return {
    async put(key, body, contentType) {
      check(await bucket().upload(key, body, { contentType, upsert: true }));
    },
    async get(key) {
      const { data, error } = await bucket().download(key);
      if (error || !data) return null;
      return { body: data.stream(), type: data.type || 'application/octet-stream', size: data.size };
    },
    async deletePrefix(prefix) {
      const folder = prefix.replace(/\/$/, '');
      const files = check(await bucket().list(folder, { limit: 1000 })) ?? [];
      if (!files.length) return 0;
      check(await bucket().remove(files.map((f) => `${folder}/${f.name}`)));
      return files.length;
    },
  };
}
