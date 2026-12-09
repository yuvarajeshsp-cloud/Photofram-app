# Framore — personalised photo frame shop

An [Astro](https://astro.build) website where customers pick a frame
template, upload photos into its pre-defined slots, watch a **live canvas
preview**, see it on their wall (and in AR), and order on WhatsApp. Inspired
by made-to-order frame shops; all branding, templates and copy are our own.

Built from **rajesh-hub** (`templates/site`, `@rajesh-hub/tokens`,
`@rajesh-hub/web-growth` — vendored in `packages/`). Runs entirely on
Cloudflare. (The repo and Cloudflare resources keep the original `photofram` names.)

- **Brand and looks:** Framore logo and icons in `public/brand/`. Two colour looks, Classic and Blush (see `DESIGN.md`). A link with `?look=blush` (for example from ads aimed at women) opens the Blush look; visitors can switch in the footer or phone menu; the default is set in admin.
- **Offers, reviews, referrals (all set in admin):** festival/sale offers with coupon codes (% or ₹ off, minimum order, dates) shown as a banner at the top of the home page while live, checked by `POST /api/coupon` and applied on the design page; customer reviews from `/reviews` (`POST /api/reviews`, optional photo) wait hidden until approved; Refer a friend (`/refer`, `referrers` table) gives each customer a link whose friend discount is applied automatically and named in the WhatsApp order. Form posts are rate-limited per IP (`FORM_LIMITER`).
- **Orders (phase 1):** "Order now" on the design page opens a checkout (name, WhatsApp number, address) with two ways to order: place it on the site, or send it on WhatsApp. Both save the order in D1 (`orders`, `order_events`; numbers FRM-1001 … from `counters`), price it again on the server (`src/lib/server/orders/checkout.ts`), and upload the finished design plus the original photos to the private R2 bucket `framore-orders`. The customer gets a private tracking page (`/order/FRM-1001?t=…`) with the status steps, courier tracking, UPI payment (UPI ID set in admin) and a printable receipt. Admin → Orders lists orders by status, shows the design and photos, moves an order New → Confirmed → … → Delivered (or On hold / Cancelled / Return), marks payment, stores courier details, prepares a WhatsApp update per status and prints an A5 receipt (`printHtml` from `@rajesh-hub/print`). A daily trigger on the admin Worker deletes an order's photos 30 days after it is delivered or cancelled.
- **Customer accounts:** `/account` signs in with a 6-digit code emailed to the customer (no passwords; 10 minutes, 5 tries, resend after 60 s, 5 per hour). Shows order history (orders with that email; Order again reopens the same size and finish), name and WhatsApp number, up to 5 saved addresses (checkout offers them and saves new ones) and the refer-a-friend link. Tables `customers`, `login_codes`, `sessions` (only a hash of the cookie token is stored; 60-day HttpOnly cookie `fm_session`). Hidden on the site until email sending is set up: set `EMAIL_PROVIDER` ("resend" or "brevo") and `EMAIL_FROM` ("Framore <hello@yourdomain>") as vars in `wrangler.jsonc`, and `npx wrangler secret put EMAIL_API_KEY`. Locally the code is printed to the terminal instead.
- **Supabase (ready, not live):** `src/lib/server/orders/` has a D1 store (live) and a Supabase store behind the same interface, plus R2 and Supabase Storage for the photos. To move: run `supabase/migrations/*_framore_orders.sql` in the Supabase project, set the secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on both Workers, and set `ORDERS_BACKEND` (and optionally `ORDER_FILES_BACKEND`) to `"supabase"` in both `wrangler.jsonc` files. Existing D1 orders would need copying across.
- **Pages:** Home, Frame templates (catalog + a customizer page per
  template), How it works, FAQs, Corporate gifts, Contact, policy pages, AR
  hand-off page (`/ar`).
- **Customizer** (`src/components/customizer/FrameCustomizer.tsx`): canvas
  rendering, per-slot drag/zoom crop, rect/circle/heart masks, text slots,
  size + finish pricing, print-DPI warning, wall view with colour wheel,
  Web Share / wa.me ordering. Photos never leave the browser until the
  customer orders.
- **AR** (`src/lib/arModel.ts`, `src/components/ar/`): builds a true-size 3D
  frame (GLB) in the browser. On a computer it is uploaded to R2 so a QR code
  can open it on a phone; only the 3D model is shared, never the photos.
- **Admin** (separate Worker, `admin/`): brand name, logo, colours, WhatsApp
  number, address, shipping rules, frame templates (JSON design editor with
  live layout preview), reviews and FAQs. Saves are live on the site at once.
- **Templates** are JSON (`src/data/templates.json` is the starter set, shown
  until templates are added in admin): slot geometry as fractions, so one
  design scales to every print size. `src/lib/templates.ts` holds the schema
  and shared geometry (`slotPath` renders identically as SVG and canvas).

## How it runs

| Piece | Cloudflare | Code |
|---|---|---|
| Public site | Worker `www` → https://www.framore.workers.dev (Astro, server output, `@astrojs/cloudflare`) | `src/`, `wrangler.jsonc` |
| Content | D1 database `photofram`, read on every page request | `migrations/`, `src/lib/content.ts`, `src/middleware.ts` |
| Logos / catalog images | R2 bucket `photofram-media`, served at `/media/<key>` | `src/pages/media/` |
| Orders | D1 tables `orders`, `order_events`, `counters`; photos in private R2 bucket `framore-orders` (deleted 30 days after delivery by the admin Worker's daily cron) | `src/lib/orders.ts`, `src/lib/server/orders/`, `src/pages/api/orders*`, `src/pages/order/`, `admin/src/orders.ts` |
| AR previews | R2 bucket `photofram-ar`, `POST /api/ar`, served at `/ar-files/<uuid>.glb`; lifecycle rule deletes after 7 days | `src/pages/api/ar.ts`, `src/pages/ar-files/` |
| Meta Conversions API | `POST /api/meta-event`, `POST /api/enquiry` (send nothing unless `PUBLIC_META_PIXEL_ID` and the `META_CAPI_TOKEN` secret are set) | `src/pages/api/`, `src/lib/server/meta.ts` |
| Admin | Worker `admin` → https://admin.framore.workers.dev, whole Worker behind a Cloudflare Access app (team `small-rain-35c8`), policy "Photofram owner" listing the emails allowed in; sign-in with a one-time email code or the owner's Cloudflare login. The Worker also verifies the `Cf-Access-Jwt-Assertion` token on every request. Same D1 and media bucket. | `admin/` |

`/admin` on the public site redirects to the admin Worker (`ADMIN_URL` in
`wrangler.jsonc`).

The D1 tables hold JSON in a `data` column: `settings` (one row, id `site`),
`templates` (slug, position, hidden) and `items` (kind `review` or `faq`).
Missing settings keys fall back to `src/data/settings.json`; FAQs fall back to
`src/data/faqs.json`; reviews never fall back (owner-entered only).

## Run locally

```sh
npm install
npm run db:migrate:local   # create the local D1 tables + starter content
npm run dev                # public site, http://localhost:4321
npm run admin:dev          # admin, http://localhost:8788 (Access check skipped via admin/.dev.vars)
```

Both use the same local D1/R2 state in `.wrangler/state`. For the admin
locally, create `admin/.dev.vars` with:

```
DEV_SKIP_ACCESS=1
PUBLIC_SITE_URL=http://localhost:4321
```

(`.dev.vars` is never deployed.)

## Deploy

```sh
npx wrangler login
npm run db:migrate          # apply new migrations to the remote D1
npm run deploy              # public site: https://www.framore.workers.dev
npm run admin:deploy        # admin: https://admin.framore.workers.dev
```

One-time setup (already done for the current account):

- `wrangler d1 create photofram` (id in both `wrangler.jsonc` files).
- `wrangler r2 bucket create photofram-media` and `photofram-ar`, plus
  `wrangler r2 bucket lifecycle add photofram-ar expire-ar-previews --expire-days 7`.
- Workers & Pages → photofram-admin → Access → "Protect this Worker behind
  Access" (all traffic). In Zero Trust → Access controls → Applications, the
  app uses the reusable policy "Photofram owner" (Include → Emails). To let
  someone else into admin, add their email to that policy. The team domain
  and the app's AUD tag are in `admin/wrangler.jsonc` (`ACCESS_TEAM_DOMAIN`,
  `ACCESS_AUD`); update them if the Access app is ever recreated.
- Optional Meta CAPI: `wrangler secret put META_CAPI_TOKEN` and
  `PUBLIC_META_PIXEL_ID` as a var (and at build time for the browser Pixel).
