// The finished design (print file) for the customer's tracking page. Needs
// the order's secret token; gone once the photos are deleted after delivery.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { orderFileKey, orderFiles, orderStore, sameToken } from '../../../lib/server/orders';

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ params, url }) => {
  const number = String(params.number ?? '');
  if (!/^FRM-\d{1,9}$/.test(number)) return notFound();
  const order = await orderStore(env).byNumber(number);
  const print = order?.data.items[0]?.print;
  if (!order || !print || order.files_deleted_at || !sameToken(url.searchParams.get('t') ?? '', order.token)) return notFound();
  const file = await orderFiles(env).get(orderFileKey(order.id, print));
  if (!file) return notFound();
  return new Response(file.body, {
    headers: {
      'Content-Type': file.type,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
    },
  });
};
