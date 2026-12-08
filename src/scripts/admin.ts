// Admin page logic (Worker photofram-admin): edit the brand settings, frame
// templates, reviews and FAQs stored in D1, through /api/admin/*. Cloudflare
// Access signs people in before the page loads, and the Worker checks the
// Access token on every request; this script just gives the API a friendly face.
import localTemplates from '../data/templates.json';
import localSettings from '../data/settings.json';
import { slotPath, type FrameTemplate } from '../lib/templates';
import { DEFAULT_CATEGORIES } from '../lib/categories';
import { initOrders } from './admin-orders';

async function api<T = unknown>(method: string, path: string, body?: unknown, contentType = 'application/json'): Promise<T> {
  const expired = new Error('Your sign-in has expired. Reload the page to sign in again.');
  let res: Response;
  try {
    res = await fetch(`/api/admin/${path}`, {
      method,
      // The custom header means another site can't send these requests for you.
      headers: { 'X-Admin': '1', ...(body !== undefined && { 'Content-Type': contentType }) },
      body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : (body as BodyInit),
    });
  } catch {
    // An expired Access session redirects to the sign-in page on another
    // address, which the browser blocks for fetch.
    throw expired;
  }
  if (res.redirected || res.status === 401) throw expired;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const msgEl = $('#msg');

function say(text: string, ok = true) {
  msgEl.textContent = text;
  msgEl.className = `admin-msg ${ok ? 'admin-msg--ok' : 'admin-msg--err'}`;
  msgEl.hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => (msgEl.hidden = true), 6000);
}

const fail = (err: unknown) => {
  console.error(err);
  say(err instanceof Error ? err.message : String(err), false);
};

// ---------- data ----------

type ItemRow = { id: string; kind: 'review' | 'faq'; position: number; hidden: boolean; data: Record<string, unknown> };
type TplRow = { id: string; slug: string; position: number; hidden: boolean; data: Record<string, unknown> };

let settings: Record<string, any> = {};
// Uploaded images are served by the public site (/media/...), not this admin address.
let siteUrl = '';
const mediaUrl = (p: string) => (p && p.startsWith('/') ? `${siteUrl}${p}` : p);
let items: ItemRow[] = [];
let templates: TplRow[] = [];

async function loadAll() {
  const res = await api<{ settings: Record<string, any>; items: ItemRow[]; templates: TplRow[]; siteUrl: string; email: string }>('GET', 'content');
  settings = res.settings ?? {};
  items = res.items;
  templates = res.templates;
  siteUrl = (res.siteUrl || '').replace(/\/$/, '');
  if (res.siteUrl) ($('#view-site') as HTMLAnchorElement).href = res.siteUrl;
  $('#who').textContent = res.email ? `Signed in as ${res.email}` : '';
  fillSettingsForm();
  fillQuality();
  fillOffers();
  fillReferral();
  renderFinishes();
  renderItems();
  renderTemplates();
}

// ---------- settings ----------

// "Name | optional description" per line → ordered names + descriptions.
function parseCategories(text: string) {
  const categories: string[] = [];
  const category_descriptions: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const [name, ...rest] = line.split('|');
    const n = name.trim();
    if (!n || categories.includes(n)) continue;
    categories.push(n);
    const d = rest.join('|').trim();
    if (d) category_descriptions[n] = d;
  }
  return { categories, category_descriptions };
}

const currentCategories = (): string[] =>
  Array.isArray(settings.categories) && settings.categories.length ? settings.categories : DEFAULT_CATEGORIES;

const sForm = $('#settings-form') as unknown as HTMLFormElement;

function fillSettingsForm() {
  const f = sForm.elements as any;
  f.brand_name.value = settings.brand_name ?? 'Framore';
  f.tagline.value = settings.tagline ?? '';
  f.whatsapp.value = settings.whatsapp ?? '';
  f.phone_display.value = settings.phone_display ?? '';
  f.upi_id.value = settings.upi_id ?? '';
  f.instagram.value = settings.instagram ?? '';
  f.facebook_url.value = settings.facebook_url ?? '';
  f.color_primary.value = settings.colors?.primary ?? '#b81d24';
  f.color_primary_hover.value = settings.colors?.primary_hover ?? '#961820';
  f.color_tint.value = settings.colors?.tint ?? '#fbeaea';
  f.color_background.value = settings.colors?.background ?? '#ffffff';
  f.blush_primary.value = settings.colors_blush?.primary ?? '#d6365a';
  f.blush_primary_hover.value = settings.colors_blush?.primary_hover ?? '#b92a4b';
  f.blush_tint.value = settings.colors_blush?.tint ?? '#ffe3e8';
  f.blush_background.value = settings.colors_blush?.background ?? '#fff5f6';
  f.default_look.value = settings.default_look === 'blush' ? 'blush' : 'classic';
  const descs: Record<string, string> = settings.category_descriptions ?? {};
  f.categories.value = currentCategories()
    .map((c) => (descs[c] ? `${c} | ${descs[c]}` : c))
    .join('\n');
  f.announcement.value = settings.announcement ?? '';
  f.hours.value = settings.hours ?? '';
  f.ship_flat.value = settings.shipping?.flat_fee ?? 50;
  f.ship_free.value = settings.shipping?.free_above ?? 299;
  f.ship_processing.value = settings.shipping?.processing_days ?? '1-2 business days';
  f.ship_lead.value = settings.shipping?.occasion_lead_days ?? 15;
  f.addr1.value = settings.address?.line1 ?? '';
  f.addr2.value = settings.address?.line2 ?? '';
  f.city.value = settings.address?.city ?? '';
  f.state.value = settings.address?.state ?? '';
  f.pin.value = settings.address?.pin ?? '';
  $('#logo-now').textContent = settings.logo ? `Current: ${settings.logo}` : 'No logo yet (brand name is shown instead).';
}

