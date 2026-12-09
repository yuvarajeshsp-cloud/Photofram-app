// Checkout sheet on the design page. The customer fills in their details and
// either places the order here or sends it on WhatsApp; both save the order
// (with an order number and tracking link) and upload the finished design
// and original photos, one at a time, so the shop has everything to print.
import { useEffect, useRef, useState } from 'react';
import { formatINR } from '../../lib/templates';
import { showPhone, upiLink } from '../../lib/orders';
import type { Me } from '../../lib/account';

export interface CheckoutSummary {
  name: string;
  size: string;
  finishLabel: string;
  subtotal: number;
  discount: number;
  dealLabel: string;
  shippingFee: number;
  freeAbove: number;
}

export interface CheckoutRequest {
  item: { template: string; size: string; finish: string; texts: Record<string, string>; photos: { slot: string; edits: string[] }[] };
  coupon?: string;
  referral?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  brandName: string;
  whatsapp: string;
  upiId: string;
  /** Show the sign-in hint (email sign-in is set up). */
  accounts?: boolean;
  summary: CheckoutSummary;
  request: () => CheckoutRequest;
  /** Print file and original photos, named as the order expects (print, photo-1 …). */
  files: () => Promise<{ name: string; blob: Blob }[]>;
}

type Placed = { number: string; track: string; total: number; channel: 'checkout' | 'whatsapp' };
type Phase = { kind: 'form' } | { kind: 'sending'; text: string } | { kind: 'done'; placed: Placed; failed: string[] };

const FIELDS = ['name', 'phone', 'email', 'address', 'city', 'state', 'pincode', 'note'] as const;
type Details = Record<(typeof FIELDS)[number], string>;
const EMPTY: Details = { name: '', phone: '', email: '', address: '', city: '', state: '', pincode: '', note: '' };
const STORE_KEY = 'pf-checkout';

const Close = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
);
const Tick = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);

function loadDetails(): Details {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    return saved && typeof saved === 'object' ? { ...EMPTY, ...saved, note: '' } : EMPTY;
  } catch {
    return EMPTY;
  }
}

const isPhone = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

