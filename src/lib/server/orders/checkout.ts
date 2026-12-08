// Turns what the customer's browser sends at checkout into a priced order.
// Every price is worked out again here from the live layouts, offers and
// shipping rules, so a changed price in the browser can't reach an order.
import type { Content } from '../../content';
import { discountFor, liveOffers, normCode, referralRule, ruleFromOffer, type DiscountRule, type ReferralSettings } from '../../offers';
import { normPhone, type OrderData, type OrderItem } from '../../orders';
import { priceFor } from '../../templates';
import type { NewOrder } from './types';

export class CheckoutError extends Error {}

const clip = (v: unknown, n: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const clipText = (v: unknown, n: number) => String(v ?? '').trim().replace(/[ \t]+/g, ' ').slice(0, n);

type Body = Record<string, any>;
type DB = { prepare(sql: string): { bind(...v: unknown[]): { first(): Promise<Record<string, unknown> | null> } } };

async function findDeal(body: Body, content: Content, db: DB): Promise<{ rule: DiscountRule; source: 'coupon' | 'referral' } | null> {
  const coupon = normCode(body.coupon).slice(0, 40);
  if (coupon) {
    const offer = liveOffers(content.settings.offers).find((o) => normCode(o.code) === coupon);
    if (!offer) throw new CheckoutError(`The code ${coupon} is not valid any more. Remove it and try again.`);
    return { rule: ruleFromOffer(offer), source: 'coupon' };
  }
  const ref = normCode(body.referral).slice(0, 20);
  if (ref) {
    const row = await db.prepare('SELECT name FROM referrers WHERE code = ?1').bind(ref).first();
    const rule = row ? referralRule(content.settings.referral as Partial<ReferralSettings>, ref, String(row.name).split(' ')[0]) : null;
    if (rule) return { rule, source: 'referral' };
  }
  return null;
}

export async function buildOrder(body: Body, content: Content, db: DB): Promise<{ order: NewOrder; referralCode: string }> {
  const channel = body.channel === 'whatsapp' ? 'whatsapp' : 'checkout';
  const c = (body.customer ?? {}) as Body;
  const name = clip(c.name, 60);
  const phone = normPhone(c.phone);
  const email = clip(c.email, 120).toLowerCase();
  const address = clipText(c.address, 300);
  const city = clip(c.city, 60);
  const state = clip(c.state, 60);
  const pincode = String(c.pincode ?? '').replace(/\D/g, '').slice(0, 6);
  const note = clipText(c.note, 500);
  if (name.length < 2) throw new CheckoutError('Please enter your name.');
  if (!/^91[6-9]\d{9}$/.test(phone) && !(phone.length >= 11 && phone.length <= 13 && !phone.startsWith('91'))) {
    throw new CheckoutError('Please enter a valid WhatsApp number.');
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CheckoutError('Please check your email address.');
  if (channel === 'checkout') {
    if (address.length < 5) throw new CheckoutError('Please enter your delivery address.');
    if (!city || !state) throw new CheckoutError('Please enter your city and state.');
    if (!/^[1-9]\d{5}$/.test(pincode)) throw new CheckoutError('Please enter a 6-digit pincode.');
  }

  const it = (body.item ?? {}) as Body;
  const t = content.templates.find((x) => x.slug === it.template);
  if (!t) throw new CheckoutError('This layout is no longer available.');
  const size = String(it.size ?? '');
  if (!t.sizes.includes(size)) throw new CheckoutError('Please choose a size again.');
  const finish = t.finishes.find((f) => f.id === it.finish);
  const unavailable: string[] = (content.settings as { unavailable_finishes?: string[] }).unavailable_finishes ?? [];
  if (!finish || unavailable.includes(finish.id)) throw new CheckoutError('That finish is not available right now. Please choose another.');
  const subtotal = priceFor(t, size, finish.id);
  if (!subtotal) throw new CheckoutError('This size and finish have no price yet. Please choose another.');

  const sentPhotos: Body[] = Array.isArray(it.photos) ? it.photos : [];
  const photos = t.slots.map((slot) => {
    const p = sentPhotos.find((x) => x?.slot === slot.id);
    if (!p) throw new CheckoutError('Please add a photo to every spot.');
    const edits = (Array.isArray(p.edits) ? p.edits : []).slice(0, 12).map((e: unknown) => clip(e, 40)).filter(Boolean);
    return { slot: slot.id, edits };
  });
  const sentTexts = (it.texts ?? {}) as Record<string, unknown>;
  const texts = t.texts.map((tx) => ({ label: tx.label, value: clip(sentTexts[tx.id], 80) }));

  const deal = await findDeal(body, content, db);
  const discount = discountFor(deal?.rule, subtotal);
  const afterDiscount = subtotal - discount;
  const ship = content.settings.shipping;
  // Same rule as the design page: free above the limit, else the flat fee.
  const shipping = afterDiscount > Number(ship.free_above) ? 0 : Math.max(0, Math.round(Number(ship.flat_fee) || 0));

  const item: OrderItem = { template: t.slug, name: t.name, size, finish: finish.id, finish_label: finish.label, price: subtotal, texts, photos };
  const data: OrderData = {
    items: [item],
    ...(deal && discount > 0 ? { deal: { code: deal.rule.code, label: deal.rule.label, source: deal.source } } : {}),
    files_expected: ['print', ...photos.map((_, i) => `photo-${i + 1}`)],
  };
  return {
    order: {
      channel,
      name,
      phone,
      email,
      address,
      city,
      state,
      pincode,
      note,
      subtotal,
      discount: discount > 0 ? discount : 0,
      shipping,
      total: afterDiscount + shipping,
      deal_code: deal && discount > 0 ? deal.rule.code : '',
      data,
    },
    referralCode: deal?.source === 'referral' && discount > 0 ? deal.rule.code : '',
  };
}

/** "photo-3" → where it goes in the order data; null for names we don't expect. */
export function fileSlotFor(name: string, data: OrderData): { item: number; photo?: number } | null {
  if (!data.files_expected?.includes(name)) return null;
  if (name === 'print') return { item: 0 };
  const m = /^photo-(\d{1,2})$/.exec(name);
  if (!m) return null;
  const photo = Number(m[1]) - 1;
  return data.items[0]?.photos[photo] ? { item: 0, photo } : null;
}
