// Customers' reviews. Saved hidden; nothing appears on the site until the
// owner approves it in admin. Optional photo goes to the media bucket.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { clip, json, tooMany } from '../../lib/server/http';

const MAX_PHOTO = 5 * 1024 * 1024;
const PHOTO_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const POST: APIRoute = async ({ request }) => {
  if (await tooMany(request, 'review')) return json(429, { error: 'Please wait a minute and try again.' });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: 'Could not read the form.' });
  }
  // Bots fill every field; people never see this one.
  if (clip(form.get('website'), 200)) return json(200, { ok: true });

  const name = clip(form.get('name'), 60);
  const text = String(form.get('text') ?? '').trim().slice(0, 1200);
  const rating = Math.min(5, Math.max(1, Math.round(Number(form.get('rating')) || 0)));
  const layout = clip(form.get('layout'), 80);
  if (!name || text.length < 10 || !Number(form.get('rating'))) {
    return json(422, { error: 'Please add your name, a star rating and a few words (at least 10 characters).' });
  }

  let photo = '';
  const file = form.get('photo');
  if (file && typeof file === 'object' && 'size' in file && (file as File).size > 0) {
    const f = file as File;
    const ext = PHOTO_EXT[f.type];
    if (!ext) return json(415, { error: 'Photos must be JPEG, PNG or WebP.' });
    if (f.size > MAX_PHOTO) return json(413, { error: 'Please choose a photo under 5 MB.' });
    const key = `review-${crypto.randomUUID()}.${ext}`;
    await env.MEDIA.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type } });
    photo = `/media/${key}`;
  }

  const now = new Date().toISOString();
  const data = { name, rating, text, ...(photo && { photo }), ...(layout && { layout }), source: 'customer', submitted_at: now };
  await (env.DB as any)
    .prepare(
      `INSERT INTO items (id, kind, position, hidden, data, created_at, updated_at)
       VALUES (?1, 'review', (SELECT COALESCE(MAX(position) + 1, 0) FROM items WHERE kind = 'review'), 1, ?2, ?3, ?3)`,
    )
    .bind(crypto.randomUUID(), JSON.stringify(data), now)
    .run();
  return json(201, { ok: true });
};
