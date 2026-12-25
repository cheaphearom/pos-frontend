// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Products > Sync from BROWN.
//  - the popup asks for a price group and the pasted list_item_menu_full response
//  - Preview shows the counts, the price changes (now -> new) and the new products; nothing is saved yet
//  - Sync saves them: the result names the price group; a second preview with a new price shows the change
//  - a large BROWN items response (.json file over 2 MB) is uploaded: only the fields the sync uses are sent
//  - Stores no longer has the old Sync menu / Sync all menus buttons
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. The products it makes are switched off.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const api = async (method, path, body) => {
    const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    try { return await r.json(); } catch { return null; }
  };
  const run = Date.now().toString(36).toUpperCase();
  const A = `E2EMS-${run}-A`, B = `E2EMS-${run}-B`;
  const menu = (aPrice) => JSON.stringify({ code: '100', name: 'success', function_name: 'list_item_menu_full', result: { groups: [
    { group_id: '1', group_name: `E2E Sync ${run}`, categories: [{ category_id: '1', category_name: `E2E Sync Cat ${run}`, items: [
      { item_id: A, item_name: `Sync Latte ${run}`, price: String(aPrice), detail: { id_menu: A, prices: [{ price: String(aPrice), fcode: '1', default_size: '1' }, { price: String(aPrice + 0.5), fcode: '2' }], modifiers: [], addons: [] } },
      { item_id: B, item_name: `Sync Muffin ${run}`, price: '2.25', detail: { id_menu: B, prices: [{ price: '2.25', fcode: '1', default_size: '1' }], modifiers: [], addons: [] } },
    ] }] },
  ] } }, null, 1);
  const pgs = await api('GET', '/price-groups');
  const app = pgs.find((g) => g.kind === 'PARTNER'); // DP-P: prices only, no store list changes

  // 1. open the popup
  await p.goto(W + '/products'); await p.waitForTimeout(900);
  await p.click('[data-test=brown-sync-open]');
  await p.waitForSelector('[data-test=bm-form]');
  ok(await p.locator('[data-test=bm-group]').isVisible(), 'the popup asks for a price group');
  // pick DP-P (no store lists change)
  await p.click('[data-test=bm-group]');
  await p.locator('.p-select-option', { hasText: app.code }).first().click();
  await p.fill('[data-test=bm-paste]', menu(3));
  if (OUT) await p.screenshot({ path: OUT + 'brown-menu-sync-form.png' });

  // 2. preview
  await p.click('[data-test=bm-preview]');
  await p.waitForSelector('[data-test=bm-review]');
  const rows = await p.locator('[data-test=bm-price]').count();
  ok(rows === 2, `preview lists 2 prices (${rows})`);
  ok((await p.locator('[data-test=bm-review]').innerText()).includes('not set'), 'new prices show "not set" as the price now');
  ok((await p.locator('[data-test=bm-review]').innerText()).includes('none'), 'DP-P: sold in no store list');
  if (OUT) { await p.waitForTimeout(600); await p.screenshot({ path: OUT + 'brown-menu-sync-preview.png' }); }
  const before = await api('GET', `/products?search=${encodeURIComponent(A)}`);
  ok(!(before.data ?? before).some((x) => x.sku === A), 'the preview saved nothing');

  // 3. sync
  await p.click('[data-test=bm-sync]');
  await p.waitForSelector('[data-test=bm-result]');
  const res = await p.locator('[data-test=bm-result]').innerText();
  ok(res.includes('2 items') && res.includes(app.code), `the result names the price group (${res.replace(/\s+/g, ' ').slice(0, 90)})`);

  // 4. sync another: the latte's new price shows now -> new
  await p.click('text=Sync another');
  await p.fill('[data-test=bm-paste]', menu(3.4));
  await p.click('[data-test=bm-preview]');
  await p.waitForSelector('[data-test=bm-review]');
  const one = p.locator('[data-test=bm-price]');
  ok((await one.count()) === 1 && /3\.00[\s\S]*3\.40/.test(await one.first().innerText()), `the change shows $3.00 -> $3.40 (${(await one.first().innerText()).replace(/\s+/g, ' ')})`);
  await p.keyboard.press('Escape');

  // 4b. upload a BROWN items response bigger than the server's 2 MB limit (only the fields the sync reads are sent)
  const C = `E2EMS-${run}-C`;
  const priceRow = { priceListCode: 'SPL0001', sourceType: 'Customer_x0020_Price_x0020_Group', sourceNo: 'ALL', description: 'x'.repeat(400), unitPrice: 9.9, unitPriceInclVAT: 9.9, startingDate: '2024-01-01', endingDate: '2024-12-31' }; // expired
  const current = { ...priceRow, unitPrice: 5.300000000000001, unitPriceInclVAT: 5.300000000000001, startingDate: '2025-01-01', endingDate: '0001-01-01' };
  const itemsJson = JSON.stringify({ '@odata.count': 2, value: [
    { number: C, displayName: `Sync Noodle ${run}-Small`, itemCategoryCode: 'FOOD', blocked: false, unitRedeem: 83, unitPrice: 1, itemPrices: [...Array.from({ length: 4500 }, () => priceRow), current],
      itemModifiers: [{ itemSubModifiers: [{ description: 'Extra', infocodeSubCodes: [{ description: 'Extra French Fried', triggerCode: 'IR-00311', totalAmount: 1 }] }] }] },
    // no price in this price group: not sold there
    { number: `${C}-X`, displayName: `Not Here ${run}-Small`, itemCategoryCode: 'FOOD', unitRedeem: 10, unitPrice: 2, itemPrices: [], itemModifiers: [] },
  ] });
  ok(itemsJson.length > 2_000_000, `the test file is over 2 MB (${(itemsJson.length / 1e6).toFixed(1)} MB)`);
  await p.click('[data-test=brown-sync-open]');
  await p.waitForSelector('[data-test=bm-form]');
  await p.setInputFiles('[data-test=bm-file-input]', { name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(itemsJson) });
  await p.waitForSelector('[data-test=bm-file]');
  ok((await p.locator('[data-test=bm-paste]').count()) === 0 && /items\.json/.test(await p.locator('[data-test=bm-file]').innerText()), 'the uploaded file replaces the paste box');
  if (OUT) await p.screenshot({ path: OUT + 'brown-items-upload.png' });
  await p.click('[data-test=bm-preview]');
  await p.waitForSelector('[data-test=bm-review]', { timeout: 15000 }).catch(() => {});
  const review = (await p.locator('[data-test=bm-review]').count()) ? await p.locator('[data-test=bm-review]').innerText() : await p.locator('[data-test=bm-form]').innerText();
  ok(review.includes(C) && /5\.30/.test(review), `the items preview shows the new product at $5.30, its itemPrices unitPriceInclVAT (${review.replace(/\s+/g, ' ').slice(0, 120)})`);
  ok(/Not sold in .*1.*items skipped/.test(review.replace(/\s+/g, ' ')) && !review.includes(`${C}-X`), 'the item with no itemPrices is shown as skipped, not as a new product');
  if (OUT) await p.screenshot({ path: OUT + 'brown-items-preview.png' });
  await p.keyboard.press('Escape');

  // 5. Stores: no menu sync buttons
  await p.goto(W + '/stores'); await p.waitForTimeout(900);
  ok(!(await p.locator('button', { hasText: 'Sync all menus' }).count()) && (await p.locator('[data-test=sync-stores]').count()) === 1, 'Stores keeps Sync stores, without Sync all menus');

  // clean up
  for (const sku of [A, B, `E2EMS-${run}-C`]) {
    const r = await api('GET', `/products?search=${encodeURIComponent(sku)}`);
    const x = (r.data ?? r).find((y) => y.sku === sku);
    if (x) await api('PATCH', `/products/${x.id}`, { isActive: false });
  }
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
