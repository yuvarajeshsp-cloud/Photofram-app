// Refer a friend.
// POST {name, phone}: gives the customer their personal code (the same one
// again if they ask twice with the same number).
// GET ?code=: what a referred friend gets, and who referred them (first name).
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { loadContent } from '../../lib/content';
import { normCode, referralRule, type ReferralSettings } from '../../lib/offers';
import { clip, json, tooMany } from '../../lib/server/http';

const db = () => env.DB as any;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const firstName = (n: string) => n.split(' ')[0];

async function settings(): Promise<Partial<ReferralSettings>> {
  return ((await loadContent(env.DB)).settings.referral ?? {}) as Partial<ReferralSettings>;
}

export const GET: APIRoute = async ({ url }) => {
  const code = normCode(url.searchParams.get('code')).slice(0, 20);
  const s = await settings();
  if (!s.enabled || !code) return json(404, { error: 'not found' });
  const row = await db().prepare('SELECT name FROM referrers WHERE code = ?1').bind(code).first();
  if (!row) return json(404, { error: 'not found' });
  return json(200, { ok: true, rule: referralRule(s, code, firstName(String(row.name))) });
};

export const POST: APIRoute = async ({ request, url }) => {
  if (await tooMany(request, 'referral')) return json(429, { error: 'Please wait a minute and try again.' });
  const s = await settings();
  if (!s.enabled) return json(404, { error: 'Refer a friend is not running right now.' });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (clip(body.website, 200)) return json(200, { ok: true });
  const name = clip(body.name, 60);
  const phone = String(body.phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  const phone10 = phone.length === 10 ? `91${phone}` : phone;
  if (!name || phone10.length < 11 || phone10.length > 13) {
    return json(422, { error: 'Please enter your name and WhatsApp number.' });
  }
  const existing = await db().prepare('SELECT code FROM referrers WHERE phone = ?1').bind(phone10).first();
  let code = existing?.code as string | undefined;
  if (!code) {
    const stem = name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) || 'FRND';
    for (let i = 0; i < 5 && !code; i++) {
      const rand = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => ALPHA[b % ALPHA.length]).join('');
      const candidate = `${stem}-${rand}`;
      const r = await db()
        .prepare('INSERT OR IGNORE INTO referrers (code, name, phone, created_at) VALUES (?1, ?2, ?3, ?4)')
        .bind(candidate, name, phone10, new Date().toISOString())
        .run();
      if (r.meta.changes) code = candidate;
    }
  }
  if (!code) return json(500, { error: 'Could not create your link. Please try again.' });
  return json(200, { ok: true, code, link: `${url.origin}/?ref=${code}` });
};