// Stores the image in R2 (photofram-media); returns its path on the public site (/media/...).
async function uploadMedia(file: File, prefix: string): Promise<string> {
  const res = await api<{ url: string }>('POST', `media?prefix=${encodeURIComponent(prefix)}`, file, file.type || 'application/octet-stream');
  return res.url;
}

sForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = sForm.elements as any;
    const logoFile: File | undefined = f.logo_file.files?.[0];
    const logo = logoFile && logoFile.size ? await uploadMedia(logoFile, 'logo') : settings.logo ?? '';
    settings = {
      ...settings,
      brand_name: f.brand_name.value.trim(),
      tagline: f.tagline.value.trim(),
      whatsapp: f.whatsapp.value.replace(/\D/g, ''),
      phone_display: f.phone_display.value.trim(),
      upi_id: f.upi_id.value.trim().replace(/\s+/g, ''),
      instagram: f.instagram.value.trim().replace(/^@/, ''),
      facebook_url: f.facebook_url.value.trim(),
      logo,
      colors: {
        primary: f.color_primary.value,
        primary_hover: f.color_primary_hover.value,
        tint: f.color_tint.value,
        background: f.color_background.value,
      },
      colors_blush: {
        primary: f.blush_primary.value,
        primary_hover: f.blush_primary_hover.value,
        tint: f.blush_tint.value,
        background: f.blush_background.value,
      },
      default_look: f.default_look.value === 'blush' ? 'blush' : 'classic',
      ...parseCategories(f.categories.value as string),
      announcement: f.announcement.value.trim(),
      hours: f.hours.value.trim(),
      shipping: {
        flat_fee: Number(f.ship_flat.value) || 0,
        free_above: Number(f.ship_free.value) || 0,
        processing_days: f.ship_processing.value.trim(),
        occasion_lead_days: Number(f.ship_lead.value) || 15,
      },
      address: {
        line1: f.addr1.value.trim(),
        line2: f.addr2.value.trim(),
        city: f.city.value.trim(),
        state: f.state.value.trim(),
        pin: f.pin.value.trim(),
      },
    };
    await api('PUT', 'settings', settings);
    f.logo_file.value = '';
    fillSettingsForm();
    say('Details saved. They are live on the site now.');
  } catch (err) {
    fail(err);
  }
});

// ---------- templates ----------

const tplDialog = $('#tpl-dialog') as HTMLDialogElement;
const tplForm = $('#tpl-form') as unknown as HTMLFormElement;
let editingId: string | null = null;

const starterSelect = $('#tpl-starter') as unknown as HTMLSelectElement;
for (const t of localTemplates.templates) {
  const opt = document.createElement('option');
  opt.value = t.slug;
  opt.textContent = t.name;
  starterSelect.append(opt);
}

function designJsonOf(data: Record<string, unknown>) {
  const { name, slug, category, categories, description, preview, ...design } = data as any;
  return design;
}

function svgPreview(design: any): string {
  try {
    const W = (design.aspect?.w ?? 2) * 100;
    const H = (design.aspect?.h ?? 3) * 100;
    const slots = (design.slots ?? [])
      .map(
        (s: any, i: number) =>
          `<path d="${slotPath(s.shape, s.x * W, s.y * H, s.w * W, s.h * H)}" fill="${['#cfd6e4', '#dbcfe4', '#cfe4d9', '#e4d9cf'][i % 4]}"/>`,
      )
      .join('');
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;border:1px solid var(--line);border-radius:6px;background:${design.background ?? '#fff'}">${slots}</svg>`;
  } catch {
    return '<p style="color:#991b1b">Invalid design JSON</p>';
  }
}

// Category tick boxes: the owner's list, plus any category this layout already has.
function renderCategoryChoices(selected: string[]) {
  const box = $('#tpl-cat-list');
  box.innerHTML = '';
  const all = [...new Set([...currentCategories(), ...selected])];
  for (const c of all) {
    const label = document.createElement('label');
    label.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-weight:500';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'cat';
    input.value = c;
    input.checked = selected.includes(c);
    label.append(input, document.createTextNode(c));
    box.append(label);
  }
}

function openTplDialog(row?: TplRow, base?: FrameTemplate) {
  editingId = row?.id ?? null;
  const d: any = row?.data ?? base ?? {
    name: '',
    category: 'Collage',
    categories: ['Collage'],
    description: '',
    aspect: { w: 2, h: 3 },
    background: '#ffffff',
    slots: [{ id: 'p1', x: 0.08, y: 0.06, w: 0.84, h: 0.72, shape: 'rect' }],
    texts: [],
    sizes: ['8 × 12 in'],
    finishes: [
      { id: 'black', label: 'Black frame', color: '#1c1c1c', group: 'framed' },
      { id: 'canvas', label: 'Gallery wrap canvas', color: null, group: 'canvas' },
    ],
    pricing: { framed: { '8 × 12 in': 749 }, canvas: { '8 × 12 in': 1199 } },
  };
  const f = tplForm.elements as any;
  f.name.value = d.name ?? '';
  f.slug.value = row?.slug ?? d.slug ?? '';
  renderCategoryChoices(Array.isArray(d.categories) && d.categories.length ? d.categories : [d.category ?? 'Collage']);
  f.description.value = d.description ?? '';
  f.json.value = JSON.stringify(designJsonOf(d), null, 2);
  renderPriceTable(designJsonOf(d));
  f.preview_file.value = '';
  $('#tpl-preview').innerHTML = svgPreview(designJsonOf(d));
  tplDialog.showModal();
}

