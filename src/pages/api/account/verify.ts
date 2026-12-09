// POST {email, code}: signs in. First sign-in creates the account, filled
// with the name and number from the customer's latest order, if any.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { EMAIL_RE, normEmail } from '../../../lib/account';
import { AuthError, SESSION_COOKIE, sameOrigin, sessionCookie, verifyCode } from '../../../lib/server/accounts/auth';
import { orderStore } from '../../../lib/server/orders';
import { json } from '../../../lib/server/http';

export const POST: APIRoute = async ({ request, url, cookies }) => {
  if (!sameOrigin(request, url)) return json(403, { error: 'Forbidden' });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normEmail(body.email);
  const code = String(body.code ?? '').replace(/\D/g, '');
  if (!EMAIL_RE.test(email)) return json(422, { error: 'Please enter a valid email address.' });
  try {
    const { token, expires } = await verifyCode(env, email, code, async () => {
      const [last] = await orderStore(env).byEmail(email, 1);
      return { name: last?.name ?? '', phone: last?.phone ?? '' };
    });
    cookies.set(SESSION_COOKIE, token, sessionCookie(url, expires));
    return json(200, { ok: true });
  } catch (err) {
    if (err instanceof AuthError) return json(err.status, { error: err.message });
    console.error('[account] verify failed', err);
    return json(500, { error: 'Something went wrong. Please try again.' });
  }
};
