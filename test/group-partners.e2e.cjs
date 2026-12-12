// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: which delivery partners each store group works with, and products a partner does not sell.
//  - admin, Store groups: each group's partners; untick NHAM24 on the City group
//  - admin, product window: NHAM24 shows "—" in City; untick GRAB for Bread Loaf in City; saved
//  - admin, Products list: bulk "Delivery partner" (Beer not sold on GRAB in City), filter "Not on GRAB", the tags
//  - admin, Delivery partners: each partner's store groups and its "not sold" count
//  - POS (PP01, City): NHAM24 is not offered; on a GRAB order Bread Loaf and Beer are hidden, walk-in still sells them;
//    switching a cart with Bread Loaf to GRAB is refused
//  - puts everything back at the end
// Needs: seed data (PP01 in the City group; GRAB, FOODPANDA, NHAM24; cashier1), API on :3000, vite preview on :4173.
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

  const adm = await newPage();
  const tok = await login(adm, 'admin@pos.local');
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; }
  };
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  const partners = await call('GET', '/delivery-partners');
  const id = (c) => partners.find((p) => p.code === c).id;
  const bread = await call('GET', `/products/lookup?code=SKU-0020&storeId=${pp01.id}`);
  const beer = await call('GET', `/products/lookup?code=SKU-0007&storeId=${pp01.id}`);
  const city = (await call('GET', '/store-groups')).groups.find((g) => g.id === pp01.groupId);

  // ── Store groups: untick NHAM24 on City
  await adm.goto(W + '/store-groups'); await adm.waitForTimeout(900);
  const card = adm.locator('[data-test=group-card]', { hasText: city.name });
  const has = async (c) => (await card.locator('[data-test=group-partners] .ptag').allInnerTexts()).map((x) => x.trim()).includes(c);
  ok(await has('GRAB') && await has('FOODPANDA') && await has('NHAM24'), `${city.name}: GRAB, FOODPANDA and NHAM24`);
  await card.locator('[data-test=group-partners-edit]').click(); await adm.waitForTimeout(400);
  await adm.locator('[data-test=group-partner-checks] label', { hasText: 'NHAM24' }).click();
  await shot(adm, 'gp-1-group-partners');
  await adm.locator('[data-test=group-save]').click(); await adm.waitForTimeout(900);
  ok(await has('GRAB') && await has('FOODPANDA') && !(await has('NHAM24')), 'saved: NHAM24 gone from the group card');
  ok(!(await call('GET', '/store-groups')).groups.find((g) => g.id === city.id).partnerIds.includes(id('NHAM24')), 'API: City no longer works with NHAM24');
  await shot(adm, 'gp-2-groups');

  // ── Product window: Bread Loaf not on GRAB in City
  await adm.goto(W + '/products'); await adm.waitForTimeout(900);
  await adm.locator('.toolbar input').first().fill('SKU-0020'); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: 'Bread Loaf' }).first().locator('td').nth(2).click(); await adm.waitForTimeout(1000);
  await adm.locator('[data-test=sec-prices]').click();
  await adm.locator('[data-test=group-prices] table').waitFor({ timeout: 8000 }); await adm.waitForTimeout(500);
  const row = adm.locator('[data-test=group-price-row]', { hasText: city.name });
  const heads = (await adm.locator('[data-test=group-prices] thead th').allInnerTexts()).map((x) => x.trim());
  const nhamCol = heads.indexOf('NHAM24'), grabCol = heads.indexOf('GRAB');
  ok(nhamCol > 0 && (await row.locator('td').nth(nhamCol).innerText()).trim() === '—', `NHAM24 column: "—" in ${city.name} (the group does not work with it)`);
  await row.locator('td').nth(grabCol).locator('[data-test=partner-sold]').click(); await adm.waitForTimeout(200);
  ok(await row.locator('td').nth(grabCol).locator('input.gp-in').isDisabled(), 'GRAB unticked: its price box is off');
  await row.scrollIntoViewIfNeeded(); await shot(adm, 'gp-3-product-table');
  await adm.locator('[data-test=sec-done]').click(); await adm.waitForTimeout(300);
  await adm.getByRole('button', { name: 'Save', exact: true }).click(); await adm.waitForTimeout(1500);
  const pp = await call('GET', `/delivery-partners/products/${bread.id}`);
  ok(pp.unlisted.some((u) => u.partnerId === id('GRAB') && u.groupId === city.id), 'saved: Bread Loaf not sold on GRAB in City');

  // ── Products list: bulk, filter, tags
  await adm.locator('.toolbar input').first().fill('SKU-0007'); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: 'Beer' }).first().locator('.p-checkbox').click(); await adm.waitForTimeout(200);
  await adm.locator('[data-test=items-open]').click(); await adm.waitForTimeout(400);
  const dlg = adm.locator('[data-test=items-dlg]');
  await dlg.locator('[data-test=items-partner]').click(); await adm.locator('.p-select-option', { hasText: 'GRAB ·' }).click();
  await dlg.locator('[data-test=items-group]').click(); await adm.locator('.p-select-option', { hasText: city.name }).click();
  await shot(adm, 'gp-4-bulk');
  await dlg.locator('[data-test=items-apply]').click(); await adm.waitForTimeout(1200);
  ok((await call('GET', `/delivery-partners/products/${beer.id}`)).unlisted.some((u) => u.partnerId === id('GRAB') && u.groupId === city.id), 'bulk: Beer not sold on GRAB in City');
  await adm.locator('.toolbar input').first().fill(''); await adm.waitForTimeout(300);
  await adm.locator('[data-test=filter-not-on]').click(); await adm.locator('.p-select-option', { hasText: 'Not on GRAB' }).click(); await adm.waitForTimeout(1200);
  const names = (await adm.locator('.p-datatable-tbody tr .nm').allInnerTexts()).map((x) => x.trim());
  ok(names.length === 2 && names.every((n) => /not on GRAB/.test(n)) && names.some((n) => n.startsWith('Beer')) && names.some((n) => n.startsWith('Bread Loaf')), `filter "Not on GRAB": ${names.map((n) => n.split('\n')[0]).join(', ')}`);
  await shot(adm, 'gp-5-filter');

  // ── Delivery partners page
  await adm.goto(W + '/delivery-partners'); await adm.waitForTimeout(900);
  const grabCard = adm.locator('[data-test=partner-card]', { hasText: 'GRAB' }).first();
  const nhamCard = adm.locator('[data-test=partner-card]', { hasText: 'NHAM24' }).first();
  ok((await grabCard.locator('[data-test=partner-groups]').innerText()).includes(city.code) && (await grabCard.locator('[data-test=partner-unlisted]').innerText()).includes('2'), 'GRAB: its store groups, "not sold: 2"');
  ok(!(await nhamCard.locator('[data-test=partner-groups]').innerText()).includes(city.code), `NHAM24: ${city.code} not listed`);
  await shot(adm, 'gp-6-partners');

  // ── POS at PP01
  const pos = await newPage();
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  const search = pos.locator('.search-input');
  const tiles = async (q) => { await search.fill(q); await pos.waitForTimeout(400); return pos.locator('.tile').count(); };
  ok(await tiles('Bread Loaf') === 1, 'walk-in: Bread Loaf on the grid');
  await pos.locator('.tile', { hasText: 'Bread Loaf' }).first().click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  const picks = (await pos.locator('[data-test=partner-pick]').allInnerTexts()).join(' ');
  ok(picks.includes('GRAB') && picks.includes('FOODPANDA') && !picks.includes('NHAM24'), 'partner window: GRAB and FOODPANDA, no NHAM24');
  await pos.locator('[data-test=partner-pick]', { hasText: 'GRAB' }).click();
  await pos.locator('[data-test=partner-no]').fill('GP-' + String(Date.now()).slice(-5));
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(500);
  ok((await pos.locator('.p-toast').innerText().catch(() => '')).includes('Not sold on GRAB: Bread Loaf'), 'Bread Loaf in the cart: switching to GRAB is refused');
  await shot(pos, 'gp-7-pos-refused');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);
  await pos.locator('.cart-panel').getByRole('button', { name: 'Clear', exact: true }).click(); await pos.waitForTimeout(300);
  if (await pos.locator('.p-confirmdialog').count()) await pos.locator('.p-confirmdialog-accept-button').first().click();
  await pos.waitForTimeout(300);
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=partner-pick]', { hasText: 'GRAB' }).click();
  await pos.locator('[data-test=partner-no]').fill('GP-' + String(Date.now()).slice(-5));
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(500);
  const onGrab = await pos.locator('[data-test=partner-banner]').count() === 1;
  ok(onGrab, 'empty cart: GRAB order started');
  if (onGrab) {
    ok(await tiles('Bread Loaf') === 0 && await tiles('Beer 330') === 0, 'GRAB order: Bread Loaf and Beer hidden');
    ok(await tiles('Bananas') === 1, 'GRAB order: other products still shown');
    await search.fill('Bread'); await pos.waitForTimeout(300);
    await shot(pos, 'gp-8-pos-grab');
    await pos.locator('[data-test=ot-walkin], [data-test=ot-takeaway]').first().click(); await pos.waitForTimeout(400);
    if (await pos.getByRole('button', { name: 'No number' }).count()) { await pos.getByRole('button', { name: 'No number' }).click(); await pos.waitForTimeout(300); }
    ok(await tiles('Bread Loaf') === 1, 'back to walk-in: Bread Loaf shown again');
  }

  // ── back as before
  await call('PUT', '/delivery-partners/items', { partnerId: id('GRAB'), productIds: [bread.id, beer.id], sold: true });
  await call('PATCH', `/store-groups/${city.id}`, { code: city.code, name: city.name, note: city.note, partnerIds: partners.map((p) => p.id) });

  console.log('page errors:', errors.length, errors.slice(0, 5));
  ok(!errors.length, 'no page errors');
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