// ---- price table: one row per size, one column per price type (framed / canvas) ----

const priceTable = $('#tpl-prices') as unknown as HTMLTableElement;
const jsonBox = () => (tplForm.elements as any).json as HTMLTextAreaElement;
const GROUP_LABEL: Record<string, string> = { framed: 'Framed', canvas: 'Canvas' };
const groupLabel = (g: string) => GROUP_LABEL[g] ?? g.charAt(0).toUpperCase() + g.slice(1);
const groupsOf = (design: any): string[] => [...new Set<string>((design.finishes ?? []).map((f: any) => f.group).filter(Boolean))];

function renderPriceTable(design: any) {
  const sizes: string[] = Array.isArray(design.sizes) ? design.sizes : [];
  const groups = groupsOf(design);
  priceTable.innerHTML = '';
  if (!sizes.length || !groups.length) {
    priceTable.innerHTML = '<tbody><tr><td class="muted">Add sizes and finishes in the design settings first.</td></tr></tbody>';
    return;
  }
  const head = priceTable.createTHead().insertRow();
  for (const g of ['Size', ...groups]) {
    const th = document.createElement('th');
    th.textContent = g === 'Size' ? g : groupLabel(g);
    if (g !== 'Size') th.title = (design.finishes ?? []).filter((f: any) => f.group === g).map((f: any) => f.label).join(', ');
    head.append(th);
  }
  const body = priceTable.createTBody();
  for (const size of sizes) {
    const tr = body.insertRow();
    tr.insertCell().textContent = size;
    for (const g of groups) {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.step = '1';
      input.inputMode = 'numeric';
      input.required = true;
      input.dataset.size = size;
      input.dataset.group = g;
      input.setAttribute('aria-label', `${groupLabel(g)} price for ${size}`);
      const v = design.pricing?.[g]?.[size];
      input.value = typeof v === 'number' ? String(v) : '';
      input.addEventListener('input', syncPricesToJson);
      tr.insertCell().append(input);
    }
  }
}

/** Prices typed in the table; `strict` stops on an empty or invalid box. */
function readPriceTable(strict: boolean): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const input of priceTable.querySelectorAll<HTMLInputElement>('input')) {
    const { size = '', group = '' } = input.dataset;
    const v = Math.round(Number(input.value));
    if (!input.value.trim() || !(v > 0)) {
      if (strict) throw new Error(`Enter a price for ${size} (${groupLabel(group)}).`);
      continue;
    }
    (out[group] ??= {})[size] = v;
  }
  return out;
}

// Keep the design settings in step with the table, so both always agree.
function syncPricesToJson() {
  try {
    const design = JSON.parse(jsonBox().value);
    design.pricing = readPriceTable(false);
    jsonBox().value = JSON.stringify(design, null, 2);
  } catch {
    /* design settings are mid-edit; the table is read again on save */
  }
}

tplForm.querySelector('[name=json]')!.addEventListener('input', () => {
  try {
    const design = JSON.parse((tplForm.elements as any).json.value);
    $('#tpl-preview').innerHTML = svgPreview(design);
    renderPriceTable(design);
  } catch {
    $('#tpl-preview').innerHTML = '<p style="color:#991b1b">Invalid JSON…</p>';
  }
});

$('#tpl-new').addEventListener('click', () => openTplDialog());
$('#tpl-copy').addEventListener('click', () => {
  const starter = localTemplates.templates.find((t) => t.slug === starterSelect.value) as FrameTemplate | undefined;
  if (starter) openTplDialog(undefined, starter);
});

const copyAllBtn = $('#tpl-copy-all') as HTMLButtonElement;
copyAllBtn.addEventListener('click', async () => {
  const have = new Set(templates.map((t) => t.slug));
  const missing = localTemplates.templates.filter((t) => !have.has(t.slug));
  if (!missing.length) return say('All the starter layouts are already in your list.');
  if (!confirm(`Copy ${missing.length} starter layouts into your list? The site keeps showing them with the same prices; you can then change them.`)) return;
  copyAllBtn.disabled = true;
  copyAllBtn.textContent = 'Copying…';
  try {
    // One at a time, so they keep the starter order.
    for (const t of missing) await api('POST', 'templates', { slug: t.slug, data: t });
    await loadAll();
    say(`Copied ${missing.length} layouts. You can now change their prices.`);
  } catch (err) {
    await loadAll().catch(() => {});
    fail(err);
  } finally {
    copyAllBtn.disabled = false;
    copyAllBtn.textContent = 'Copy all starters';
  }
});

tplForm.addEventListener('submit', async (e) => {
  if ((e.submitter as HTMLButtonElement)?.value !== 'save') return;
  e.preventDefault();
  try {
    const f = tplForm.elements as any;
    let design: any;
    try {
      design = JSON.parse(f.json.value);
    } catch {
      throw new Error('The design settings have a typing mistake. Open “Design settings (advanced)” and check it.');
    }
    design.pricing = readPriceTable(true);
    const chosen = [...tplForm.querySelectorAll<HTMLInputElement>('input[name=cat]:checked')].map((c) => c.value);
    if (!chosen.length) throw new Error('Tick at least one category for this template.');
    const previewFile: File | undefined = f.preview_file.files?.[0];
    const existing = editingId ? templates.find((t) => t.id === editingId) : undefined;
    const preview =
      previewFile && previewFile.size ? await uploadMedia(previewFile, `tpl-${f.slug.value}`) : (existing?.data as any)?.preview;
    const data = {
      ...design,
      name: f.name.value.trim(),
      slug: f.slug.value.trim(),
      category: chosen[0],
      categories: chosen,
      description: f.description.value.trim(),
      ...(preview ? { preview } : {}),
    };
    await api('POST', 'templates', { id: editingId ?? undefined, slug: data.slug, data });
    tplDialog.close();
    await loadAll();
    say('Template saved. It is live on the site now.');
  } catch (err) {
    fail(err);
  }
});

