// POST {email}: emails a 6-digit sign-in code (10 minutes, 5 tries).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { EMAIL_RE, normEmail } from '../../../lib/account';
import { loadContent } from '../../../lib/content';
import { AuthError, issueCode, sameOrigin } from '../../../lib/server/accounts/auth';
import { EmailNotConfigured, codeEmail, sendEmail } from '../../../lib/server/email';
import { json, tooMany } from '../../../lib/server/http';

export const POST: APIRoute = async ({ request, url }) => {
  if (!sameOrigin(request, url)) return json(403, { error: 'Forbidden' });
  if (await tooMany(request, 'login')) return json(429, { error: 'Please wait a minute and try again.' });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const email = normEmail(body.email);
  if (!EMAIL_RE.test(email)) return json(422, { error: 'Please enter a valid email address.' });
  try {
    const code = await issueCode(env, email);
    const brand = (await loadContent(env.DB)).settings.brand_name || 'Framore';
    const how = await sendEmail(env, codeEmail(brand, code, email), import.meta.env.DEV);
    // Local development without an email provider: hand the code back so it can be tested.
    return json(200, { ok: true, ...(how === 'logged' && import.meta.env.DEV ? { dev_code: code } : {}) });
  } catch (err) {
    if (err instanceof AuthError) return json(err.status, { error: err.message });
    if (err instanceof EmailNotConfigured) return json(503, { error: 'Signing in by email is not available yet. Your order links still work.' });
    console.error('[account] code failed', err);
    return json(500, { error: err instanceof Error ? err.message : 'Something went wrong. Please try again.' });
  }
};
