// Orders: the shapes, status steps and customer wording shared by the site
// (checkout, tracking page), the admin page and the Workers' API. No server
// code here, so the browser can import it too.

export const ORDER_STEPS = ['new', 'confirmed', 'design_check', 'printing', 'framing', 'quality_check', 'packed', 'shipped', 'delivered'] as const;
export const SIDE_STATUSES = ['on_hold', 'cancelled', 'returned'] as const;
export type OrderStatus = (typeof ORDER_STEPS)[number] | (typeof SIDE_STATUSES)[number];
export const ALL_STATUSES: OrderStatus[] = [...ORDER_STEPS, ...SIDE_STATUSES];

export const PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  new: 'New',
  confirmed: 'Confirmed',
  design_check: 'Design check',
  printing: 'Printing',
  framing: 'Framing',
  quality_check: 'Quality check',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  on_hold: 'On hold',
  cancelled: 'Cancelled',
  returned: 'Return / replace',
};

export const PAYMENT_LABEL: Record<PaymentStatus, string> = { unpaid: 'Not paid', paid: 'Paid', refunded: 'Refunded' };

/** What the customer reads on the tracking page for each status. */
export const STATUS_TEXT: Record<OrderStatus, string> = {
  new: 'We have your order and will confirm it on WhatsApp soon.',
  confirmed: 'Your order is confirmed and in the queue.',
  design_check: 'We are checking your photos and design before printing.',
  printing: 'Your photos are being printed.',
  framing: 'Your frame is being made.',
  quality_check: 'We are giving your frame a final check.',
  packed: 'Your frame is packed and waiting for the courier.',
  shipped: 'Your frame is on its way.',
  delivered: 'Delivered. We hope you love it!',
  on_hold: 'Your order is on hold. We will message you on WhatsApp about what we need.',
  cancelled: 'This order was cancelled.',
  returned: 'We are arranging a return or replacement.',
};

/** Statuses after which the order is finished (photos are deleted 30 days later). */
export const CLOSED_STATUSES: OrderStatus[] = ['delivered', 'cancelled'];
export const PHOTO_RETENTION_DAYS = 30;

export const isStatus = (s: unknown): s is OrderStatus => ALL_STATUSES.includes(s as OrderStatus);
export const isPaymentStatus = (s: unknown): s is PaymentStatus => PAYMENT_STATUSES.includes(s as PaymentStatus);

/** The next normal step after `s`, or null at the end / on a side status. */
export function nextStep(s: OrderStatus): OrderStatus | null {
  const i = (ORDER_STEPS as readonly string[]).indexOf(s);
  return i >= 0 && i < ORDER_STEPS.length - 1 ? ORDER_STEPS[i + 1] : null;
}

/** One photo spot in an ordered frame. `file` is the stored file name once uploaded. */
export interface OrderPhoto {
  slot: string;
  edits: string[];
  file?: string;
}

export interface OrderItem {
  template: string;
  name: string;
  size: string;
  finish: string;
  finish_label: string;
  price: number;
  /** Caption / names / date the customer typed, by label. */
  texts: { label: string; value: string }[];
  photos: OrderPhoto[];
  /** Stored file name of the finished design (the print file). */
  print?: string;
}

export interface OrderData {
  items: OrderItem[];
  deal?: { code: string; label: string; source: 'coupon' | 'referral' };
  /** File names the customer's browser is expected to upload. */
  files_expected: string[];
}

export interface Order {
  id: string;
  number: string;
  token: string;
  channel: 'checkout' | 'whatsapp';
  status: OrderStatus;
  payment_status: PaymentStatus;
  name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  note: string;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  deal_code: string;
  courier: string;
  tracking_no: string;
  tracking_url: string;
  admin_notes: string;
  data: OrderData;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  files_deleted_at: string | null;
}

export interface OrderEvent {
  id: number;
  order_id: string;
  at: string;
  kind: 'status' | 'payment' | 'shipping' | 'note' | 'files';
  status: string;
  text: string;
  by: string;
  public: boolean;
}

/** Files uploaded so far / expected. */
export function filesProgress(o: Pick<Order, 'data'>): { have: number; want: number } {
  const want = o.data.files_expected?.length ?? 0;
  const have = o.data.items.reduce((n, it) => n + (it.print ? 1 : 0) + it.photos.filter((p) => p.file).length, 0);
  return { have, want };
}

/** 10-digit Indian mobile → 91XXXXXXXXXX; anything else returned as digits. */
export function normPhone(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return d.length === 10 ? `91${d}` : d;
}

/** "+91 98765 43210" for display. */
export function showPhone(p: string): string {
  return /^91\d{10}$/.test(p) ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : p ? `+${p}` : '';
}

export const trackingPath = (o: Pick<Order, 'number' | 'token'>) => `/order/${o.number}?t=${o.token}`;

/** UPI pay link for phones (opens GPay, PhonePe, Paytm …). */
export function upiLink(upiId: string, payee: string, amount: number, note: string): string {
  const q = new URLSearchParams({ pa: upiId, pn: payee, am: String(amount), cu: 'INR', tn: note });
  return `upi://pay?${q.toString()}`;
}

/** Ready-made WhatsApp message to the customer for a status change. */
export function statusMessage(o: Pick<Order, 'number' | 'name' | 'status' | 'courier' | 'tracking_no' | 'tracking_url' | 'total' | 'payment_status'>, trackUrl: string, brand: string, upiId = ''): string {
  const first = o.name.split(' ')[0] || 'there';
  const inr = `₹${o.total.toLocaleString('en-IN')}`;
  const lines: Record<OrderStatus, string> = {
    new: `Thanks for your order ${o.number}! We'll check your photos and confirm shortly.`,
    confirmed:
      o.payment_status === 'paid'
        ? `Your order ${o.number} is confirmed and we've received your payment of ${inr}. We'll start on it now.`
        : `Your order ${o.number} is confirmed. Total ${inr}.${upiId ? ` Please pay by UPI to ${upiId}` : ' Please reply here for payment details'} and we'll start on it.`,
    design_check: `We're checking the photos for order ${o.number} before printing.`,
    printing: `Good news: the photos for order ${o.number} are being printed.`,
    framing: `Your frame for order ${o.number} is being made.`,
    quality_check: `Your frame for order ${o.number} is ready and getting a final check.`,
    packed: `Your frame for order ${o.number} is packed and will be handed to the courier soon.`,
    shipped: `Your frame for order ${o.number} is on its way${o.courier ? ` with ${o.courier}` : ''}${o.tracking_no ? ` (tracking no. ${o.tracking_no})` : ''}.${o.tracking_url ? ` Track it: ${o.tracking_url}` : ''}`,
    delivered: `Your frame for order ${o.number} has been delivered. We hope you love it! We'd be grateful for a review.`,
    on_hold: `We need a little help with order ${o.number} before we continue:`,
    cancelled: `Your order ${o.number} has been cancelled.${o.payment_status === 'paid' ? ' Your refund will be processed shortly.' : ''}`,
    returned: `We're arranging a return / replacement for order ${o.number}. We'll share the details here.`,
  };
  return [`Hi ${first}, this is ${brand}.`, lines[o.status], '', `Order status: ${trackUrl}`].join('\n');
}
