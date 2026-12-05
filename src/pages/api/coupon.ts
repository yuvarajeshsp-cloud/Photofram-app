// Checks a coupon code against the live offers set in admin. Codes are only
// revealed here when they are typed, so a private code stays private.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { loadContent } from '../../lib/content';
import { liveOffers, normCode, ruleFromOffer } from '../../lib/offers';
import { json, tooMany } from '../../lib/server/http';

export const POST: APIRoute = async ({ request }) => {
  if (await tooMany(request, 'coupon')) return json(429, { error: 'Please wait a minute and try again.' });
  const body = await request.json().catch(() => ({}));
  const code = normCode((body as { code?: string }).code).slice(0, 40);
  if (!code) return json(422, { error: 'Enter a code.' });
  const content = await loadContent(env.DB);
  const offer = liveOffers(content.settings.offers).find((o) => normCode(o.code) === code);
  if (!offer) return json(404, { error: 'That code is not valid right now.' });
  return json(200, { ok: true, rule: ruleFromOffer(offer) });
};
