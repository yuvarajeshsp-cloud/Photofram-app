// PUT {addresses, default_address}: replaces the saved delivery addresses (up to 5).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { MAX_ADDRESSES, cleanAddress, toMe, type Address } from '../../../lib/account';
import { SESSION_COOKIE, customerFromToken, sameOrigin } from '../../../lib/server/accounts/auth';
import { accountStore } from '../../../lib/server/accounts/store';
import { json } from '../../../lib/server/http';

export const PUT: APIRoute = async ({ request, url, cookies }) => {
  if (!sameOrigin(request, url)) return json(403, { error: 'Forbidden' });
  const c = await customerFromToken(env, cookies.get(SESSION_COOKIE)?.value);
  if (!c) return json(401, { error: 'Please sign in again.' });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const list = Array.isArray(body.addresses) ? body.addresses : [];
  if (list.length > MAX_ADDRESSES) return json(422, { error: `You can save up to ${MAX_ADDRESSES} addresses.` });
  const addresses: Address[] = [];
  for (const a of list) {
    const clean = cleanAddress(a as Partial<Address>, crypto.randomUUID().slice(0, 8));
    if (typeof clean === 'string') return json(422, { error: clean });
    if (addresses.some((x) => x.id === clean.id)) clean.id = crypto.randomUUID().slice(0, 8);
    addresses.push(clean);
  }
  const wanted = String(body.default_address ?? '');
  const default_address = addresses.some((a) => a.id === wanted) ? wanted : addresses[0]?.id ?? '';
  const updated = await accountStore(env).update(c.id, { data: { ...c.data, addresses, default_address } });
  return json(200, { ok: true, me: updated ? toMe(updated) : null });
};
