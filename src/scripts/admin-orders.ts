// Admin → Orders tab: list with status filters and search, and an order
// dialog to view the design and photos, move the order through its steps,
// mark it paid, add courier details, send a WhatsApp update and print a
// receipt. Talks to /api/admin/orders on the admin Worker.
import { escapeHtml as esc, printHtml } from '@rajesh-hub/print/browser-print';
import {
  ALL_STATUSES,
  ORDER_STEPS,
  PAYMENT_LABEL,
  PAYMENT_STATUSES,
  SIDE_STATUSES,
  STATUS_LABEL,
  filesProgress,
  nextStep,
  showPhone,
  statusMessage,
  trackingPath,
  type Order,
  type OrderEvent,
  type OrderStatus,
  type PaymentStatus,
} from '../lib/orders';
import { formatINR } from '../lib/templates';

type Api = <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
interface Deps {
  api: Api;
  say: (text: string, ok?: boolean) => void;
  fail: (err: unknown) => void;
  settings: () => Record<string, any>;
  siteUrl: () => string;
}

type Summary = {
  id: string;
  number: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  channel: 'checkout' | 'whatsapp';
  name: string;
  phone: string;
  city: string;
  total: number;
  created_at: string;
  item: string;
  files: { have: number; want: number };
  files_deleted: boolean;
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Badge colour per status (hub status colours): attention first, problems red, done green. */
const STATUS_TONE: Partial<Record<OrderStatus, string>> = {
  new: 'amber',
  on_hold: 'orange',
  returned: 'orange',
  cancelled: 'red',
  delivered: 'green',
  shipped: 'green',
};
const PAY_TONE: Record<PaymentStatus, string> = { unpaid: 'amber', paid: 'green', refunded: 'neutral' };
const badge = (text: string, tone = 'neutral') => `<span class="ord-badge ord-badge--${tone}">${esc(text)}</span>`;
const statusBadge = (s: OrderStatus) => badge(STATUS_LABEL[s] ?? s, STATUS_TONE[s]);
const payBadge = (p: PaymentStatus) => badge(PAYMENT_LABEL[p] ?? p, PAY_TONE[p]);

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const FILTERS: { id: string; label: string }[] = [
  { id: 'active', label: 'Active' },
  ...ORDER_STEPS.map((s) => ({ id: s, label: STATUS_LABEL[s] })),
  ...SIDE_STATUSES.map((s) => ({ id: s, label: STATUS_LABEL[s] })),
  { id: 'all', label: 'All' },
];

export function initOrders({ api, say, fail, settings, siteUrl }: Deps) {
  const listEl = $('#ord-list');
  const filtersEl = $('#ord-filters');
  const searchForm = $('#ord-search') as unknown as HTMLFormElement;
  const dialog = $('#ord-dialog') as HTMLDialogElement;
  const tabBadge = $('#tab-badge-orders');
  let filter = 'active';
  let counts: Record<string, number> = {};
  let current: { order: Order; events: OrderEvent[] } | null = null;

  const fileUrl = (o: Order, name: string, download = false) => `/api/admin/orders/${o.id}/files/${encodeURIComponent(name)}${download ? '?download' : ''}`;
  const trackUrl = (o: Order) => `${siteUrl() || location.origin.replace('admin.', 'www.')}${trackingPath(o)}`;
  const brand = () => String(settings().brand_name || 'Framore');
  const upi = () => String(settings().upi_id || '');

  function renderFilters() {
    const closed = (counts.delivered ?? 0) + (counts.cancelled ?? 0);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const n = (id: string) => (id === 'active' ? total - closed : id === 'all' ? total : counts[id] ?? 0);
    filtersEl.innerHTML = FILTERS.filter((f) => f.id === 'active' || f.id === 'all' || n(f.id) > 0 || f.id === filter)
      .map((f) => `<button type="button" class="ord-chip" data-f="${f.id}" aria-pressed="${f.id === filter}">${esc(f.label)} <span>${n(f.id)}</span></button>`)
      .join('');
    filtersEl.querySelectorAll<HTMLButtonElement>('[data-f]').forEach((b) =>
      b.addEventListener('click', () => {
        filter = b.dataset.f!;
        load();
      }),
    );
    const fresh = counts.new ?? 0;
    tabBadge.hidden = !fresh;
    tabBadge.textContent = String(fresh);
  }

  function renderList(orders: Summary[]) {
    if (!orders.length) {
      listEl.innerHTML = `<p class="muted" style="font-size:0.92rem;margin:14px 0 0">${filter === 'active' ? 'No open orders right now.' : 'No orders here.'}</p>`;
      return;
    }
    listEl.innerHTML = orders
      .map((o) => {
        const missing = !o.files_deleted && o.files.have < o.files.want;
        return `<button type="button" class="ord-row" data-id="${esc(o.id)}">
          <span class="ord-row__main">
            <span class="ord-row__title"><strong>${esc(o.number)}</strong> · ${esc(o.name)}${o.city ? `, ${esc(o.city)}` : ''}</span>
            <span class="ord-row__sub">${esc(o.item)} · ${day(o.created_at)}</span>
            <span class="ord-row__badges">${statusBadge(o.status)}${payBadge(o.payment_status)}${o.channel === 'whatsapp' ? badge('WhatsApp') : ''}${missing ? badge(`Photos ${o.files.have}/${o.files.want}`, 'red') : ''}</span>
          </span>
          <span class="ord-row__total">${formatINR(o.total)}</span>
        </button>`;
      })
      .join('');
    listEl.querySelectorAll<HTMLButtonElement>('[data-id]').forEach((b) => b.addEventListener('click', () => open(b.dataset.id!)));
  }

  async function load() {
    const q = (searchForm.elements.namedItem('q') as HTMLInputElement).value.trim();
    try {
      const res = await api<{ orders: Summary[]; counts: Record<string, number> }>(
        'GET',
        `orders?status=${encodeURIComponent(q ? 'all' : filter)}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
      );
      counts = res.counts;
      renderFilters();
      renderList(res.orders);
    } catch (err) {
      fail(err);
    }
  }

  async function open(id: string) {
    try {
      current = await api<{ order: Order; events: OrderEvent[] }>('GET', `orders/${id}`);
      renderDialog();
      if (!dialog.open) dialog.showModal();
    } catch (err) {
      fail(err);
    }
  }

  function waLink(o: Order, text: string) {
    return `https://wa.me/${o.phone}?text=${encodeURIComponent(text)}`;
  }

  function renderDialog() {
    if (!current) return;
    const { order: o, events } = current;
    const item = o.data.items[0];
    const { have, want } = filesProgress(o);
    const next = nextStep(o.status);
    const address = [o.address, [o.city, o.state, o.pincode].filter(Boolean).join(', ')].filter(Boolean).join('\n');
    const photos = item?.photos ?? [];
    const msg = statusMessage(o, trackUrl(o), brand(), upi());

    dialog.innerHTML = `
      <div class="ord-head">
        <div>
          <h2 id="ord-title">${esc(o.number)} ${statusBadge(o.status)} ${payBadge(o.payment_status)}</h2>
          <p class="muted">Placed ${when(o.created_at)}${o.channel === 'whatsapp' ? ' · via WhatsApp' : ''}</p>
        </div>
        <button type="button" class="ar-dialog__close" data-close aria-label="Close">✕</button>
      </div>

      <div class="ord-grid">
        <section class="ord-sec">
          <h3>Frame</h3>
          ${
            o.files_deleted_at
              ? `<p class="muted">Photos were deleted on ${day(o.files_deleted_at)} (${30} days after the order closed).</p>`
              : item?.print
                ? `<a href="${fileUrl(o, item.print)}" target="_blank" rel="noopener"><img class="ord-design" src="${fileUrl(o, item.print)}" alt="Design for ${esc(o.number)}" /></a>`
                : `<p class="ord-warn">The design file didn't upload. Ask the customer to send it on WhatsApp.</p>`
          }
          ${item ? `<p><strong>${esc(item.name)}</strong><br>${esc(item.size)} · ${esc(item.finish_label)}</p>` : ''}
          ${(item?.texts ?? []).map((t) => `<p class="ord-small">${esc(t.label)}: <strong>${esc(t.value || '—')}</strong></p>`).join('')}
          ${!o.files_deleted_at && have < want ? `<p class="ord-warn">${want - have} of ${want} files missing.</p>` : ''}
          <ul class="ord-files">
            ${item?.print && !o.files_deleted_at ? `<li><span>Design (print file)</span><a href="${fileUrl(o, item.print, true)}">Download</a></li>` : ''}
            ${photos
              .map(
                (p, i) => `<li><span>Photo ${i + 1}${p.edits.length ? ` <span class="ord-small">· ${esc(p.edits.join(', '))}</span>` : ''}</span>${
                  p.file && !o.files_deleted_at ? `<span><a href="${fileUrl(o, p.file)}" target="_blank" rel="noopener">View</a> · <a href="${fileUrl(o, p.file, true)}">Download</a></span>` : '<span class="ord-small">not stored</span>'
                }</li>`,
              )
              .join('')}
          </ul>
        </section>

        <section class="ord-sec">
          <h3>Customer</h3>
          <p><strong>${esc(o.name)}</strong><br><a href="tel:+${esc(o.phone)}">${esc(showPhone(o.phone))}</a>${o.email ? `<br><a href="mailto:${esc(o.email)}">${esc(o.email)}</a>` : ''}</p>
          ${address ? `<p class="ord-address">${esc(address)}</p>` : '<p class="muted">No address yet (WhatsApp order): ask for it in the chat.</p>'}
          ${o.note ? `<p class="ord-note"><strong>Customer note:</strong> ${esc(o.note)}</p>` : ''}
          <div class="admin-actions">
            ${address ? '<button type="button" class="btn btn--ghost btn--sm" data-copy-address>Copy address</button>' : ''}
            <a class="btn btn--ghost btn--sm" href="${trackUrl(o)}" target="_blank" rel="noopener">Customer's page</a>
          </div>
          <h3>Price</h3>
          <dl class="ord-sums">
            <dt>Price</dt><dd>${formatINR(o.subtotal)}</dd>
            ${o.discount ? `<dt>${esc(o.data.deal?.label ?? 'Discount')}${o.deal_code ? ` (${esc(o.deal_code)})` : ''}</dt><dd>−${formatINR(o.discount)}</dd>` : ''}
            <dt>Shipping</dt><dd>${o.shipping ? formatINR(o.shipping) : 'Free'}</dd>
            <dt><strong>Total</strong></dt><dd><strong>${formatINR(o.total)}</strong></dd>
          </dl>
        </section>
      </div>

      <form class="ord-sec ord-form" data-form>
        <h3>Update the order</h3>
        ${next ? `<button type="button" class="btn btn--primary" data-next="${next}">Move to “${esc(STATUS_LABEL[next])}”</button>` : ''}
        <div class="admin-grid">
          <label class="admin-field">Status
            <select name="status">${ALL_STATUSES.map((s) => `<option value="${s}"${s === o.status ? ' selected' : ''}>${esc(STATUS_LABEL[s])}</option>`).join('')}</select>
          </label>
          <label class="admin-field">Payment
            <select name="payment_status">${PAYMENT_STATUSES.map((s) => `<option value="${s}"${s === o.payment_status ? ' selected' : ''}>${esc(PAYMENT_LABEL[s])}</option>`).join('')}</select>
          </label>
          <label class="admin-field">Courier <input name="courier" value="${esc(o.courier)}" placeholder="e.g. DTDC, India Post" maxlength="80" /></label>
          <label class="admin-field">Tracking number <input name="tracking_no" value="${esc(o.tracking_no)}" maxlength="80" /></label>
          <label class="admin-field admin-field--wide">Courier tracking link <input name="tracking_url" type="url" value="${esc(o.tracking_url)}" placeholder="https://…" maxlength="400" /></label>
          <label class="admin-field admin-field--wide">Update note <textarea name="note" rows="2" maxlength="500" placeholder="e.g. Waiting for a clearer photo 2"></textarea></label>
          <label class="admin-field admin-field--wide ord-check"><input type="checkbox" name="note_public" /> Show this note to the customer on their order page</label>
          <label class="admin-field admin-field--wide">Private notes (only you see these) <textarea name="admin_notes" rows="2" maxlength="4000">${esc(o.admin_notes)}</textarea></label>
        </div>
        <div class="admin-actions"><button class="btn btn--primary" type="submit">Save changes</button></div>
      </form>

      <section class="ord-sec">
        <h3>WhatsApp update for ${esc(o.name.split(' ')[0])}</h3>
        <textarea class="ord-msg" data-msg rows="5" aria-label="WhatsApp message">${esc(msg)}</textarea>
        <div class="admin-actions">
          <a class="btn btn--whatsapp btn--sm" data-wa href="${waLink(o, msg)}" target="_blank" rel="noopener">Send on WhatsApp</a>
          <button type="button" class="btn btn--ghost btn--sm" data-print>Print receipt</button>
        </div>
      </section>

      <section class="ord-sec">
        <h3>Timeline</h3>
        <ul class="ord-timeline">
          ${[...events]
            .reverse()
            .map(
              (e) => `<li><span class="ord-small">${when(e.at)}</span><span>${esc(e.text || STATUS_LABEL[e.status as OrderStatus] || e.kind)}${
                e.by && e.by !== 'customer' && e.by !== 'system' ? ` <span class="ord-small">· ${esc(e.by)}</span>` : ''
              }${e.public ? '' : ' <span class="ord-small">· private</span>'}</span></li>`,
            )
            .join('')}
        </ul>
      </section>`;

    dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-copy-address]')?.addEventListener('click', async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      try {
        await navigator.clipboard.writeText(`${o.name}\n${address}\n${showPhone(o.phone)}`);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Copy failed';
      }
    });
    const msgBox = dialog.querySelector<HTMLTextAreaElement>('[data-msg]')!;
    const wa = dialog.querySelector<HTMLAnchorElement>('[data-wa]')!;
    msgBox.addEventListener('input', () => (wa.href = waLink(o, msgBox.value)));
    dialog.querySelector('[data-print]')!.addEventListener('click', () => printReceipt(o));
    const form = dialog.querySelector<HTMLFormElement>('[data-form]')!;
    dialog.querySelector<HTMLButtonElement>('[data-next]')?.addEventListener('click', (e) => {
      (form.elements.namedItem('status') as HTMLSelectElement).value = (e.currentTarget as HTMLButtonElement).dataset.next!;
      form.requestSubmit();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = form.elements as any;
      const body: Record<string, unknown> = {
        status: f.status.value,
        payment_status: f.payment_status.value,
        courier: f.courier.value,
        tracking_no: f.tracking_no.value,
        tracking_url: f.tracking_url.value.trim(),
        admin_notes: f.admin_notes.value,
        note: f.note.value,
        note_public: f.note_public.checked,
      };
      const btns = form.querySelectorAll<HTMLButtonElement>('button');
      btns.forEach((b) => (b.disabled = true));
      try {
        const statusChanged = body.status !== o.status;
        current = await api<{ order: Order; events: OrderEvent[] }>('PATCH', `orders/${o.id}`, body);
        renderDialog();
        dialog.querySelector('.ord-msg')?.closest('section')?.scrollIntoView({ block: 'nearest' });
        say(statusChanged ? `${o.number} moved to ${STATUS_LABEL[current.order.status]}. Send the customer the WhatsApp update below.` : `${o.number} saved.`);
        load();
      } catch (err) {
        btns.forEach((b) => (b.disabled = false));
        fail(err);
      }
    });
  }

  function printReceipt(o: Order) {
    const s = settings();
    const a = s.address ?? {};
    const shopAddress = [a.line1, a.line2, [a.city, a.state, a.pin].filter(Boolean).join(', ')].filter(Boolean).join(', ');
    const item = o.data.items[0];
    const row = (label: string, value: string, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td>${label}</td><td class="right">${value}</td></tr>`;
    const body = `
      <h1>${esc(brand())}</h1>
      <p class="muted">${esc(shopAddress)}${s.phone_display ? ` · ${esc(s.phone_display)}` : ''}</p>
      <h2>Receipt · Order ${esc(o.number)}</h2>
      <p>Date: ${esc(new Date(o.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }))}</p>
      <table>
        <thead><tr><th>Item</th><th class="right">Amount</th></tr></thead>
        <tbody>
          ${item ? row(`${esc(item.name)}<br><span class="small muted">${esc(item.size)} · ${esc(item.finish_label)}</span>`, formatINR(o.subtotal)) : ''}
          ${o.discount ? row(`${esc(o.data.deal?.label ?? 'Discount')}${o.deal_code ? ` (${esc(o.deal_code)})` : ''}`, `−${formatINR(o.discount)}`) : ''}
          ${row('Shipping', o.shipping ? formatINR(o.shipping) : 'Free')}
          ${row('<strong>Total</strong>', `<strong>${formatINR(o.total)}</strong>`)}
        </tbody>
      </table>
      <p style="margin-top:8px">Payment: <strong>${esc(PAYMENT_LABEL[o.payment_status])}</strong></p>
      <h2>Deliver to</h2>
      <p>${esc(o.name)}<br>${esc(o.address)}${o.address ? '<br>' : ''}${esc([o.city, o.state, o.pincode].filter(Boolean).join(', '))}<br>${esc(showPhone(o.phone))}</p>
      <div class="divider"></div>
      <p class="small">Thank you for your order! Track it at ${esc(trackUrl(o))}</p>`;
    printHtml(body, { title: `${o.number} receipt`, paper: 'A5' });
  }

  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    load();
  });
  $('#ord-refresh').addEventListener('click', load);
  $('#tab-orders').addEventListener('click', load);
  load();
}
