// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a BROWN App order (sent to the API with a brown:orders key) shows up for staff.
//  - Integrations: the brown:orders scope and the order.status event can be picked
//  - Barista screen of PP01: the ticket has a "BROWN App #<order>" chip; moving it updates the status for BROWN
//  - Sales: the sale shows the BROWN tag and "BROWN App" as cashier
// Needs: seed data (PP01 café mode, CF-001), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const shot = (n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, url, body, key) => {
    const r = await fetch(API + url, { method, headers: { ...(key ? { 'X-API-Key': key } : { Authorization: 'Bearer ' + tok }), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); try { return JSON.parse(t); } catch { return t; }
  };

  // Integrations page offers the new scope and event
  await p.goto(W + '/integrations'); await p.waitForTimeout(800);
  await p.getByRole('button', { name: /New key|Create key|New API key/i }).first().click();
  await p.waitForTimeout(400);
  await p.locator('.p-dialog .p-multiselect').first().click();
  ok(await p.getByRole('option', { name: 'brown:orders' }).isVisible(), 'API key permissions offer brown:orders');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');

  const key = await call('POST', '/api-keys', { name: 'E2E BROWN browser', scopes: ['brown:orders'] });
  // checkout first: the POS gives the orderNo and the total the order must send
  const cart = {
    storeCode: 'PP01', serviceType: 'pickup', customer: { name: 'Bopha', phone: '017 222 333' },
    items: [{ sku: 'CF-001', quantity: 1, size: 'Medium', options: ['25%'] }],
  };
  const q = await call('POST', '/brown/quote', cart, key.key);
  const no = q.orderNo;
  const r = await call('POST', '/brown/orders', { ...cart, orderNo: no, total: q.total }, key.key);
  ok(!!r.saleId && r.status === 'received', `order ${no} recorded (queue ${r.queueNo})`);

  // barista screen
  await p.goto(W + '/kitchen'); await p.waitForTimeout(1500);
  const chip = p.locator('[data-test=kds-brown]', { hasText: no });
  ok(await chip.isVisible(), 'barista ticket shows "BROWN App #order"');
  await shot('brown-kds');
  await chip.locator('xpath=ancestor::article').click(); await p.waitForTimeout(1200);
  const st = await call('GET', `/brown/orders/${no}`, undefined, key.key);
  ok(st.status === 'preparing', 'tapping the ticket moves it on: BROWN sees "preparing"');

  // sales list
  await p.goto(W + '/sales'); await p.waitForTimeout(1200);
  const row = p.locator('tr', { has: p.locator('[data-test=sale-brown]', { hasText: no }) });
  ok(await row.isVisible(), 'sales list shows the BROWN tag with the order number');
  ok(/BROWN App/.test(await row.innerText()), 'cashier column says BROWN App');
  await shot('brown-sales');

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await call('DELETE', `/api-keys/${key.id}`);
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
