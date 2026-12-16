// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: prices per sale type.
//  - admin: the product window's "Price by sale type" table (Walk-in, Dine-in, Take-away, App; sizes and add-ons,
//    no modifiers), set the take-away and app prices of the Iced Latte, saved
//  - POS: the same drink costs the take-away price on a takeaway order and the walk-in price on dine-in; switching
//    the order type prices the cart again; the sale is charged the take-away price
//  - puts the prices back (none) at the end
// Needs: seed data (PP01 in the City group, with a kitchen; cashier1), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (w = 1366, h = 860) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: OUT ? 2 : 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
  const shot = (p, n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
    return p.evaluate(() => localStorage.getItem('pos.accessToken'));
  };

  // ── Admin: the price table
  const adm = await newPage();
  const tok = await login(adm, 'admin@pos.local');
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; }
  };
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  const latte = await call('GET', `/products/lookup?code=CF-003&storeId=${pp01.id}`);
  const before = await call('GET', `/sale-type-prices/products/${latte.id}`);
  const city = before.groups.find((g) => g.groupId === pp01.groupId);
  const large = before.sizes.find((s) => s.name === 'Large');
  const oat = before.addons.flatMap((a) => a.options).find((o) => o.name === 'Oat milk');
  const wLarge = city.walkIn.sizes[large.id], wOat = city.walkIn.addons[oat.id];
  const shotId = before.addons.flatMap((a) => a.options).find((o) => o.name === 'Extra shot').id;
  const wShot = city.walkIn.addons[shotId];

  await adm.goto(W + '/products'); await adm.waitForTimeout(800);
  await adm.locator('.toolbar input').first().fill('CF-003'); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: 'Iced Latte' }).first().locator('td').nth(2).click(); await adm.waitForTimeout(1000);
  await adm.locator('[data-test=sec-saletype]').click();
  const box = adm.locator('[data-test=sale-type-prices]');
  await box.locator('table').waitFor({ timeout: 8000 });
  const heads = (await box.locator('thead th').allInnerTexts()).map((x) => x.trim());
  ok(heads.slice(1).map((h) => h.split('\n')[0]).join() === 'Walk-in,Dine-in,Take-away,BROWN APP' && heads[4].includes('every store'), `columns: ${heads.slice(1).join(' | ').replace(/\n/g, ' ')}`);
  ok((await box.locator('[data-test=st-group]').innerText()).includes(city.name), `store group picker, ${city.name} chosen (PP01's group)`);
  ok(await box.locator('[data-test="st-row-Large"]').count() === 1 && await box.locator('[data-test="st-row-Oat milk"]').count() === 1, 'rows: sizes and add-ons');
  ok(await box.locator('[data-test="st-row-50%"]').count() === 0, 'no row for sugar or ice (modifiers are free)');
  ok((await adm.locator('#st-TAKEAWAY-Large').getAttribute('placeholder')).includes(wLarge.toFixed(2)), `empty box shows the walk-in price ($${wLarge.toFixed(2)})`);
  const set = async (id, v) => { const i = adm.locator(`[id="${id}"]`); await i.scrollIntoViewIfNeeded(); await i.click(); await i.fill(v); await i.press('Tab'); };
  await set('st-TAKEAWAY-Large', (wLarge - 0.1).toFixed(2));
  await set('st-APP-Large', (wLarge + 0.1).toFixed(2));
  await set('st-APP-Oat milk', '0.80');
  await box.scrollIntoViewIfNeeded(); await shot(adm, 'st-1-admin-table');
  await adm.locator('[data-test=st-save]').click(); await adm.waitForTimeout(1500);
  const after = await call('GET', `/sale-type-prices/products/${latte.id}`);
  const rows = after.groups.find((g) => g.groupId === city.groupId).rows;
  ok(Math.abs(rows.TAKEAWAY?.sizes?.[large.id] - (wLarge - 0.1)) < 0.005, `saved: take-away Large $${rows.TAKEAWAY?.sizes?.[large.id]}`);
  const appRow = after.app?.row;
  ok(Math.abs(appRow?.sizes?.[large.id] - (wLarge + 0.1)) < 0.005 && Math.abs(appRow?.addons?.[oat.id] - 0.8) < 0.005, `saved: BROWN APP Large $${appRow?.sizes?.[large.id]}, oat milk +${appRow?.addons?.[oat.id]}`);
  ok(rows.DINE_IN === null, 'dine-in left empty: walk-in prices');

  // ── POS: take-away vs dine-in
  const pos = await newPage();
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  await pos.locator('.chip', { hasText: 'Coffee & Tea' }).click(); await pos.waitForTimeout(300);
  await pos.locator('.tile', { hasText: 'Iced Latte' }).first().click(); await pos.waitForTimeout(500);
  for (const o of ['Large', '50%', 'Less ice', 'Oat milk', 'Extra shot']) await pos.locator('.p-dialog .choice', { hasText: o }).first().click();
  const tw = (wLarge - 0.1 + wOat + wShot).toFixed(2), di = (wLarge + wOat + wShot).toFixed(2);
  ok((await pos.getByRole('button', { name: new RegExp(`Add \\$${tw.replace('.', '\\.')}`) }).count()) === 1, `takeaway: Add $${tw} (Large $${(wLarge - 0.1).toFixed(2)} take-away price)`);
  await shot(pos, 'st-2-pos-options-takeaway');
  await pos.getByRole('button', { name: /Add \$/ }).click(); await pos.waitForTimeout(300);
  const total = async () => (await pos.locator('.cart-panel').innerText()).replace(/\s+/g, ' ');
  ok((await total()).includes(tw), `cart: $${tw} on takeaway`);
  await pos.locator('[data-test=ot-dinein]').click(); await pos.waitForTimeout(300);
  await pos.getByRole('button', { name: 'No table' }).click(); await pos.waitForTimeout(400);
  ok((await total()).includes(di) && !(await total()).includes(tw), `switch to dine-in: the line is priced again at $${di} (walk-in)`);
  await shot(pos, 'st-3-pos-dinein');
  await pos.locator('[data-test=ot-takeaway]').click(); await pos.waitForTimeout(300);
  await pos.getByRole('button', { name: 'No number' }).click(); await pos.waitForTimeout(400);
  ok((await total()).includes(tw), `back to takeaway: $${tw} again`);
  await pos.keyboard.press('F9'); await pos.waitForSelector('.pay'); await pos.locator('.quick button').last().click();
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {}).then(() => pos.waitForSelector('text=Sale complete', { timeout: 10000 }));
  await shot(pos, 'st-4-receipt');
  const rec = await pos.locator('.receipt-box').textContent();
  ok(rec.includes(tw), `receipt: the take-away price $${tw}`);
  await pos.keyboard.press('Enter');
  const last = (await call('GET', `/sales?storeId=${pp01.id}&limit=1`));
  const sale = (last.data ?? last)[0];
  const full = sale ? await call('GET', `/sales/${sale.id}`) : null;
  ok(full && Math.abs(Number(full.items?.[0]?.unitPrice) - Number(tw)) < 0.005 && full.orderType === 'TAKEAWAY', `server charged $${full?.items?.[0]?.unitPrice} for a ${full?.orderType} sale`);
  if (full?.id) await call('POST', `/sales/${full.id}/void`, { reason: 'sale type prices e2e' });

  // ── back to the walk-in prices
  await call('PUT', `/sale-type-prices/products/${latte.id}`, { rows: ['TAKEAWAY', 'APP'].map((t) => ({ saleType: t, ...(t !== 'APP' && { groupId: city.groupId }), sizes: before.sizes.map((s) => ({ optionId: s.id, price: null })), addons: [{ optionId: oat.id, price: null }] })) });

  console.log('page errors:', errors.length, errors.slice(0, 5));
  ok(!errors.length, 'no page errors');
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
