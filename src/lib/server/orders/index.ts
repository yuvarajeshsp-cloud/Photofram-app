// Picks the order backend for this Worker. Today: D1 for orders and R2 for
// the photos. Setting ORDERS_BACKEND / ORDER_FILES_BACKEND to "supabase"
// (plus the Supabase secrets) moves them without touching the rest.
import { d1Orders } from './d1';
import { supabaseFiles, supabaseOrders } from './supabase';
import type { FileStore, OrderStore, OrdersEnv } from './types';

type Bucket = {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number; httpMetadata?: { contentType?: string } } | null>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
};

function r2Files(binding: unknown): FileStore {
  const bucket = binding as Bucket;
  if (!bucket) throw new Error('ORDER_FILES bucket is not bound to this Worker');
  return {
    async put(key, body, contentType) {
      await bucket.put(key, body, { httpMetadata: { contentType } });
    },
    async get(key) {
      const obj = await bucket.get(key);
      return obj ? { body: obj.body, size: obj.size, type: obj.httpMetadata?.contentType || 'application/octet-stream' } : null;
    },
    async deletePrefix(prefix) {
      let n = 0;
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, cursor });
        if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
        n += page.objects.length;
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return n;
    },
  };
}

export const orderStore = (env: OrdersEnv): OrderStore => (env.ORDERS_BACKEND === 'supabase' ? supabaseOrders(env) : d1Orders(env.DB));

export const orderFiles = (env: OrdersEnv): FileStore => (env.ORDER_FILES_BACKEND === 'supabase' ? supabaseFiles(env) : r2Files(env.ORDER_FILES));

export * from './types';
