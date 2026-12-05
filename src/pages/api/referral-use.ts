// Counts an order started on WhatsApp with a referral code (a signal for the
// owner, not proof of payment).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { normCode } from '../../lib/offers';
import { json, tooMany } from '../../lib/server/http';

export const POST: APIRoute = async ({ request }) => {
  if (await tooMany(request, 'refuse')) return new Response(null, { status: 204 });
  const body = (await request.json().catch(() => ({}))) as { code?: string };
  const code = normCode(body.code).slice(0, 20);
  if (code) {
    await (env.DB as any)
      .prepare('UPDATE referrers SET uses = uses + 1, last_used_at = ?2 WHERE code = ?1')
      .bind(code, new Date().toISOString())
      .run();
  }
  return json(200, { ok: true });
};