function renderTemplates() {
  fillBulkChoices();
  const list = $('#tpl-list');
  list.innerHTML = '';
  if (!templates.length) {
    list.innerHTML = '<p class="muted" style="font-size:0.9rem;margin:12px 0 0">No templates yet — the site shows the built-in starter set.</p>';
    return;
  }
  for (const row of templates) {
    const d: any = row.data;
    const div = document.createElement('div');
    div.className = `admin-item${row.hidden ? ' is-hidden' : ''}`;
    div.innerHTML = `
      <div class="admin-item__body">
        <p class="admin-item__name"></p>
        <p class="muted"></p>
      </div>
      <button class="btn btn--ghost btn--sm" data-act="edit" type="button">Edit</button>
      <button class="btn btn--ghost btn--sm" data-act="hide" type="button">${row.hidden ? 'Show' : 'Hide'}</button>
      <button class="btn btn--ghost btn--sm" data-act="del" type="button">Delete</button>`;
    div.querySelector('.admin-item__name')!.textContent = d.name ?? row.slug;
    const cats = Array.isArray(d.categories) && d.categories.length ? d.categories.join(', ') : (d.category ?? '');
    div.querySelector('p + p')!.textContent = `/frames/${row.slug} · ${(d.slots ?? []).length} photos · ${cats}`;
    div.querySelector('[data-act=edit]')!.addEventListener('click', () => openTplDialog(row));
    div.querySelector('[data-act=hide]')!.addEventListener('click', async () => {
      api('PATCH', `templates/${encodeURIComponent(row.id)}`, { hidden: !row.hidden }).then(loadAll).catch(fail);
    });
    div.querySelector('[data-act=del]')!.addEventListener('click', async () => {
      if (!confirm(`Delete template "${d.name ?? row.slug}"?`)) return;
      api('DELETE', `templates/${encodeURIComponent(row.id)}`).then(loadAll).catch(fail);
    });
    list.append(div);
  }
}

// ---------- change prices for all frames ----------

const bulkForm = $('#bulk-form') as unknown as HTMLFormElement;
const bulkPreview = $('#bulk-preview');
type PriceChange = { row: TplRow; size: string; group: string; from: number; to: number };
let pendingChanges: PriceChange[] = [];

function fillSelect(sel: HTMLSelectElement, first: string, values: string[]) {
  const keep = sel.value;
  sel.innerHTML = '';
  sel.append(new Option(first, ''));
  for (const v of values) sel.append(new Option(v, v));
  sel.value = values.includes(keep) ? keep : '';
}

function fillBulkChoices() {
  const f = bulkForm.elements as any;
  const cats = new Set<string>();
  const sizes = new Set<string>();
  for (const row of templates) {
    const d: any = row.data;
    for (const c of Array.isArray(d.categories) && d.categories.length ? d.categories : [d.category]) if (c) cats.add(c);
    for (const s of d.sizes ?? []) sizes.add(s);
  }
  fillSelect(f.cat, 'All layouts', [...cats]);
  fillSelect(f.size, 'All sizes', [...sizes]);
}

function newPrice(old: number, mode: string, amount: number, endIn9: boolean) {
  let v =
    mode === 'pct-up' ? old * (1 + amount / 100)
    : mode === 'pct-down' ? old * (1 - amount / 100)
    : mode === 'amt-up' ? old + amount
    : mode === 'amt-down' ? old - amount
    : amount;
  // Up to the next price ending in 9 (823 → 829, 749 stays 749).
  v = endIn9 ? Math.ceil((v + 1) / 10) * 10 - 1 : Math.round(v);
  return Math.max(1, v);
}

const hideBulkPreview = () => {
  bulkPreview.hidden = true;
  pendingChanges = [];
};
bulkForm.addEventListener('input', hideBulkPreview);
$('#bulk-cancel').addEventListener('click', hideBulkPreview);

bulkForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!templates.length) return say('Your list has no layouts yet. Click “Copy all starters” first, then change prices here.', false);
  const f = bulkForm.elements as any;
  const amount = Number(f.amount.value);
  if (!(amount >= 0)) return say('Enter an amount.', false);
  if (f.mode.value === 'set' && amount < 1) return say('Enter the new price in ₹.', false);
  const changes: PriceChange[] = [];
  for (const row of templates) {
    const d: any = row.data;
    const cats: string[] = Array.isArray(d.categories) && d.categories.length ? d.categories : [d.category];
    if (f.cat.value && !cats.includes(f.cat.value)) continue;
    for (const [group, bySize] of Object.entries<Record<string, number>>(d.pricing ?? {})) {
      if (f.group.value && group !== f.group.value) continue;
      for (const [size, from] of Object.entries(bySize)) {
        if (f.size.value && size !== f.size.value) continue;
        const to = newPrice(from, f.mode.value, amount, f.nine.checked);
        if (to !== from) changes.push({ row, size, group, from, to });
      }
    }
  }
  pendingChanges = changes;
  const table = $('#bulk-table') as unknown as HTMLTableElement;
  table.innerHTML = '';
  const layouts = new Set(changes.map((c) => c.row.id)).size;
  $('#bulk-summary').textContent = changes.length
    ? `${changes.length} price${changes.length === 1 ? '' : 's'} will change in ${layouts} layout${layouts === 1 ? '' : 's'}:`
    : 'Nothing would change with these choices.';
  ($('#bulk-apply') as HTMLButtonElement).hidden = !changes.length;
  if (changes.length) {
    const head = table.createTHead().insertRow();
    for (const t of ['Layout', 'Now', 'New']) {
      const th = document.createElement('th');
      th.textContent = t;
      head.append(th);
    }
    const body = table.createTBody();
    for (const c of changes) {
      const tr = body.insertRow();
      const name = tr.insertCell();
      name.className = 'price-table__name';
      const small = document.createElement('small');
      small.textContent = `${c.size} · ${groupLabel(c.group)}`;
      name.append(String((c.row.data as any).name ?? c.row.slug), document.createElement('br'), small);
      tr.insertCell().textContent = `₹${c.from.toLocaleString('en-IN')}`;
      const td = tr.insertCell();
      td.textContent = `₹${c.to.toLocaleString('en-IN')}`;
      td.className = c.to > c.from ? 'is-up' : 'is-down';
    }
  }
  bulkPreview.hidden = false;
});

