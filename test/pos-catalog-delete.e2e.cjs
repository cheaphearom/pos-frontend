// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a product deleted from the database (e.g. after clearing the catalog) disappears from the till.
//  - the till keeps the catalog offline and later asks only for changes; a deleted product is never sent again
//  - the server sends how many products the store sells (total); a till holding more downloads the whole list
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
  // the catalog the till saved in IndexedDB: its store and products
  const saved = () => page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('pos-offline', 1);
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result, st = db.transaction(db.objectStoreNames[0], 'readonly').objectStore(db.objectStoreNames[0]);
      const keys = st.getAllKeys();
      keys.onsuccess = () => {
        const k = keys.result.find((x) => String(x).startsWith('catalog:'));
        if (!k) return res(null);
        const g = st.get(k);
        g.onsuccess = () => res({ storeId: String(k).slice(8), skus: g.result.products.map((p) => p.sku) });
      };
    };
  }));
  const load = async () => { await page.goto(W + '/pos'); await page.waitForSelector('.tile'); await page.waitForTimeout(1500); };

  await page.goto(W + '/login');
  await page.fill('#email', 'cashier1@pos.local'); await page.fill('#password', 'Password@123');
  await page.click('button[type=submit]');
  await page.waitForURL(W + '/pos');
  await load();
  const first = await saved();
  ok(!!first && first.skus.length > 0, `the till saved its catalog (${first?.skus.length} products)`);

  // a product added on the server reaches the till as a change
  const sku = 'E2E-DEL-' + Date.now().toString(36).toUpperCase();
  const id = sql(`insert into products (id, sku, name, sell_price, track_stock, updated_at) values (gen_random_uuid(), '${sku}', 'E2E Deleted ${sku}', 1.5, false, now()) returning id`).split('\n')[0];
  sql(`insert into inventory (id, store_id, product_id, is_listed, updated_at) values (gen_random_uuid(), '${first.storeId}', '${id}', true, now())`);
  await load();
  ok((await saved()).skus.includes(sku), 'a new product reaches the till');

  // deleted on the server (as when the catalog is cleared): the till drops it on its next sync
  sql(`delete from products where id = '${id}'`);
  await load();
  const after = await saved();
  ok(!after.skus.includes(sku), 'the deleted product is gone from the till');
  ok(after.skus.length === first.skus.length, `the till holds the store's products again (${after.skus.length})`);
  await page.locator('.search-input').fill(sku);
  await page.waitForTimeout(400);
  ok((await page.locator('.tile', { hasText: sku }).count()) === 0, 'searching for it finds nothing');

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
