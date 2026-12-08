// Admin API for orders (/api/admin/orders/…) and the daily clean-up that
// deletes an order's photos 30 days after it is delivered or cancelled.
// Storage goes through src/lib/server/orders, so it follows ORDERS_BACKEND /
// ORDER_FILES_BACKEND (D1 + R2 today, Supabase later).
import {
  PAYMENT_LABEL,
  PHOTO_RETENTION_DAYS,
  STATUS_LABEL,
  filesProgress,
  isPaymentStatus,
  isStatus,
  type Order,
} from '../../src/lib/orders';
import { orderFileKey, orderFilePrefix, orderFiles, orderStore, type NewEvent, type OrderPatch, type OrdersEnv } from '../../src/lib/server/orders';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
const ID_RE = /^[0-9a-f-]{36}$/;
const FILE_RE = /^(print|photo-\d{1,2})\.(jpg|png|webp|heic|heif|avif)$/;

function summary(o: Order) {
  const item = o.data.items[0];
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    payment_status: o.payment_status,
    channel: o.channel,
    name: o.name,
    phone: o.phone,
    city: o.city,
    total: o.total,
    created_at: o.created_at,
    item: item ? `${item.name} · ${item.size} · ${item.finish_label}` : '',
    files: filesProgress(o),
    files_deleted: !!o.files_deleted_at,
  };
}

export async function ordersApi(request: Request, env: OrdersEnv, parts: string[], email: string): Promise<Response> {
  const store = orderStore(env);
  const method = request.method;
  const [id, sub, name] = parts;

  if (!id && method === 'GET') {
    const url = new URL(request.url);
    const { orders, counts } = await store.list({ status: url.searchParams.get('status') || 'active', q: clip(url.searchParams.get('q'), 60) });
    return json(200, { orders: orders.map(summary), counts });
  }
  if (!id || !ID_RE.test(id)) return json(404, { error: 'Order not found' });

  if (!sub && method === 'GET') {
    const order = await store.get(id);
    if (!order) return json(404, { error: 'Order not found' });
    return json(200, { order, events: await store.events(id) });
  }

  if (sub === 'files' && name && method === 'GET') {
    if (!FILE_RE.test(name)) return json(404, { error: 'File not found' });
    const order = await store.get(id);
    if (!order) return json(404, { error: 'Order not found' });
    const file = await orderFiles(env).get(orderFileKey(order.id, name));
    if (!file) return json(404, { error: 'This file is not stored (not uploaded, or deleted after delivery).' });
    const download = new URL(request.url).searchParams.has('download');
    return new Response(file.body, {
      headers: {
        'Content-Type': file.type,
        'Content-Length': String(file.size),
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        ...(download ? { 'Content-Disposition': `attachment; filename="${order.number}-${name}"` } : {}),
      },
    });
  }

  if (!sub && method === 'PATCH') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return json(400, { error: 'Invalid request' });
    const current = await store.get(id);
    if (!current) return json(404, { error: 'Order not found' });

    const patch: OrderPatch = {};
    const events: NewEvent[] = [];
    const note = clip(body.note, 500);
    const notePublic = body.note_public === true;

    if (body.status !== undefined && body.status !== current.status) {
      if (!isStatus(body.status)) return json(422, { error: 'Unknown status' });
      patch.status = body.status;
      events.push({ kind: 'status', status: body.status, text: STATUS_LABEL[body.status] + (note && notePublic ? `: ${note}` : ''), by: email, public: true });
    }
    if (body.payment_status !== undefined && body.payment_status !== current.payment_status) {
      if (!isPaymentStatus(body.payment_status)) return json(422, { error: 'Unknown payment status' });
      patch.payment_status = body.payment_status;
      const text = body.payment_status === 'paid' ? 'Payment received' : body.payment_status === 'refunded' ? 'Payment refunded' : `Payment marked ${PAYMENT_LABEL[body.payment_status].toLowerCase()}`;
      events.push({ kind: 'payment', status: '', text, by: email, public: body.payment_status !== 'unpaid' });
    }
    for (const k of ['courier', 'tracking_no', 'tracking_url'] as const) {
      if (body[k] !== undefined) patch[k] = clip(body[k], k === 'tracking_url' ? 400 : 80);
    }
    if (patch.tracking_url && !/^https?:\/\/\S+$/i.test(patch.tracking_url)) return json(422, { error: 'The tracking link must start with https://' });
    const shippingChanged = (['courier', 'tracking_no', 'tracking_url'] as const).some((k) => patch[k] !== undefined && patch[k] !== current[k]);
    if (shippingChanged) {
      const courier = patch.courier ?? current.courier;
      const no = patch.tracking_no ?? current.tracking_no;
      events.push({ kind: 'shipping', status: '', text: `Courier: ${[courier, no && `tracking no. ${no}`].filter(Boolean).join(', ') || 'removed'}`, by: email, public: !!(courier || no) });
    }
    if (body.admin_notes !== undefined) patch.admin_notes = clip(body.admin_notes, 4000);
    // A note without a status change: an update for the customer, or a private note.
    if (note && !patch.status) events.push({ kind: 'note', status: '', text: note, by: email, public: notePublic });

    if (!Object.keys(patch).length && !events.length) return json(200, { order: current, events: await store.events(id) });
    const order = await store.update(id, patch, events);
    return json(200, { order, events: await store.events(id) });
  }

  return json(404, { error: 'Not found' });
}

/** Daily: delete photos of orders delivered or cancelled more than 30 days ago. */
export async function cleanUpOrderFiles(env: OrdersEnv): Promise<number> {
  const store = orderStore(env);
  const files = orderFiles(env);
  const before = new Date(Date.now() - PHOTO_RETENTION_DAYS * 864e5).toISOString();
  let done = 0;
  for (const order of await store.dueForCleanup(before)) {
    const n = await files.deletePrefix(orderFilePrefix(order.id));
    await store.markFilesDeleted(order.id);
    await store.addEvent(order.id, {
      kind: 'files',
      status: '',
      text: `Photos deleted (${PHOTO_RETENTION_DAYS} days after the order closed${n ? `, ${n} files` : ''})`,
      by: 'system',
      public: true,
    });
    done++;
  }
  return done;
}
