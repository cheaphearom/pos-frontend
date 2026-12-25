// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: prices by store group (admin).
//  - create a group, set a product's group price, put a store in the group (choosing prices when they differ)
//  - bulk price change for one group; the POS price follows; put the store back; delete the group
// Needs: seed data (PP01/PP02 in "City stores", SR01 in "Tourist area"), API on :3000, vite preview on :4173, Playwright.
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
  const get = async (path) => (await fetch(API + path, { headers: { Authorization: 'Bearer ' + tok } })).json();
  const stores = await get('/stores');
  const pp02 = stores.find((s) => s.code === 'PP02'), sr01 = stores.find((s) => s.code === 'SR01');
  const price = async (st) => Number((await get(`/products/lookup?code=SKU-0001&storeId=${st.id}`)).price);
  const pp02Start = await price(pp02), sr01Start = await price(sr01);
  const startGroup = (await get('/store-groups')).groups.find((g) => g.stores.some((s) => s.id === pp02.id));
  ok(!!startGroup, `PP02 starts in "${startGroup?.name}"`);

  // 1. a new price group, then a new store group that sells at it
  const name = 'Test group ' + String(Date.now()).slice(-4);
  const pgName = 'TEST PRICES ' + String(Date.now()).slice(-4);
  await p.goto(W + '/price-groups'); await p.waitForTimeout(800);
  await p.locator('[data-test=pg-new]').click(); await p.fill('#pg-code', 'P' + String(Date.now()).slice(-5)); await p.fill('#pg-name', pgName);
  await p.locator('[data-test=pg-save]').click(); await p.waitForTimeout(800);
  ok(await p.locator('[data-test=pg-table] tr', { hasText: pgName }).count() === 1, `price group "${pgName}" created`);
  ok(await p.locator('[data-test=pg-table] tr', { hasText: 'BROWN APP' }).count() === 0, 'there is no BROWN APP price group');
  await shot('sg-1-price-groups');
  await p.goto(W + '/store-groups'); await p.waitForTimeout(800);
  await p.locator('[data-test=group-new]').click(); await p.fill('#g-code', 'T' + String(Date.now()).slice(-5)); await p.fill('#g-name', name); await p.fill('#g-note', 'Test stores');
  await p.locator('[data-test=group-price-group-select]').click(); await p.locator('.p-select-option', { hasText: pgName }).click();
  await shot('sg-2-new-group');
  await p.locator('[data-test=group-save]').click(); await p.waitForTimeout(700);
  const card = p.locator('[data-test=group-card]', { hasText: name });
  ok(await card.count() === 1, `group "${name}" created`);
  ok((await card.locator('[data-test=group-price-group]').innerText()).includes(pgName), `it sells at ${pgName}`);

  // 2. its price for Mineral Water, on the product screen
  await p.goto(W + '/products'); await p.waitForTimeout(800);
  await p.locator('.toolbar input').first().fill('SKU-0001'); await p.waitForTimeout(900);
  await p.locator('.p-datatable-tbody tr', { hasText: 'Mineral Water' }).first().locator('td').nth(2).click(); await p.waitForTimeout(1200);
  await p.locator('[data-test=sec-prices]').click(); await p.waitForTimeout(800);
  const rows = p.locator('[data-test=group-price-row]');
  ok(await rows.count() >= 3, `product screen lists the price groups: ALL-P, DP-P and walk-in ones (${await rows.count()})`);
  const row = rows.filter({ hasText: pgName });
  ok((await row.innerText()).includes(name), 'the row shows the store group using it');
  await row.locator('input').first().fill('0.95'); await row.locator('input').first().press('Tab');
  await shot('sg-3-product-group-prices');
  await p.locator('[data-test=sec-done]').click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.waitForTimeout(1200);
  ok(await price(pp02) === pp02Start, 'PP02 not in the group yet: price unchanged');

  // 3. PP02 joins: the water's price differs, choose the group's
  await p.goto(W + '/store-groups'); await p.waitForTimeout(900);
  await card.locator('[data-test=group-add]').click(); await p.waitForTimeout(300);
  await p.locator('.p-select-option', { hasText: 'PP02' }).first().click(); await p.waitForTimeout(1200);
  const dlg = p.locator('[data-test=join-dlg]');
  ok(await dlg.count() === 1, 'prices differ: the choose-prices popup opens');
  ok(await dlg.locator('[data-test=join-diff]', { hasText: 'Mineral Water' }).count() === 1, 'Mineral Water is listed with both prices');
  await shot('sg-4-join-differences');
  await p.locator('[data-test=join-save]').click(); await p.waitForTimeout(1500);
  ok(await card.locator('[data-test=group-store]', { hasText: 'PP02' }).count() === 1, 'PP02 is in the group');
  ok(await price(pp02) === 0.95, `PP02 sells Mineral Water at the group price (${await price(pp02)})`);
  await shot('sg-5-groups');

  // 4. bulk +$0.05 for this group only
  await p.goto(W + '/products'); await p.waitForTimeout(800);
  await p.locator('.toolbar input').first().fill('SKU-0001'); await p.waitForTimeout(900);
  await p.locator('.p-datatable-tbody tr', { hasText: 'Mineral Water' }).first().locator('.p-checkbox').click();
  await p.locator('[data-test=bulk-open]').click(); await p.waitForTimeout(700);
  await p.locator('[data-test=bulk-scope] .p-togglebutton', { hasText: 'One price group' }).click(); await p.waitForTimeout(300);
  await p.locator('[data-test=bulk-group]').click(); await p.locator('.p-select-option', { hasText: pgName }).click();
  await p.getByRole('button', { name: '+/- $' }).click();
  await p.locator('[data-test=bulk-value] input').fill('0.05');
  await p.locator('[data-test=bulk-preview]').click(); await p.waitForTimeout(1000);
  const prevText = await p.locator('[data-test=bulk-table]').innerText();
  ok(prevText.includes(pgName) && prevText.includes('$1.00'), 'preview: the price group 0.95 → 1.00');
  await shot('sg-6-bulk-group');
  await p.locator('[data-test=bulk-apply]').click(); await p.waitForTimeout(1500);
  ok(await price(pp02) === 1, 'PP02 price after the bulk change: 1.00');
  ok(await price(sr01) === sr01Start, `other groups keep their price (SR01 ${sr01Start})`);

  // 5. back to how it was: PP02 back in its group (group prices), delete the test group
  await p.goto(W + '/store-groups'); await p.waitForTimeout(900);
  const back = p.locator('[data-test=group-card]', { hasText: startGroup.name });
  await back.locator('[data-test=group-add]').click(); await p.waitForTimeout(300);
  await p.locator('.p-select-option', { hasText: 'PP02' }).first().click(); await p.waitForTimeout(1200);
  if (await p.locator('[data-test=join-dlg]').count()) { await p.locator('[data-test=join-save]').click(); await p.waitForTimeout(1500); }
  ok(await price(pp02) === pp02Start, `PP02 back in "${startGroup.name}": price ${pp02Start} again`);
  await p.locator('[data-test=group-card]', { hasText: name }).locator('[data-test=group-del]').click(); await p.waitForTimeout(1200);
  ok(await p.locator('[data-test=group-card]', { hasText: name }).count() === 0, 'test group deleted');
  await p.goto(W + '/price-groups'); await p.waitForTimeout(800);
  ok((await p.locator('[data-test=pg-table] tr', { hasText: pgName }).innerText()).includes('No store group'), 'its price group stays, with no store group');
  await p.locator('[data-test=pg-table] tr', { hasText: pgName }).locator('button[aria-label^=Delete]').click(); await p.waitForTimeout(1000);
  ok(await p.locator('[data-test=pg-table] tr', { hasText: pgName }).count() === 0, 'test price group deleted');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