$('#bulk-apply').addEventListener('click', async () => {
  const changes = pendingChanges;
  if (!changes.length) return;
  if (!confirm(`Change ${changes.length} prices on the live site now?`)) return;
  const btn = $('#bulk-apply') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const byRow = new Map<string, PriceChange[]>();
    for (const c of changes) byRow.set(c.row.id, [...(byRow.get(c.row.id) ?? []), c]);
    for (const list of byRow.values()) {
      const row = list[0].row;
      const data: any = structuredClone(row.data);
      for (const c of list) data.pricing[c.group][c.size] = c.to;
      await api('POST', 'templates', { id: row.id, slug: row.slug, data });
    }
    hideBulkPreview();
    await loadAll();
    say(`Updated ${changes.length} prices in ${byRow.size} layouts. They are live on the site now.`);
  } catch (err) {
    await loadAll().catch(() => {});
    fail(err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Apply';
  }
});

// ---------- reviews & FAQs ----------

function renderItems() {
  for (const kind of ['review', 'faq'] as const) {
    const list = $(`#${kind}-list`);
    list.innerHTML = '';
    for (const row of items.filter((i) => i.kind === kind)) {
      const d: any = row.data;
      const div = document.createElement('div');
      div.className = `admin-item${row.hidden ? ' is-hidden' : ''}`;
      // A customer's review stays hidden until approved here.
      const waiting = kind === 'review' && d.source === 'customer' && row.hidden;
      div.innerHTML = `
        <div class="admin-item__body">
          <p class="admin-item__name"></p>
          <p class="muted"></p>
          <p class="admin-item__meta" style="margin:4px 0 0;font-size:0.82rem"></p>
        </div>
        <button class="btn ${waiting ? 'btn--primary' : 'btn--ghost'} btn--sm" data-act="hide" type="button">${waiting ? 'Approve' : row.hidden ? 'Show' : 'Hide'}</button>
        <button class="btn btn--ghost btn--sm" data-act="del" type="button">Delete</button>`;
      div.querySelector('.admin-item__name')!.textContent = kind === 'review' ? `${d.name} · ${'★'.repeat(d.rating ?? 5)}` : d.q;
      div.querySelector('p + p')!.textContent = kind === 'review' ? d.text : d.a;
      const meta = div.querySelector<HTMLElement>('.admin-item__meta')!;
      if (kind === 'review') {
        const bits = [
          d.source === 'customer' ? `From a customer${d.submitted_at ? `, ${new Date(d.submitted_at).toLocaleDateString('en-IN')}` : ''}` : 'Added by you',
          d.layout ? `Frame: ${d.layout}` : '',
          waiting ? 'Waiting for approval' : row.hidden ? 'Hidden' : 'Shown on the site',
        ].filter(Boolean);
        meta.textContent = bits.join(' · ');
        meta.style.color = waiting ? '#a3141f' : '';
        if (d.photo) {
          const img = document.createElement('img');
          img.src = mediaUrl(d.photo);
          img.alt = '';
          img.style.cssText = 'width:72px;height:54px;object-fit:cover;border-radius:8px;flex:none';
          div.prepend(img);
        }
      } else meta.remove();
      div.querySelector('[data-act=hide]')!.addEventListener('click', async () => {
        api('PATCH', `items/${encodeURIComponent(row.id)}`, { hidden: !row.hidden }).then(loadAll).catch(fail);
      });
      div.querySelector('[data-act=del]')!.addEventListener('click', async () => {
        if (!confirm('Delete this item?')) return;
        api('DELETE', `items/${encodeURIComponent(row.id)}`).then(loadAll).catch(fail);
      });
      list.append(div);
    }
  }
  const waitingCount = items.filter((i) => i.kind === 'review' && (i.data as any).source === 'customer' && i.hidden).length;
  $('#review-waiting').textContent = waitingCount ? `${waitingCount} waiting for approval` : '';
  const badge = $('#tab-badge-reviews');
  badge.textContent = String(waitingCount);
  badge.hidden = !waitingCount;
}

async function addItem(kind: 'review' | 'faq', data: Record<string, unknown>) {
  await api('POST', 'items', { kind, data });
  await loadAll();
}

$('#review-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target as HTMLFormElement);
  try {
    await addItem('review', { name: f.get('name'), rating: Number(f.get('rating')), text: f.get('text') });
    (e.target as HTMLFormElement).reset();
  } catch (err) {
    fail(err);
  }
});

