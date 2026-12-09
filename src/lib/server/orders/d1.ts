// Orders in Cloudflare D1 (live backend). Tables: migrations/0005_orders.sql.
import { CLOSED_STATUSES, type Order, type OrderEvent } from '../../orders';
import { closedAtFor, newToken, nowIso, type FileSlot, type NewEvent, type NewOrder, type OrderListQuery, type OrderPatch, type OrderStore } from './types';

// The few D1 methods used here, typed by hand (the site avoids Workers'
// global types because they clash with the DOM types).
type Stmt = {
  bind(...values: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};
type DB = { prepare(sql: string): Stmt; batch(statements: Stmt[]): Promise<unknown[]> };

const COLUMNS = [
  'id', 'number', 'token', 'channel', 'status', 'payment_status', 'name', 'phone', 'email', 'address', 'city', 'state', 'pincode', 'note',
  'subtotal', 'discount', 'shipping', 'total', 'deal_code', 'courier', 'tracking_no', 'tracking_url', 'admin_notes', 'data',
  'created_at', 'updated_at', 'closed_at', 'files_deleted_at',
] as const;

function toOrder(row: Record<string, unknown> | null): Order | null {
  if (!row) return null;
  let data: Order['data'];
  try {
    data = JSON.parse(String(row.data));
  } catch {
    data = { items: [], files_expected: [] };
  }
  return { ...(row as unknown as Order), data };
}

const toEvent = (r: Record<string, unknown>): OrderEvent => ({ ...(r as unknown as OrderEvent), public: !!r.public });

function insertEvent(db: DB, orderId: string, e: NewEvent, at = nowIso()): Stmt {
  return db
    .prepare('INSERT INTO order_events (order_id, at, kind, status, text, by, public) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(orderId, at, e.kind, e.status, e.text, e.by, e.public ? 1 : 0);
}

export function d1Orders(binding: unknown): OrderStore {
  const db = binding as DB;
  const byId = (id: string) => db.prepare('SELECT * FROM orders WHERE id = ?1').bind(id).first().then(toOrder);

  return {
    async create(o: NewOrder, firstEvent: NewEvent) {
      // Atomic counter, so two orders at the same moment never share a number.
      const seq = await db.prepare(`UPDATE counters SET value = value + 1 WHERE name = 'order' RETURNING value`).first<{ value: number }>();
      if (!seq) throw new Error('Order counter missing: run the D1 migrations');
      const at = nowIso();
      const order: Order = {
        ...o,
        id: crypto.randomUUID(),
        number: `FRM-${seq.value}`,
        token: newToken(),
        status: 'new',
        payment_status: 'unpaid',
        courier: '',
        tracking_no: '',
        tracking_url: '',
        admin_notes: '',
        created_at: at,
        updated_at: at,
        closed_at: null,
        files_deleted_at: null,
      };
      const values = COLUMNS.map((c) => (c === 'data' ? JSON.stringify(order.data) : order[c]));
      await db.batch([
        db.prepare(`INSERT INTO orders (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((_, i) => `?${i + 1}`).join(', ')})`).bind(...values),
        insertEvent(db, order.id, firstEvent, at),
      ]);
      return order;
    },

    get: byId,

    byNumber: (number) => db.prepare('SELECT * FROM orders WHERE number = ?1').bind(number).first().then(toOrder),

    async byEmail(email: string, limit = 100) {
      if (!email) return [];
      const r = await db.prepare('SELECT * FROM orders WHERE email = ?1 ORDER BY created_at DESC LIMIT ?2').bind(email, limit).all();
      return r.results.map((row) => toOrder(row)!);
    },

    async list({ status = 'active', q = '', limit = 200 }: OrderListQuery) {
      const where: string[] = [];
      const args: unknown[] = [];
      if (status === 'active') where.push(`status NOT IN (${CLOSED_STATUSES.map((s) => `'${s}'`).join(', ')})`);
      else if (status !== 'all') {
        args.push(status);
        where.push(`status = ?${args.length}`);
      }
      const term = q.trim();
      if (term) {
        args.push(`%${term.replace(/[%_]/g, '')}%`);
        const n = args.length;
        args.push(`%${term.replace(/\D/g, '') || '\u0000'}%`);
        where.push(`(number LIKE ?${n} OR name LIKE ?${n} OR phone LIKE ?${n + 1})`);
      }
      args.push(Math.min(500, Math.max(1, limit)));
      const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?${args.length}`;
      const [rows, counts] = await Promise.all([
        db.prepare(sql).bind(...args).all(),
        db.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status').all<{ status: string; n: number }>(),
      ]);
      return {
        orders: rows.results.map((r) => toOrder(r)!),
        counts: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
      };
    },

    async update(id: string, patch: OrderPatch, events: NewEvent[]) {
      const current = await byId(id);
      if (!current) return null;
      const sets: string[] = [];
      const args: unknown[] = [];
      const set = (col: string, v: unknown) => {
        args.push(v);
        sets.push(`${col} = ?${args.length}`);
      };
      for (const k of ['status', 'payment_status', 'courier', 'tracking_no', 'tracking_url', 'admin_notes'] as const) {
        if (patch[k] !== undefined) set(k, patch[k]);
      }
      if (patch.status) set('closed_at', closedAtFor(patch.status, current.closed_at));
      const at = nowIso();
      set('updated_at', at);
      args.push(id);
      await db.batch([
        db.prepare(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?${args.length}`).bind(...args),
        ...events.map((e) => insertEvent(db, id, e, at)),
      ]);
      return byId(id);
    },

    async recordFile(id: string, slot: FileSlot, fileName: string) {
      // json_set changes just this one field, so uploads never overwrite each other.
      const item = Math.trunc(slot.item);
      const path = slot.photo === undefined ? `$.items[${item}].print` : `$.items[${item}].photos[${Math.trunc(slot.photo)}].file`;
      await db.prepare(`UPDATE orders SET data = json_set(data, ?1, ?2), updated_at = ?3 WHERE id = ?4`).bind(path, fileName, nowIso(), id).run();
    },

    async events(id: string, onlyPublic = false) {
      const r = await db
        .prepare(`SELECT * FROM order_events WHERE order_id = ?1 ${onlyPublic ? 'AND public = 1' : ''} ORDER BY id`)
        .bind(id)
        .all();
      return r.results.map(toEvent);
    },

    async addEvent(id: string, e: NewEvent) {
      await insertEvent(db, id, e).run();
    },

    async dueForCleanup(beforeIso: string) {
      const r = await db
        .prepare('SELECT * FROM orders WHERE files_deleted_at IS NULL AND closed_at IS NOT NULL AND closed_at < ?1 LIMIT 100')
        .bind(beforeIso)
        .all();
      return r.results.map((row) => toOrder(row)!);
    },

    async markFilesDeleted(id: string) {
      await db.prepare('UPDATE orders SET files_deleted_at = ?1 WHERE id = ?2').bind(nowIso(), id).run();
    },
  };
}
