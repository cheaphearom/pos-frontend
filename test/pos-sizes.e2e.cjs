// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the sizes of one drink (BROWN / LS items FD-xxxx-1S, -2S, -3S) show as one till tile with a size picker.
//  - one tile with the drink's name and its price range; tapping it shows Small / Medium / Large with prices
//  - the picked size is added as its own product; a drink sold in one size adds at once and shows its size
// Needs: seed data, API on :3000, vite preview on :4173, Playwright, psql and DATABASE_URL (or ../pos-backend/.env).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const W = 'http://localhost:4173';
const DB = (process.env.DATABASE_URL ?? (fs.readFileSync(__dirname + '/../../pos-backend/.env', 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m) ?? [])[1] ?? '').replace(/\?.*$/, '');
const sql = (q) => execFileSync('psql', [DB, '-Atqc', q], { encoding: 'utf8' }).trim();
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(W + '/login');
  await page.fill('#email', 'cashier1@pos.local'); await page.fill('#password', 'Password@123');
  await page.click('button[type=submit]');
  await page.waitForURL(W + '/pos');
  await page.waitForSelector('.tile');
  if (await page.getByRole('button', { name: 'Open shift' }).count()) {
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.locator('.p-dialog input').first().fill('100'); await page.locator('.p-dialog button[type=submit]').click();
    await page.waitForTimeout(600);
  }
  const storeId = await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('pos-offline', 1);
    r.onsuccess = () => {
      const db = r.result, st = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]);
      const keys = st.getAllKeys();
      keys.onsuccess = () => res(String(keys.result.find((x) => String(x).startsWith('catalog:')) ?? '').slice(8));
    };
  }));

  // a drink in 3 sizes and one sold only in Medium, as the BROWN items sync makes them
  const run = Date.now().toString(36).toUpperCase();
  const base = `E2E-SZ-${run}`, one = `E2E-ON-${run}`;
  const ids = [];
  const add = (sku, name, baseCode, baseName, size, price) => {
    const id = sql(`insert into products (id, sku, name, base_code, base_name, size_name, sell_price, track_stock, updated_at) values (gen_random_uuid(), '${sku}', '${name}', '${baseCode}', '${baseName}', '${size}', ${price}, false, now()) returning id`).split('\n')[0];
    sql(`insert into inventory (id, store_id, product_id, is_listed, updated_at) values (gen_random_uuid(), '${storeId}', '${id}', true, now())`);
    ids.push(id);
  };
  add(`${base}-3S`, `Sz Frappe ${run}-Large`, base, `Sz Frappe ${run}`, 'Large', 4.75);
  add(`${base}-1S`, `Sz Frappe ${run}-Small`, base, `Sz Frappe ${run}`, 'Small', 3.35);
  add(`${base}-2S`, `Sz Frappe ${run}-Medium`, base, `Sz Frappe ${run}`, 'Medium', 4.15);
  add(`${one}-2S`, `Sz Iced Tea ${run}-Medium`, one, `Sz Iced Tea ${run}`, 'Medium', 2.5);
  try {
    await page.reload(); await page.waitForSelector('.tile'); await page.waitForTimeout(1500);
    const search = page.locator('.search-input');
    await search.fill(`Sz Frappe ${run}`); await page.waitForTimeout(400);
    const tiles = page.locator('.tile', { hasText: `Sz Frappe ${run}` });
    ok((await tiles.count()) === 1, `the 3 sizes show as one tile (${await tiles.count()})`);
    const tile = tiles.first();
    ok((await tile.locator('.name').innerText()).trim() === `Sz Frappe ${run}`, 'the tile shows the name without the size');
    ok(/3\.35.*4\.75/.test(await tile.locator('.price').innerText()), `the tile shows the price range (${await tile.locator('.price').innerText()})`);
    ok((await tile.getAttribute('data-test')) === 'tile-sizes', 'the tile is marked as having sizes');

    await tile.click();
    const picker = page.locator('[data-test=size-picker]');
    await picker.waitFor();
    const names = await picker.locator('.size-name').allInnerTexts();
    ok(names.join(',') === 'Small,Medium,Large', `the picker lists Small, Medium, Large in order (${names})`);
    const prices = await picker.locator('.size-price').allInnerTexts();
    ok(/3\.35/.test(prices[0]) && /4\.15/.test(prices[1]) && /4\.75/.test(prices[2]), `each size shows its price (${prices.join(' / ')})`);
    await picker.locator('[data-test=size-medium]').click();
    await page.waitForTimeout(300);
    ok(!(await picker.isVisible()), 'the picker closes after a size is picked');
    const line = page.locator('.line', { hasText: `Sz Frappe ${run}-Medium` });
    ok((await line.count()) === 1 && /4\.15/.test(await line.innerText()), 'the Medium size is added at its own price');

    // Enter on a search that finds one drink with sizes opens the picker
    await search.fill(`Sz Frappe ${run}`); await page.waitForTimeout(300); await search.press('Enter');
    ok(await picker.isVisible(), 'Enter opens the size picker');
    await picker.locator('[data-test=size-large]').click(); await page.waitForTimeout(300);
    ok((await page.locator('.line', { hasText: `Sz Frappe ${run}-Large` }).count()) === 1, 'Large is added from the picker');
    // scanning one size's code adds that size at once
    await search.fill(`${base}-1S`); await search.press('Enter'); await page.waitForTimeout(300);
    ok(!(await picker.isVisible()) && (await page.locator('.line', { hasText: `Sz Frappe ${run}-Small` }).count()) === 1, 'typing a size\'s code adds that size without the picker');

    // a drink sold in one size: its name and size on the tile, added at once
    await search.fill(`Sz Iced Tea ${run}`); await page.waitForTimeout(400);
    const t1 = page.locator('.tile', { hasText: `Sz Iced Tea ${run}` });
    ok((await t1.locator('.name').innerText()).trim() === `Sz Iced Tea ${run}` && (await t1.locator('[data-test=tile-size]').innerText()).trim().toLowerCase() === 'medium', 'a one-size drink shows its name and the size');
    await t1.click(); await page.waitForTimeout(300);
    ok(!(await picker.isVisible()) && (await page.locator('.line', { hasText: `Sz Iced Tea ${run}-Medium` }).count()) === 1, 'a one-size drink is added at once');
  } finally {
    sql(`delete from products where id in (${ids.map((i) => `'${i}'`).join(',')})`);
  }
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
