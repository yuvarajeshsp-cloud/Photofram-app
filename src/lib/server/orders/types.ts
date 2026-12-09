// What both order backends (Cloudflare D1 today, Supabase later) must do.
// The site Worker and the admin Worker only talk to these interfaces, so the
// switch is one setting (ORDERS_BACKEND / ORDER_FILES_BACKEND), not a rewrite.
import type { Order, OrderData, OrderEvent, OrderStatus, PaymentStatus } from '../../orders';

/** Fields the checkout API fills in; the store adds id, number, token and dates. */
export type NewOrder = Pick<
  Order,
  'channel' | 'name' | 'phone' | 'email' | 'address' | 'city' | 'state' | 'pincode' | 'note' | 'subtotal' | 'discount' | 'shipping' | 'total' | 'deal_code' | 'data'
>;

export interface OrderPatch {
  status?: OrderStatus;
  payment_status?: PaymentStatus;
  courier?: string;
  tracking_no?: string;
  tracking_url?: string;
  admin_notes?: string;
}

export type NewEvent = Pick<OrderEvent, 'kind' | 'status' | 'text' | 'by' | 'public'>;

export interface OrderListQuery {
  /** A status, "active" (not delivered or cancelled) or "all". */
  status?: string;
  /** Matches order number, name or phone. */
  q?: string;
  limit?: number;
}

/** Where an uploaded file goes inside an order's data. */
export type FileSlot = { item: number; photo?: number };

export interface OrderStore {
  create(order: NewOrder, firstEvent: NewEvent): Promise<Order>;
  get(id: string): Promise<Order | null>;
  byNumber(number: string): Promise<Order | null>;
  /** A customer's orders (by the email on the order), newest first. */
  byEmail(email: string, limit?: number): Promise<Order[]>;
  list(query: OrderListQuery): Promise<{ orders: Order[]; counts: Record<string, number> }>;
  /** Applies the changes and records the events in one go. */
  update(id: string, patch: OrderPatch, events: NewEvent[]): Promise<Order | null>;
  /** Records an uploaded file name (print file or one photo) without overwriting other uploads. */
  recordFile(id: string, slot: FileSlot, fileName: string): Promise<void>;
  events(id: string, onlyPublic?: boolean): Promise<OrderEvent[]>;
  addEvent(id: string, event: NewEvent): Promise<void>;
  /** Finished orders (delivered / cancelled before `beforeIso`) whose files are still stored. */
  dueForCleanup(beforeIso: string): Promise<Order[]>;
  markFilesDeleted(id: string): Promise<void>;
}

export interface StoredFile {
  body: ReadableStream;
  type: string;
  size: number;
}

export interface FileStore {
  put(key: string, body: ArrayBuffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  /** Deletes every file under `prefix`; returns how many. */
  deletePrefix(prefix: string): Promise<number>;
}

/** Bindings and settings the order code reads (both Workers). */
export interface OrdersEnv {
  DB: unknown;
  ORDER_FILES?: unknown;
  /** "d1" (default) or "supabase". */
  ORDERS_BACKEND?: string;
  /** "r2" (default) or "supabase". */
  ORDER_FILES_BACKEND?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export const orderFileKey = (orderId: string, fileName: string) => `orders/${orderId}/${fileName}`;
export const orderFilePrefix = (orderId: string) => `orders/${orderId}/`;

export const nowIso = () => new Date().toISOString();

/** Builds a closed_at value for a status change. */
export const closedAtFor = (status: OrderStatus, current: string | null): string | null =>
  status === 'delivered' || status === 'cancelled' ? current ?? nowIso() : null;

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Same-length comparison that doesn't stop at the first different character. */
export function sameToken(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type { Order, OrderData, OrderEvent };
