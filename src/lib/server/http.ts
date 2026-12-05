// Small helpers for the public JSON endpoints.
import { env } from 'cloudflare:workers';

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** True when this visitor has sent too many form posts in the last minute. */
export async function tooMany(request: Request, bucket: string): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  try {
    const r = await env.FORM_LIMITER?.limit({ key: `${bucket}:${ip}` });
    return r ? !r.success : false;
  } catch {
    return false;
  }
}

export const clip = (v: unknown, n: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
