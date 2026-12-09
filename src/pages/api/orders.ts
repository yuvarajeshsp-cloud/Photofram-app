// POST: places an order from the design page (checkout or the WhatsApp
// route). Prices are worked out again on the server. Returns the order
// number and the secret tracking link; the browser then uploads the print
// file and the original photos one by one to /api/orders/<number>/files/<name>.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { loadContent } from '../../lib/content';
import { trackingPath } from '../../lib/orders';
import { CheckoutError, buildOrder } from '../../lib/server/orders/checkout';
import { orderStore } from '../../lib/server/orders';
import { clip, json, tooMany } from '../../lib/server/http';
import { MAX_ADDRESSES, sameAddress } from '../../lib/account';
import { SESSION_COOKIE, customerFromToken } from '../../lib/server/accounts/auth';
import { accountStore } from '../../lib/server/accounts/store';

export const POST: APIRoute = async ({ request, cookies }) => {
  if (await tooMany(request, 'order')) return json(429, { error: 'Please wait a minute and try again.' });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json(400, { error: 'Something went wrong. Please try again.' });
  if (clip(body.website, 200)) return json(200, { ok: true }); // bots fill the hidden field
  try {
    const content = await loadContent(env.DB);
    // Signed in: the order belongs to the account's email, so it shows in their order history.
    const account = await customerFromToken(env, cookies.get(SESSION_COOKIE)?.value).catch(() => null);
    if (account) body.customer = { ...((body.customer as object) ?? {}), email: account.email };
    const { order, referralCode } = await buildOrder(body, content, env.DB as never);
    const saved = await orderStore(env).create(order, {
      kind: 'status',
      status: 'new',
      text: order.channel === 'whatsapp' ? 'Order placed (WhatsApp)' : 'Order placed',
      by: 'customer',
      public: true,
    });
    if (account) {
      // Remember a new delivery address, and fill in a blank name / number, for next time.
      const addresses = account.data.addresses ?? [];
      const fresh = order.address && order.pincode && !addresses.some((a) => sameAddress(a, order));
      const data = fresh && addresses.length < MAX_ADDRESSES
        ? { ...account.data, addresses: [...addresses, { id: crypto.randomUUID().slice(0, 8), label: addresses.length ? `Address ${addresses.length + 1}` : 'Home', address: order.address, city: order.city, state: order.state, pincode: order.pincode }] }
        : undefined;
      if (data || !account.name || !account.phone) {
        await accountStore(env)
          .update(account.id, { ...(data ? { data } : {}), ...(!account.name ? { name: order.name } : {}), ...(!account.phone ? { phone: order.phone } : {}) })
          .catch((err) => console.error('[orders] account update failed', err));
      }
    }
    if (referralCode) {
      await (env.DB as any)
        .prepare('UPDATE referrers SET uses = uses + 1, last_used_at = ?1 WHERE code = ?2')
        .bind(new Date().toISOString(), referralCode)
        .run()
        .catch(() => {});
    }
    return json(200, {
      ok: true,
      number: saved.number,
      token: saved.token,
      track: trackingPath(saved),
      subtotal: saved.subtotal,
      discount: saved.discount,
      shipping: saved.shipping,
      total: saved.total,
      files: saved.data.files_expected,
    });
  } catch (err) {
    if (err instanceof CheckoutError) return json(422, { error: err.message });
    console.error('[orders] create failed', err);
    return json(500, { error: 'We could not place your order. Please try again, or order on WhatsApp.' });
  }
};
