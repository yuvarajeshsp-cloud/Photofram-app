// PUT: one file for a new order (the print file or one original photo), sent
// by the customer's browser right after checkout. Needs the order's secret
// token, only accepts the file names the order expects, and only for a day.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { fileSlotFor } from '../../../../../lib/server/orders/checkout';
import { orderFileKey, orderFiles, orderStore, sameToken } from '../../../../../lib/server/orders';
import { json } from '../../../../../lib/server/http';

const MAX_BYTES = 25 * 1024 * 1024;
const UPLOAD_WINDOW_MS = 24 * 3600 * 1000;
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
};

export const PUT: APIRoute = async ({ params, request, url }) => {
  const number = String(params.number ?? '');
  const name = String(params.name ?? '');
  if (!/^FRM-\d{1,9}$/.test(number)) return json(404, { error: 'Order not found' });
  const store = orderStore(env);
  const order = await store.byNumber(number);
  if (!order || !sameToken(url.searchParams.get('t') ?? '', order.token)) return json(404, { error: 'Order not found' });
  if (order.status === 'cancelled' || order.files_deleted_at || Date.now() - Date.parse(order.created_at) > UPLOAD_WINDOW_MS) {
    return json(409, { error: 'This order no longer takes uploads. Please send the photo on WhatsApp.' });
  }
  const slot = fileSlotFor(name, order.data);
  if (!slot) return json(404, { error: 'Unexpected file' });
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = EXT[type];
  if (!ext) return json(415, { error: 'Please upload a JPEG, PNG, WebP or HEIC photo.' });
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) return json(413, { error: 'That photo is larger than 25 MB.' });
  const body = await request.arrayBuffer();
  if (!body.byteLength) return json(422, { error: 'The file is empty.' });
  if (body.byteLength > MAX_BYTES) return json(413, { error: 'That photo is larger than 25 MB.' });
  const fileName = `${name}.${ext}`;
  await orderFiles(env).put(orderFileKey(order.id, fileName), body, type);
  await store.recordFile(order.id, slot, fileName);
  return json(200, { ok: true });
};
