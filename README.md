# POS System — Frontend (web app) 

The web app of a multi-store point of sale for shops and cafés, in one Vue app:

- **POS till** (`/pos`): barcode scanner, offline mode, receipts, riel cash, cashier controls, X/Z reports,
  delivery partner orders (Grab, foodpanda…)
- **Admin** (`/`): stores, store groups, delivery partners, products, stock, purchasing, promotions, coupons,
  wallet cards, users, reports
- **Café screens**: barista screen, order board, customer display
- **Online ordering** (`/order/<store>`): order ahead and table QR
- **Member app** (`/m`): points, wallet, history, order ahead
- English and **Khmer** interface

| Part | Technology |
|---|---|
| App | **Vue 3**, Vite, Pinia, Vue Router, PrimeVue 4, Chart.js |
| Hosting | your own server with pos-backend (`Dockerfile`, `nginx.conf`), **Vercel** (`vercel.json`, `middleware.ts`) or **Cloudflare Workers** (`wrangler.jsonc`, `worker/index.ts`) |
| API | the separate **pos-backend** project (NestJS + PostgreSQL + Redis) |

```
pos-frontend/
├── src/
│   ├── api/          fetch client (auto token refresh), shared types
│   ├── shared/       price, coupon and riel rules: copies of pos-backend files (npm run check:shared)
│   ├── stores/       Pinia: logged-in user, selected store
│   ├── layouts/      sidebar + top bar
│   ├── views/        one page per menu item
│   ├── pos/          POS till: cart, pricing, offline queue
│   ├── i18n/         English / Khmer
│   └── components/   charts, product search, date range, stat cards
├── worker/index.ts   Cloudflare Worker: serves the app, forwards /api, /docs, /health to API_ORIGIN
├── middleware.ts     the same forwarding on Vercel (vercel.json: build settings, page refreshes)
├── public/           service worker (offline POS), manifest, _headers
├── test/             browser tests (Playwright)
└── docs/FEATURES.md  how every part works
```

## Quick start (development)

Requirements: Node.js 20+, and **pos-backend running on http://localhost:3000** (see its README).

```bash
npm install
```

```bash
npm run dev
```

Open **http://localhost:5173**. In development, `/api` and `/docs` are forwarded to `http://localhost:3000`; to use
another API, set `VITE_API_PROXY` in `.env` (see `.env.example`).

Demo logins (password `Password@123`, from the pos-backend demo data): `admin@pos.local`, `manager.pp@pos.local`,
`cashier1@pos.local`. Cashiers go straight to the POS.

## Deploy on your own server (with pos-backend)

The app can run on the same server as the API, in Docker: `Dockerfile` builds it and serves it with **nginx**, and
`nginx.conf` forwards `/api`, `/docs` and `/health` to the `api` container (the same job as the Vercel middleware and
the Cloudflare Worker). Clone this repository next to pos-backend and turn on `docker-compose.web.yml` there: see
**"Web app on the same server"** in pos-backend's `deploy/README.md`.

## Deploy to Vercel

1. Vercel → **Add New → Project** → import `cheaphearom/pos-frontend`. Vercel reads `vercel.json`: framework Vite,
   build `npm run build`, output `dist`. Root directory `/`.
2. **Settings → Environment Variables → Add** `API_ORIGIN` = the address of pos-backend, without a trailing slash,
   e.g. `https://api.yourcafe.com`, for Production (and Preview if you use it). Then **Deployments → Redeploy**: a
   variable takes effect on the next deployment.
3. Every push to `main` deploys again.
4. In pos-backend `deploy/.env`, add the app's address (e.g. `https://pos-frontend.vercel.app`) to `CORS_ORIGINS`.

