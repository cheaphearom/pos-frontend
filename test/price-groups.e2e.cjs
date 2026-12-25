// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: shared price groups.
//  - Price groups: ALL-P and DP-P listed (no BROWN APP: app orders use the store's price), no delete button on them
//  - Store groups: the price group select offers walk-in ones and ALL-P (not DP-P)
//  - Stores: tick the delivery partners a store sells on; the POS catalogue follows
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01's partners back.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const shot = (n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);

  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, path, body) => (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  const partners = await call('GET', '/delivery-partners');
  const nham = partners.find((x) => x.code === 'NHAM24');
  const startPartners = [...pp01.partnerIds];

  // 1. Price groups page
  await p.goto(W + '/price-groups'); await p.waitForTimeout(900);
  for (const [code, label] of [['ALL-P', 'All stores'], ['DP-P', 'Delivery partners']]) {
    const row = p.locator('[data-test=pg-table] tr', { hasText: code }).first();
    ok(await row.count() === 1 && (await row.innerText()).includes(label), `${code} listed with the tag "${label}"`);
    ok(await row.locator('button[aria-label^="Delete"]').count() === 0, `${code} has no delete button`);
  }
  ok(await p.locator('[data-test=pg-table] tr', { hasText: 'BROWN App' }).count() === 0, 'there is no BROWN APP price group');
  await shot('pg-1-price-groups');

  // 2. Store groups: the select offers walk-in price groups and ALL-P only
  await p.goto(W + '/store-groups'); await p.waitForTimeout(900);
  await p.locator('[data-test=group-new]').click(); await p.waitForTimeout(400);
  await p.locator('[data-test=group-price-group-select]').click(); await p.waitForTimeout(300);
  const opts = await p.locator('.p-select-option').allInnerTexts();
  ok(opts.some((o) => o.includes('ALL-P')) && !opts.some((o) => o.includes('DP-P')) && !opts.some((o) => o.includes('(APP)')), `price group choices: ${opts.join(' | ')}`);
  await shot('pg-2-store-group-select');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  // 3. Stores: PP01 stops selling on NHAM24
  await p.goto(W + '/stores'); await p.waitForTimeout(1000);
  await p.locator('.card, .store-card', { hasText: 'PP01' }).first().locator('button[aria-label*="Edit"], [data-test=store-edit]').first().click().catch(async () => {
    await p.locator('text=PP01').first().click();
  });
  await p.waitForTimeout(800);
  const checks = p.locator('[data-test=store-partner-checks]');
  ok(await checks.count() === 1, 'the store form has the delivery partner ticks');
  await checks.scrollIntoViewIfNeeded();
  await shot('pg-3-store-partners');
  await checks.locator('label', { hasText: 'NHAM24' }).locator('.p-checkbox').click();
  await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.waitForTimeout(1200);
  const after = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  ok(!after.partnerIds.includes(nham.id) && after.partnerIds.length === startPartners.length - 1, 'PP01 no longer sells on NHAM24');
  const cat = await call('GET', `/products/catalog?storeId=${pp01.id}`);
  ok(cat.partners.find((x) => x.id === nham.id)?.available === false, 'the POS catalogue no longer offers NHAM24 at PP01');

  await call('PATCH', `/stores/${pp01.id}`, { partnerIds: startPartners });
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