$('#faq-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target as HTMLFormElement);
  try {
    await addItem('faq', { q: f.get('q'), a: f.get('a') });
    (e.target as HTMLFormElement).reset();
  } catch (err) {
    fail(err);
  }
});

loadAll().catch(fail);

// ---------- quality & craftsmanship ----------

type QualityItem = { id: string; title: string; text: string; image: string };
const qForm = $('#quality-form') as unknown as HTMLFormElement;
let qualityItems: QualityItem[] = [];
// Photos picked but not uploaded yet, by item id (uploaded on save).
const pendingPhotos = new Map<string, File>();

function fillQuality() {
  const q = settings.quality && Array.isArray(settings.quality.items) ? settings.quality : localSettings.quality;
  (qForm.elements as any).heading.value = q.heading ?? '';
  (qForm.elements as any).intro.value = q.intro ?? '';
  qualityItems = q.items.map((i: any) => ({ id: String(i.id || crypto.randomUUID()), title: i.title ?? '', text: i.text ?? '', image: i.image ?? '' }));
  pendingPhotos.clear();
  renderQuality();
}

function renderQuality() {
  const list = $('#quality-list');
  list.innerHTML = '';
  qualityItems.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'admin-item';
    row.style.cssText = 'align-items:flex-start;gap:14px';
    const pending = pendingPhotos.get(item.id);
    const thumbSrc = pending ? URL.createObjectURL(pending) : mediaUrl(item.image);
    row.innerHTML = `
      <div style="width:88px;flex:none">
        <div class="q-thumb" style="width:88px;height:66px;border-radius:8px;border:1px solid var(--line);background:var(--surface-2) center/cover no-repeat;display:grid;place-items:center;font-size:0.75rem;color:var(--muted)"></div>
      </div>
      <div class="admin-item__body" style="display:grid;gap:8px;flex:1;min-width:0">
        <input class="q-title" placeholder="Title" style="font:inherit;font-weight:600;border:1px solid var(--line);border-radius:8px;padding:7px 10px" />
        <textarea class="q-text" rows="2" placeholder="Short description" style="font:inherit;font-size:0.92rem;border:1px solid var(--line);border-radius:8px;padding:7px 10px"></textarea>
        <div class="admin-actions" style="gap:6px;flex-wrap:wrap">
          <label class="btn btn--ghost btn--sm" style="cursor:pointer">Choose photo<input class="q-file" type="file" accept="image/*" hidden /></label>
          <button type="button" class="btn btn--ghost btn--sm" data-act="nophoto">Remove photo</button>
          <button type="button" class="btn btn--ghost btn--sm" data-act="up" aria-label="Move up">Up</button>
          <button type="button" class="btn btn--ghost btn--sm" data-act="down" aria-label="Move down">Down</button>
          <button type="button" class="btn btn--ghost btn--sm" data-act="del">Delete point</button>
        </div>
      </div>`;
    const thumb = row.querySelector<HTMLElement>('.q-thumb')!;
    if (thumbSrc) thumb.style.backgroundImage = `url("${thumbSrc}")`;
    else thumb.textContent = 'Icon';
    const title = row.querySelector<HTMLInputElement>('.q-title')!;
    const text = row.querySelector<HTMLTextAreaElement>('.q-text')!;
    title.value = item.title;
    text.value = item.text;
    title.addEventListener('input', () => (item.title = title.value));
    text.addEventListener('input', () => (item.text = text.value));
    row.querySelector<HTMLInputElement>('.q-file')!.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        pendingPhotos.set(item.id, file);
        renderQuality();
      }
    });
    row.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) =>
      b.addEventListener('click', () => {
        const act = b.dataset.act;
        if (act === 'nophoto') {
          item.image = '';
          pendingPhotos.delete(item.id);
        } else if (act === 'up' && idx > 0) {
          [qualityItems[idx - 1], qualityItems[idx]] = [qualityItems[idx], qualityItems[idx - 1]];
        } else if (act === 'down' && idx < qualityItems.length - 1) {
          [qualityItems[idx + 1], qualityItems[idx]] = [qualityItems[idx], qualityItems[idx + 1]];
        } else if (act === 'del') {
          if (!confirm(`Delete "${item.title || 'this point'}"?`)) return;
          qualityItems.splice(idx, 1);
          pendingPhotos.delete(item.id);
        }
        renderQuality();
      }),
    );
    list.append(row);
  });
}

$('#quality-add').addEventListener('click', () => {
  qualityItems.push({ id: crypto.randomUUID(), title: '', text: '', image: '' });
  renderQuality();
  ($('#quality-list').lastElementChild?.querySelector('.q-title') as HTMLInputElement | null)?.focus();
});

qForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    for (const item of qualityItems) {
      const file = pendingPhotos.get(item.id);
      if (file) item.image = await uploadMedia(file, `quality-${item.id.slice(0, 12)}`);
    }
    pendingPhotos.clear();
    const f = qForm.elements as any;
    settings = {
      ...settings,
      quality: {
        heading: f.heading.value.trim(),
        intro: f.intro.value.trim(),
        items: qualityItems
          .map((i) => ({ id: i.id, title: i.title.trim(), text: i.text.trim(), image: i.image }))
          .filter((i) => i.title),
      },
    };
    await api('PUT', 'settings', settings);
    fillQuality();
    say('Quality section saved. It is live on the site now.');
  } catch (err) {
    fail(err);
  }
});

// ---------- frame finishes (availability) ----------