`middleware.ts` forwards `/api`, `/docs` and `/health` to `API_ORIGIN`, so the app and the API share one address
(login cookies and no CORS problems). The API itself does **not** run on Vercel: it needs an always-on server for its
workers, PostgreSQL and Redis (a VPS with pos-backend's `deploy/`, or Railway / Render).

Check: `https://<your app>.vercel.app/health` should answer `ok` from the API. "API address is not set" means
`API_ORIGIN` is missing or the project was not redeployed; "The API server did not answer" means the API or its tunnel
is down. The address must be reachable from the internet: `http://192.168...` or `localhost` will not work (use a
Cloudflare Tunnel address while testing on your own computer).

## Deploy to Cloudflare Workers

1. Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → `cheaphearom/pos-frontend`.
   Root directory `/`, build command *empty*, deploy command `npx wrangler deploy` (it builds the app first).
   The Worker name must be the same as `"name"` in `wrangler.jsonc` (`pos-system`); change one of them if needed.
2. Worker → **Settings → Variables and Secrets → Add** `API_ORIGIN` = the address of pos-backend, without a trailing
   slash, e.g. `https://api.yourcafe.com`. Not a secret: it is only an address.
3. Every push to `main` builds and deploys again; `API_ORIGIN` is kept (`keep_vars`).
4. In pos-backend `deploy/.env`, add the app's address to `CORS_ORIGINS`.

Check: `https://<your worker>/health` should answer `ok` from the API. "API address is not set" means `API_ORIGIN` is
missing; "The API server did not answer" means the API or its tunnel is down.

From your computer instead: `npx wrangler login`, then `npm run deploy`.

## Rules shared with the backend

The POS works out totals offline with the same rules as the API. `src/shared/` holds copies of three pos-backend files:

| Here | pos-backend |
|---|---|
| `src/shared/promotions.ts` | `src/promotions/engine.ts` |
| `src/shared/coupons.ts` | `src/coupons/calc.ts` |
| `src/shared/cash.ts` | `src/sales/cash.ts` |

Change both together. With pos-backend cloned next to this folder, `npm run check:shared` says whether they match.

## Prices: store groups and delivery partners

Prices are not set per store. Each product has a normal price, and:

- **Store groups** (menu **Store groups**): stores that share one price list, e.g. `CITY` · City stores. Each group has
  a short code and a name; a store is in at most one group. On the product screen the price table has one column per
  group (and one row per size for sized products). No group price = the normal price.
- **Delivery partners** (menu **Delivery partners**): Grab, foodpanda, Nham24… with a code, a name and on/off. The
  product screen's price table has a column per partner in each group. Price of a partner order:
  **partner × group price → store group price → normal price**.
- **Bulk price changes** (Products → select → bulk) can target the normal price, a store group, or a delivery partner
  in a group, now or on a schedule.

Both pages need a super admin, or an admin with the **pricing** permission.

**At the POS**, the order-type bar has a **Delivery** button: choose the partner and type the partner's order number
(required). The cart, the product tiles and option prices switch to that partner's prices; the payment opens on
**"Paid by GRAB"** (method `DELIVERY_PARTNER`), which is not counted as cash in the shift. The receipt and the kitchen
ticket show the partner and order number. Partner orders work offline too: the partner list and partner prices are
in the POS catalogue. A partner order cannot be split. **Sales** has a partner filter, and **Reports** has a
Delivery partners card (orders, net sales, what each partner owes, its commission and the net due).

**At the till (delivery partners).**
- **Same order number twice**: refused when the cashier confirms the order number, not at payment. Offline, the till
  checks its own sales waiting to upload and the partner orders it made in the last 3 days.
- **Find** (top bar): type a receipt number or the partner's order number (e.g. from a complaint) to open the sale,
  reprint it or refund it. **Sales** also searches by partner order number.
- **Delivery sold out** (top bar): products not offered on partner orders in this store, kept for walk-in customers.
  On a partner order their tiles say "Not for delivery" and cannot be added. Any staff member can switch it; it stays
  until switched back (remember to switch it in the partner's app too).
- **Riders** (café mode stores): partner orders on the barista screen are marked with the partner and order number;
  **Ready for rider** puts them in Ready with "Waiting for the Grab rider · 4m", and **Rider picked up** closes them.
  The till's **Riders waiting** button lists them and can mark one picked up.
- **X and Z reports** have a *Delivery partners* section: orders and amount per partner (and its refunds), to check
  against each partner's tablet before closing.

**Settlement.** Each partner has a **commission %** (edit window on the Delivery partners page): the share of what it
pays (order total incl. tax) it keeps. A new % applies to new orders only. The partner pays head office, so each
partner card shows **one balance for all stores**: owes − commission − payouts recorded. **Payouts** records what the
partner paid (amount, date, reference, note) and lists past payouts; one recorded by mistake can be deleted.

## Tests

The browser tests drive the real app with Playwright against the built app (`vite preview` on port 4173) and the API
on port 3000. Each suite changes stock, points and shifts, so the API needs **fresh demo data**: in pos-backend run
`npm run db:reset` and start the API first.

```bash
npm run build
```

```bash
npx vite preview --port 4173
```

```bash
npm run test:e2e
```

To run one suite: `node test/pos.e2e.cjs` (POS, café, bakery, online orders, member app, cashier controls, riel,
Khmer, X/Z, purchasing, promotions, KHQR, wallet, coupons each have their own file).

Store groups and delivery partners are not in `test:e2e`; run them on their own (they need the demo data's
groups and partners, and clean up after themselves):

```bash
node test/storegroups.e2e.cjs
```

```bash
node test/partners.e2e.cjs
```

## Roles and access

| Role | Can do |
|---|---|
| **SUPER_ADMIN** | Everything in every store: stores, products, prices, store groups, delivery partners, users, API keys, webhooks |
| **STORE_MANAGER** | In their stores: which products the store sells, stock, transfers, refunds, reports, manage cashiers |
| **CASHIER** | In their stores: sell, open and close their own shift, look up products and customers |

Every request is checked against the stores the user is assigned to. A cashier in PP01 cannot read or sell in SR01.

## More

- How every part works (POS, café mode, wallet, coupons, riel cash, X/Z reports, Khmer…): **[docs/FEATURES.md](docs/FEATURES.md)**
- API, database, integration API and server deployment: **pos-backend**

## License

Copyright (c) 2026 Chea Phearom. All rights reserved.

This is proprietary software: no use, copying, changes or distribution without written permission. See [LICENSE](LICENSE). Third-party packages installed by npm keep their own licenses.