export default function Checkout({ open, onClose, brandName, whatsapp, upiId, accounts = false, summary, request, files }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [details, setDetails] = useState<Details>(EMPTY);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const uploadsRef = useRef<{ number: string; token: string; files: { name: string; blob: Blob }[] } | null>(null);
  // Signed-in customer (fills the form and offers saved addresses).
  const [me, setMe] = useState<Me | null>(null);
  const [addrChoice, setAddrChoice] = useState('new');
  const prefilledRef = useRef(false);

  useEffect(() => setDetails(loadDetails()), []);

  const fillAddress = (id: string, list = me?.addresses ?? []) => {
    setAddrChoice(id);
    const a = list.find((x) => x.id === id);
    setDetails((d) => (a ? { ...d, address: a.address, city: a.city, state: a.state, pincode: a.pincode } : { ...d, address: '', city: '', state: '', pincode: '' }));
  };

  // Check the account each time the sheet opens, and when the customer comes
  // back from signing in in another tab.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () =>
      fetch('/api/account/me')
        .then((r) => r.json())
        .then(({ me: m }: { me: Me | null }) => {
          if (!alive) return;
          setMe(m);
          if (m && !prefilledRef.current) {
            prefilledRef.current = true;
            setDetails((d) => ({ ...d, name: m.name || d.name, phone: m.phone ? showPhone(m.phone) : d.phone, email: m.email }));
            if (m.default_address) fillAddress(m.default_address, m.addresses);
          }
          if (!m) prefilledRef.current = false;
        })
        .catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setError('');
      setPhase((p) => (p.kind === 'done' ? { kind: 'form' } : p));
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const sending = phase.kind === 'sending';
  const afterDiscount = summary.subtotal - summary.discount;
  const shipping = afterDiscount > summary.freeAbove ? 0 : summary.shippingFee;
  const total = afterDiscount + shipping;
  const set = (k: keyof Details) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDetails((d) => ({ ...d, [k]: e.target.value }));

  async function upload(number: string, token: string, list: { name: string; blob: Blob }[]): Promise<string[]> {
    const failed: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      setPhase({ kind: 'sending', text: f.name === 'print' ? 'Uploading your design…' : `Uploading photo ${i} of ${list.length - 1}…` });
      try {
        const res = await fetch(`/api/orders/${number}/files/${f.name}?t=${encodeURIComponent(token)}`, {
          method: 'PUT',
          headers: { 'Content-Type': f.blob.type || 'image/jpeg' },
          body: f.blob,
        });
        if (!res.ok) failed.push(f.name);
      } catch {
        failed.push(f.name);
      }
    }
    return failed;
  }

  async function place(channel: 'checkout' | 'whatsapp') {
    setError('');
    const form = formRef.current!;
    if (channel === 'checkout') {
      if (!form.reportValidity()) return;
    } else {
      // WhatsApp route: only name and number are needed; the address can come in the chat.
      for (const n of ['name', 'phone'] as const) {
        const el = form.elements.namedItem(n) as HTMLInputElement;
        if (!el.reportValidity()) return;
      }
    }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ ...details, note: '' }));
    } catch {}
    setPhase({ kind: 'sending', text: 'Placing your order…' });
    try {
      const list = await files();
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, customer: details, website: (form.elements.namedItem('website') as HTMLInputElement).value, ...request() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.number) throw new Error(body.error || 'We could not place your order. Please try again.');
      uploadsRef.current = { number: body.number, token: body.token, files: list };
      const failed = await upload(body.number, body.token, list);
      setPhase({ kind: 'done', placed: { number: body.number, track: body.track, total: body.total, channel }, failed });
    } catch (err) {
      setPhase({ kind: 'form' });
      setError(err instanceof Error ? err.message : 'We could not place your order. Please try again.');
    }
  }

  async function retry() {
    const u = uploadsRef.current;
    if (phase.kind !== 'done' || !u) return;
    const placed = phase.placed;
    const again = u.files.filter((f) => phase.failed.includes(f.name));
    const failed = await upload(u.number, u.token, again);
    setPhase({ kind: 'done', placed, failed });
  }

  const close = () => {
    if (!sending) onClose();
  };

  const done = phase.kind === 'done' ? phase : null;
  const trackUrl = done ? `${location.origin}${done.placed.track}` : '';
  const waText = done
    ? [
        `Hi ${brandName}! I've placed order ${done.placed.number}:`,
        `${summary.name} · ${summary.size} · ${summary.finishLabel}`,
        `Total: ${formatINR(done.placed.total)}`,
        done.failed.length ? `(Some photos didn't upload; I'll send them here.)` : '',
        '',
        `Order details: ${trackUrl}`,
      ]
        .filter((l, i, a) => l || a[i - 1])
        .join('\n')
    : '';
  const waUrl = whatsapp && done ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(waText)}` : '';

  return (
    <dialog ref={ref} className="ar-dialog co" onClose={onClose} onCancel={(e) => sending && e.preventDefault()} aria-labelledby="co-title">
      <div className="ar-dialog__head">
        <div>
          <h2 id="co-title">{done ? (done.placed.channel === 'whatsapp' ? 'Almost done: send it on WhatsApp' : 'Order placed') : 'Your details'}</h2>
          <p className="muted">{summary.name} · {summary.size} · {summary.finishLabel}</p>
        </div>
        <button type="button" className="ar-dialog__close" aria-label="Close" onClick={close} disabled={sending}>{Close}</button>
      </div>

      {!done && (
        <form ref={formRef} className="co__form" onSubmit={(e) => { e.preventDefault(); place('checkout'); }} noValidate={false}>
          {me ? (
            <p className="co__acct">Signed in as <strong>{me.email}</strong>. This order will show in <a href="/account" target="_blank" rel="noopener">My account</a>.</p>
          ) : !accounts ? null : (
            <p className="co__acct">Have an account? <a href="/account" target="_blank" rel="noopener">Sign in</a> (opens a new tab, your design stays here) to use your saved details.</p>
          )}
          <div className="co__grid">
            <label className="field">Full name <input name="name" value={details.name} onChange={set('name')} autoComplete="name" maxLength={60} minLength={2} required /></label>
            <label className="field">WhatsApp number <input name="phone" value={details.phone} onChange={set('phone')} autoComplete="tel" inputMode="tel" placeholder="98xxx xxxxx" pattern="[+0-9 ()-]{10,18}" required /></label>
            {me && me.addresses.length > 0 && (
              <label className="field co__wide">Deliver to
                <select value={addrChoice} onChange={(e) => fillAddress(e.target.value)}>
                  {me.addresses.map((a) => (
                    <option key={a.id} value={a.id}>{a.label}: {a.address}, {a.city}</option>
                  ))}
                  <option value="new">A new address</option>
                </select>
              </label>
            )}
            <label className="field co__wide">Address (house, street, area) <textarea name="address" value={details.address} onChange={set('address')} autoComplete="street-address" rows={2} maxLength={300} minLength={5} required /></label>
            <label className="field">City <input name="city" value={details.city} onChange={set('city')} autoComplete="address-level2" maxLength={60} required /></label>
            <label className="field">State <input name="state" value={details.state} onChange={set('state')} autoComplete="address-level1" maxLength={60} required /></label>
            <label className="field">Pincode <input name="pincode" value={details.pincode} onChange={set('pincode')} autoComplete="postal-code" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} required /></label>
            <label className="field">{me ? 'Email' : 'Email (optional)'} <input name="email" type="email" value={me ? me.email : details.email} onChange={set('email')} autoComplete="email" maxLength={120} disabled={!!me} /></label>
            <label className="field co__wide">Note for us (optional) <textarea name="note" value={details.note} onChange={set('note')} rows={2} maxLength={500} placeholder="Gift message, delivery date, anything we should know" /></label>
            <label className="hp" aria-hidden="true">Website <input name="website" tabIndex={-1} autoComplete="off" /></label>
          </div>

          <dl className="co__sums">
            <dt>Price</dt><dd>{formatINR(summary.subtotal)}</dd>
            {summary.discount > 0 && <><dt>{summary.dealLabel}</dt><dd>−{formatINR(summary.discount)}</dd></>}
            <dt>Shipping</dt><dd>{shipping ? formatINR(shipping) : 'Free'}</dd>
            <dt className="co__total">Total</dt><dd className="co__total">{formatINR(total)}</dd>
          </dl>

          {error && <p className="co__error" role="alert">{error}</p>}
          {sending && <p className="co__status" role="status">{(phase as { text: string }).text}</p>}

          <div className="co__actions">
            <button type="submit" className="btn btn--primary" disabled={sending}>{sending ? 'Please wait…' : `Place order · ${formatINR(total)}`}</button>
            {whatsapp && (
              <button type="button" className="btn btn--ghost" disabled={sending} onClick={() => place('whatsapp')}>Order on WhatsApp instead</button>
            )}
          </div>
          <p className="co__fine">
            You pay after we confirm your order on WhatsApp. Your photos are uploaded securely for printing and deleted 30 days after delivery. See our <a href="/policies/privacy" target="_blank">privacy policy</a>.
          </p>
        </form>
      )}

      {done && (
        <div className="co__done">
          <p className="co__ok"><span aria-hidden="true">{Tick}</span>Order <strong>{done.placed.number}</strong> · {formatINR(done.placed.total)}</p>

          {done.failed.length > 0 && (
            <div className="co__warn" role="alert">
              <p>{done.failed.length === 1 ? 'One file' : `${done.failed.length} files`} didn't upload. Your order is saved; try again, or send the photos to us on WhatsApp.</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={retry}>Try the upload again</button>
            </div>
          )}

          {done.placed.channel === 'whatsapp' ? (
            <>
              <p>Your order is saved with your photos. Tap below to send it to us on WhatsApp; we'll confirm and share payment details there.</p>
              {waUrl && <a className="btn btn--whatsapp co__big" href={waUrl} target="_blank" rel="noopener">Send order on WhatsApp</a>}
            </>
          ) : (
            <>
              <p>Thank you! We'll check your photos and confirm on WhatsApp soon.</p>
              {upiId && (
                <div className="co__pay">
                  <p>Want to pay now? Send <strong>{formatINR(done.placed.total)}</strong> by UPI to <strong className="otrack__upi">{upiId}</strong> with {done.placed.number} in the note.</p>
                  {isPhone() && <a className="btn btn--primary" href={upiLink(upiId, brandName, done.placed.total, done.placed.number)}>Pay with a UPI app</a>}
                </div>
              )}
            </>
          )}

          {accounts && !me && details.email && (
            <p className="co__acct">Sign in to <a href="/account">My account</a> with {details.email} any time to see all your orders.</p>
          )}
          <div className="co__track">
            <p>Follow your order any time:</p>
            <div className="btn-row">
              <a className="btn btn--primary" href={done.placed.track}>Track order {done.placed.number}</a>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(trackUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  } catch {}
                }}
              >
                {copied ? 'Link copied' : 'Copy link'}
              </button>
              {done.placed.channel === 'checkout' && waUrl && <a className="btn btn--ghost" href={waUrl} target="_blank" rel="noopener">Message us</a>}
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