// Every finish used by the live templates (or the starter set while there are none).
function allFinishes(): { id: string; label: string; color: string | null }[] {
  const source: any[] = templates.length ? templates.map((r) => r.data) : localTemplates.templates;
  const seen = new Map<string, { id: string; label: string; color: string | null }>();
  for (const t of source) for (const f of t.finishes ?? []) if (f?.id && !seen.has(f.id)) seen.set(f.id, { id: f.id, label: f.label ?? f.id, color: f.color ?? null });
  return [...seen.values()];
}

function renderFinishes() {
  const off: string[] = Array.isArray(settings.unavailable_finishes) ? settings.unavailable_finishes : [];
  const list = $('#finish-list');
  list.innerHTML = '';
  for (const f of allFinishes()) {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#fff;cursor:pointer';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = 'finish';
    box.value = f.id;
    box.checked = !off.includes(f.id);
    const sw = document.createElement('span');
    sw.style.cssText = `width:22px;height:22px;border-radius:5px;flex:none;box-shadow:inset 0 0 0 1px rgb(0 0 0 / .15);background:${f.color ?? 'repeating-linear-gradient(45deg,#efe9dc 0 3px,#e2d9c6 3px 5px)'}`;
    const name = document.createElement('span');
    name.style.cssText = 'flex:1;font-weight:600';
    name.textContent = f.label;
    const state = document.createElement('span');
    const paint = () => {
      state.textContent = box.checked ? 'Available' : 'Not available';
      state.style.cssText = `font-size:0.85rem;font-weight:600;color:${box.checked ? '#128c4a' : '#c0182a'}`;
    };
    box.addEventListener('change', paint);
    paint();
    row.append(box, sw, name, state);
    list.append(row);
  }
}

($('#finish-form') as unknown as HTMLFormElement).addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const off = [...document.querySelectorAll<HTMLInputElement>('#finish-list input[name=finish]')].filter((b) => !b.checked).map((b) => b.value);
    settings = { ...settings, unavailable_finishes: off };
    await api('PUT', 'settings', settings);
    renderFinishes();
    say(off.length ? `Saved. ${off.length} finish${off.length > 1 ? 'es are' : ' is'} now shown as not available.` : 'Saved. All finishes are available.');
  } catch (err) {
    fail(err);
  }
});

// ---------- offers & coupons ----------

type OfferRow = {
  id: string; title: string; description: string; code: string; kind: 'percent' | 'flat'; amount: number;
  min_order: number; max_discount: number; starts: string; ends: string; active: boolean; show_banner: boolean;
};
let offerRows: OfferRow[] = [];
const offerForm = $('#offer-form') as unknown as HTMLFormElement;

function fillOffers() {
  offerRows = (Array.isArray(settings.offers) ? settings.offers : []).map((o: any) => ({
    id: String(o.id || crypto.randomUUID()), title: o.title ?? '', description: o.description ?? '', code: o.code ?? '',
    kind: o.kind === 'flat' ? 'flat' : 'percent', amount: Number(o.amount) || 0, min_order: Number(o.min_order) || 0,
    max_discount: Number(o.max_discount) || 0, starts: o.starts ?? '', ends: o.ends ?? '', active: o.active !== false, show_banner: !!o.show_banner,
  }));
  renderOffers();
}

function renderOffers() {
  const list = $('#offer-list');
  list.innerHTML = offerRows.length ? '' : '<p class="muted" style="margin:0">No offers yet. Add one for a festival or a sale.</p>';
  offerRows.forEach((o, idx) => {
    const box = document.createElement('div');
    box.className = 'admin-card';
    box.style.cssText = 'margin:0 0 12px;padding:16px;background:var(--surface-2)';
    box.innerHTML = `
      <div class="admin-grid">
        <label class="admin-field">Offer title <input data-k="title" placeholder="Diwali Festival Offer" /></label>
        <label class="admin-field">Coupon code <input data-k="code" placeholder="DIWALI10" style="text-transform:uppercase" /></label>
        <label class="admin-field admin-field--wide">Short text (optional) <input data-k="description" placeholder="Light up your walls: 10% off every frame" /></label>
        <label class="admin-field">Discount type
          <select data-k="kind"><option value="percent">Percent off</option><option value="flat">Rupees off</option></select></label>
        <label class="admin-field">Discount amount <input data-k="amount" type="number" min="0" /></label>
        <label class="admin-field">Minimum order (₹, 0 for none) <input data-k="min_order" type="number" min="0" /></label>
        <label class="admin-field">Maximum discount (₹, 0 for no cap) <input data-k="max_discount" type="number" min="0" /></label>
        <label class="admin-field">Starts (optional) <input data-k="starts" type="date" /></label>
        <label class="admin-field">Ends (optional) <input data-k="ends" type="date" /></label>
        <label class="admin-field" style="display:flex;align-items:center;gap:8px"><input data-k="active" type="checkbox" style="width:auto;min-height:0" /> Active</label>
        <label class="admin-field" style="display:flex;align-items:center;gap:8px"><input data-k="show_banner" type="checkbox" style="width:auto;min-height:0" /> Show as banner at the top of the home page</label>
        <div class="admin-field--wide admin-actions"><button type="button" class="btn btn--ghost btn--sm" data-del>Delete offer</button></div>
      </div>`;
    box.querySelectorAll<HTMLInputElement>('[data-k]').forEach((el) => {
      const k = el.dataset.k as keyof OfferRow;
      if (el.type === 'checkbox') el.checked = !!o[k];
      else el.value = String(o[k] ?? '');
      el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
        const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 0 : k === 'code' ? el.value.toUpperCase().replace(/\s+/g, '') : el.value;
        (o as any)[k] = v;
      });
    });
    box.querySelector('[data-del]')!.addEventListener('click', () => {
      if (!confirm(`Delete "${o.title || o.code || 'this offer'}"?`)) return;
      offerRows.splice(idx, 1);
      renderOffers();
    });
    list.append(box);
  });
}

