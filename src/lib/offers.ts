// Coupons, festival offers and the refer-a-friend discount. Shared by the
// server (validating a code) and the customizer (working out the price).
// Dates are shop dates in India (Asia/Kolkata), as YYYY-MM-DD.

export interface Offer {
  id: string;
  title: string;
  description: string;
  code: string;
  kind: 'percent' | 'flat';
  amount: number;
  /** Order value (₹) needed before the code works; 0 for none. */
  min_order: number;
  /** Cap for percentage offers (₹); 0 for none. */
  max_discount: number;
  starts: string;
  ends: string;
  active: boolean;
  /** Show as the banner at the top of the home page. */
  show_banner: boolean;
}

export interface ReferralSettings {
  enabled: boolean;
  friend_kind: 'percent' | 'flat';
  friend_amount: number;
  min_order: number;
  max_discount: number;
  /** What the person who refers gets, in your words, e.g. "₹100 off your next frame". */
  reward_text: string;
}

/** The part of an offer the customizer needs to price an order. */
export interface DiscountRule {
  label: string;
  code: string;
  kind: 'percent' | 'flat';
  amount: number;
  min_order: number;
  max_discount: number;
}

export const todayInIndia = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const normCode = (code: unknown) => String(code ?? '').trim().toUpperCase().replace(/\s+/g, '');

export function isLive(o: Partial<Offer>, today = todayInIndia()): boolean {
  return !!o.active && !!normCode(o.code) && Number(o.amount) > 0 && (!o.starts || o.starts <= today) && (!o.ends || today <= o.ends);
}

export function liveOffers(offers: unknown, today = todayInIndia()): Offer[] {
  return (Array.isArray(offers) ? (offers as Offer[]) : []).filter((o) => isLive(o, today));
}

export function ruleFromOffer(o: Offer): DiscountRule {
  return {
    label: o.title || `Code ${normCode(o.code)}`,
    code: normCode(o.code),
    kind: o.kind === 'flat' ? 'flat' : 'percent',
    amount: Number(o.amount) || 0,
    min_order: Number(o.min_order) || 0,
    max_discount: Number(o.max_discount) || 0,
  };
}

/** Rupees off for an order of `subtotal`; 0 when the order is below the minimum. */
export function discountFor(rule: DiscountRule | null | undefined, subtotal: number): number {
  if (!rule || subtotal <= 0 || subtotal < rule.min_order) return 0;
  let d = rule.kind === 'percent' ? Math.round((subtotal * rule.amount) / 100) : Math.round(rule.amount);
  if (rule.max_discount > 0) d = Math.min(d, rule.max_discount);
  return Math.max(0, Math.min(d, subtotal));
}

/** "10% off" / "₹150 off" (+ "up to ₹200", "on orders over ₹999"). */
export function describeRule(r: Pick<DiscountRule, 'kind' | 'amount' | 'min_order' | 'max_discount'>): string {
  const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  let s = r.kind === 'percent' ? `${r.amount}% off` : `${inr(r.amount)} off`;
  if (r.kind === 'percent' && r.max_discount > 0) s += ` (up to ${inr(r.max_discount)})`;
  if (r.min_order > 0) s += ` on orders of ${inr(r.min_order)} or more`;
  return s;
}

export function referralRule(r: Partial<ReferralSettings> | undefined, code: string, name: string): DiscountRule | null {
  if (!r?.enabled || !(Number(r.friend_amount) > 0)) return null;
  return {
    label: `Referred by ${name}`,
    code: normCode(code),
    kind: r.friend_kind === 'flat' ? 'flat' : 'percent',
    amount: Number(r.friend_amount) || 0,
    min_order: Number(r.min_order) || 0,
    max_discount: Number(r.max_discount) || 0,
  };
}

/** "31 Oct" style end date for banners. */
export function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
