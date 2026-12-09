// POST: signs out this browser.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { SESSION_COOKIE, endSession, sameOrigin, sessionCookie } from '../../../lib/server/accounts/auth';
import { json } from '../../../lib/server/http';

export const POST: APIRoute = async ({ request, url, cookies }) => {
  if (!sameOrigin(request, url)) return json(403, { error: 'Forbidden' });
  await endSession(env, cookies.get(SESSION_COOKIE)?.value);
  cookies.delete(SESSION_COOKIE, sessionCookie(url));
  return json(200, { ok: true });
};
