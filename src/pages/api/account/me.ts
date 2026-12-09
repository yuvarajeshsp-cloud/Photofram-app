// GET: the signed-in customer (for checkout), or {me: null}.
// PATCH {name, phone}: updates the basic profile.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { toMe } from '../../../lib/account';
import { normPhone } from '../../../lib/orders';
import { SESSION_COOKIE, customerFromToken, sameOrigin } from '../../../lib/server/accounts/auth';
import { accountStore } from '../../../lib/server/accounts/store';
import { clip, json } from '../../../lib/server/http';

export const GET: APIRoute = async ({ cookies }) => {
  const c = await customerFromToken(env, cookies.get(SESSION_COOKIE)?.value);
  return json(200, { me: c ? toMe(c) : null });
};

export const PATCH: APIRoute = async ({ request, url, cookies }) => {
  if (!sameOrigin(request, url)) return json(403, { error: 'Forbidden' });
  const c = await customerFromToken(env, cookies.get(SESSION_COOKIE)?.value);
  if (!c) return json(401, { error: 'Please sign in again.' });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = clip(body.name, 60);
  const phone = body.phone ? normPhone(body.phone) : '';
  if (name.length < 2) return json(422, { error: 'Please enter your name.' });
  if (phone && !/^91[6-9]\d{9}$/.test(phone) && !(phone.length >= 11 && phone.length <= 13 && !phone.startsWith('91'))) {
    return json(422, { error: 'Please enter a valid WhatsApp number.' });
  }
  const updated = await accountStore(env).update(c.id, { name, phone });
  return json(200, { ok: true, me: updated ? toMe(updated) : null });
};