$('#offer-add').addEventListener('click', () => {
  offerRows.unshift({ id: crypto.randomUUID(), title: '', description: '', code: '', kind: 'percent', amount: 10, min_order: 0, max_discount: 0, starts: '', ends: '', active: true, show_banner: true });
  renderOffers();
  ($('#offer-list').querySelector('[data-k=title]') as HTMLInputElement | null)?.focus();
});

offerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const codes = new Set<string>();
    for (const o of offerRows) {
      o.code = o.code.toUpperCase().replace(/\s+/g, '');
      if (!o.title.trim() || !o.code || !(o.amount > 0)) throw new Error('Each offer needs a title, a code and a discount amount.');
      if (o.kind === 'percent' && o.amount > 90) throw new Error(`${o.code}: a percent discount must be 90 or less.`);
      if (o.starts && o.ends && o.ends < o.starts) throw new Error(`${o.code}: the end date is before the start date.`);
      if (codes.has(o.code)) throw new Error(`The code ${o.code} is used twice.`);
      codes.add(o.code);
    }
    settings = { ...settings, offers: offerRows.map((o) => ({ ...o, title: o.title.trim(), description: o.description.trim() })) };
    await api('PUT', 'settings', settings);
    fillOffers();
    say('Offers saved. They are live on the site now.');
  } catch (err) {
    fail(err);
  }
});

// ---------- refer a friend ----------

const refForm = $('#referral-form') as unknown as HTMLFormElement;

function fillReferral() {
  const r = { ...localSettings.referral, ...(settings.referral ?? {}) };
  const f = refForm.elements as any;
  f.enabled.checked = !!r.enabled;
  f.friend_kind.value = r.friend_kind === 'flat' ? 'flat' : 'percent';
  f.friend_amount.value = r.friend_amount ?? 10;
  f.min_order.value = r.min_order ?? 0;
  f.max_discount.value = r.max_discount ?? 0;
  f.reward_text.value = r.reward_text ?? '';
  void loadReferrers();
}

async function loadReferrers() {
  const box = $('#referrer-list');
  try {
    const { referrers } = await api<{ referrers: { code: string; name: string; phone: string; uses: number; created_at: string; last_used_at: string | null }[] }>('GET', 'referrals');
    if (!referrers.length) {
      box.innerHTML = '<p class="muted" style="margin:0">Nobody has asked for a referral link yet.</p>';
      return;
    }
    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;font-size:0.9rem';
    table.innerHTML = '<thead><tr style="text-align:left;color:var(--muted)"><th style="padding:6px 8px">Name</th><th style="padding:6px 8px">WhatsApp</th><th style="padding:6px 8px">Code</th><th style="padding:6px 8px">Orders started</th><th style="padding:6px 8px">Joined</th></tr></thead><tbody></tbody>';
    const tbody = table.querySelector('tbody')!;
    for (const r of referrers) {
      const tr = document.createElement('tr');
      tr.style.borderTop = '1px solid var(--line)';
      for (const v of [r.name, `+${r.phone}`, r.code, String(r.uses), new Date(r.created_at).toLocaleDateString('en-IN')]) {
        const td = document.createElement('td');
        td.style.padding = '8px';
        td.textContent = v;
        tr.append(td);
      }
      tbody.append(tr);
    }
    box.innerHTML = '';
    box.append(table);
  } catch (err) {
    box.textContent = err instanceof Error ? err.message : String(err);
  }
}

refForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = refForm.elements as any;
    const amount = Number(f.friend_amount.value) || 0;
    if (f.enabled.checked && !(amount > 0)) throw new Error('Set the friend\'s discount before turning Refer a friend on.');
    if (f.friend_kind.value === 'percent' && amount > 90) throw new Error('A percent discount must be 90 or less.');
    settings = {
      ...settings,
      referral: {
        enabled: f.enabled.checked,
        friend_kind: f.friend_kind.value === 'flat' ? 'flat' : 'percent',
        friend_amount: amount,
        min_order: Number(f.min_order.value) || 0,
        max_discount: Number(f.max_discount.value) || 0,
        reward_text: f.reward_text.value.trim(),
      },
    };
    await api('PUT', 'settings', settings);
    say(f.enabled.checked ? 'Refer a friend is on and live.' : 'Refer a friend is off.');
  } catch (err) {
    fail(err);
  }
});

// ---------- sections (tabs) ----------
// One section at a time instead of one long page; the open section is kept
// in the address (#offers) so a reload or a shared link opens it again.

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.admin-tabs__tab')];

function openTab(name: string, focus = false) {
  const tab = tabs.find((t) => t.dataset.tab === name) ?? tabs[0];
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  }
  if (focus) tab.focus();
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (location.hash !== `#${tab.dataset.tab}`) history.replaceState(null, '', `#${tab.dataset.tab}`);
}

tabs.forEach((t, i) => {
  t.addEventListener('click', () => {
    openTab(t.dataset.tab!);
    window.scrollTo({ top: 0 });
  });
  t.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step) openTab(tabs[(i + step + tabs.length) % tabs.length].dataset.tab!, true);
  });
});
window.addEventListener('hashchange', () => openTab(location.hash.slice(1)));

// Orders tab (its own module): loads its list when the tab opens.
initOrders({ api, say, fail, settings: () => settings, siteUrl: () => siteUrl });
openTab(location.hash.slice(1));
