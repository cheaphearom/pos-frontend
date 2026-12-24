// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: category icons and item points.
//  - Categories: a category with icons shows them in the list and in the edit popup (normal + selected)
//  - POS: the category tab shows its icon, and the selected icon once chosen
//  - Products: the popup has "Loyalty points" with the BROWN points; a change is saved with Save
//  - POS: with a member, a line with points shows "Pay with N points"; paying takes the line off the bill, the receipt says so
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. The products it makes are switched off.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const PNG = (r) => Buffer.from(r ? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==' : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (vp = { width: 1280, height: 860 }) => {
    const p = await (await browser.newContext({ viewport: vp })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    return p;
  };
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  };
  const run = Date.now().toString(36).toUpperCase();
  const adm = await page();
  await login(adm, 'admin@pos.local');
  const tok = await adm.evaluate(() => localStorage.getItem('pos.accessToken'));
  const api = async (method, p, body, raw) => {
    const r = await fetch(API + p, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': raw ? 'image/png' : 'application/json' }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    try { return await r.json(); } catch { return null; }
  };
  const pp01 = (await api('GET', '/stores')).find((s) => s.code === 'PP01');

  // a BROWN menu: one group with one category, a bun with 30 / 30 points
  const group = `E2E Pts ${run}`, cat = `E2E Buns ${run}`, sku = `E2EPB-${run}`, bun = `Points Bun ${run}`;
  const menu = { code: '100', result: { groups: [{ group_id: '1', group_name: group, categories: [{ category_id: '2', category_name: cat, items: [
    { item_id: sku, item_name: bun, price: '2', detail: { id_menu: sku, prices: [{ price: '2', get_point: '30', spend_point: '30', fcode: '1', default_size: '1' }], modifiers: [], addons: [] } },
  ] }] }] } };
  // into the price group PP01 sells at (its store group's, else ALL-P)
  const sg = (await api('GET', '/store-groups')).groups.find((x) => x.stores.some((st) => st.id === pp01.id));
  const pgId = sg?.priceGroup?.id ?? (await api('GET', '/price-groups')).find((x) => x.kind === 'ALL').id;
  const sync = await api('POST', '/products/brown-sync', { priceGroupId: pgId, response: menu });
  ok(sync?.items === 1 && sync.pointsUpdated === 1, `menu synced with points (${JSON.stringify(sync).slice(0, 80)})`);
  const cats = await api('GET', '/categories');
  const g = cats.find((c) => c.name === group && !c.parentId);
  await api('POST', `/categories/${g.id}/image/image`, null, PNG(false));
  await api('POST', `/categories/${g.id}/image/active`, null, PNG(true));

  // Categories page
  await adm.goto(W + '/categories'); await adm.waitForTimeout(900);
  await adm.locator('.toolbar input').first().fill(group); await adm.waitForTimeout(400);
  const row = adm.locator('.p-datatable-tbody tr', { hasText: group }).first();
  ok(await row.locator('img.ic').count() === 1, 'the list shows the group icon');
  await row.getByRole('button', { name: 'Edit' }).click(); await adm.waitForTimeout(500);
  ok(await adm.locator('[data-test=icon-image] .icon-box img').count() === 1 && await adm.locator('[data-test=icon-active] .icon-box img').count() === 1, 'the edit popup shows the icon and the selected icon');
  if (OUT) await adm.screenshot({ path: OUT + 'category-icons.png' });
  await adm.keyboard.press('Escape');

  // Products: the points section
  await adm.goto(W + '/products'); await adm.waitForTimeout(800);
  await adm.locator('.toolbar input').first().fill(sku); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: bun }).first().locator('td').nth(2).click(); await adm.waitForTimeout(1200);
  const summary = await adm.locator('[data-test=sec-points]').innerText();
  ok(/Every size: earn 30 · pay 30/.test(summary), `the product shows its points: ${summary.replace(/\s+/g, ' ')}`);
  await adm.locator('[data-test=sec-points]').click(); await adm.waitForTimeout(400);
  const earnIn = adm.locator('[data-test=points-row]').first().locator('input').first();
  await earnIn.fill('35'); await earnIn.press('Tab');
  if (OUT) await adm.screenshot({ path: OUT + 'product-points.png' });
  await adm.locator('[data-test=dlg-points]').getByRole('button', { name: 'Done' }).click(); await adm.waitForTimeout(300);
  await adm.locator('.p-dialog').getByRole('button', { name: 'Save' }).click(); await adm.waitForTimeout(1200);
  const prod = await api('GET', '/products/lookup?code=' + sku + '&storeId=' + pp01.id);
  const saved = (await api('GET', '/products/' + prod.id)).points;
  ok(saved?.length === 1 && saved[0].earn === 35 && saved[0].redeem === 30, `Save keeps the points: ${JSON.stringify(saved)}`);

  // POS
  const phone = '097' + String(Date.now()).slice(-7);
  const member = await api('POST', '/customers', { name: 'E2E Points ' + run, phone });
  await api('POST', `/customers/${member.id}/points/adjust`, { points: 100, reason: 'item points e2e' });
  const pos = await page({ width: 1366, height: 768 });
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  const tab = pos.locator('.cats .chip', { hasText: group });
  const src0 = await tab.locator('img.chip-ic').getAttribute('src');
  ok(/\/categories\/.+\/image\/image\?v=/.test(src0 ?? ''), 'the POS tab shows the group icon');
  await tab.click(); await pos.waitForTimeout(400);
  ok(/\/image\/active\?v=/.test(await tab.locator('img.chip-ic').getAttribute('src') ?? ''), 'the chosen tab shows the selected icon');
  await pos.locator('.tile', { hasText: bun }).first().click(); await pos.waitForTimeout(400);
  ok(await pos.locator('[data-test=pay-points]').count() === 0, 'no member: no "Pay with points"');
  await pos.locator('.cats .chip', { hasText: /^All$/ }).first().click(); await pos.waitForTimeout(300);
  await pos.locator('.tile', { hasText: 'Mineral Water 500ml' }).first().click(); await pos.waitForTimeout(400);
  await pos.getByRole('button', { name: /Add member/ }).click(); await pos.waitForTimeout(400);
  await pos.locator('.p-dialog input').first().fill(phone); await pos.keyboard.press('Enter'); await pos.waitForTimeout(1200);
  const before = await pos.locator('.pay-btn').innerText();
  const btn = pos.locator('.line', { hasText: bun }).locator('[data-test=pay-points]');
  ok((await btn.innerText()).includes('Pay with 30 points'), 'the bun line offers "Pay with 30 points"');
  await btn.click(); await pos.waitForTimeout(400);
  ok((await btn.innerText()).includes('Paid with 30 points'), 'the line shows "Paid with 30 points"');
  const after = await pos.locator('.pay-btn').innerText();
  ok(after !== before, `the amount to pay drops (${before.trim()} → ${after.trim()})`);
  if (OUT) await pos.screenshot({ path: OUT + 'pos-pay-points.png' });
  await pos.keyboard.press('F9'); await pos.waitForSelector('.pay'); await pos.locator('.quick button').first().click();
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {});
  await pos.waitForSelector('text=Sale complete', { timeout: 10000 });
  await pos.waitForTimeout(800);
  const left = (await api('GET', `/customers/${member.id}`)).points;
  ok(left >= 70 && left < 100, `the member paid 30 points (balance ${left}, with points earned on the water)`);
  ok(await pos.locator('[data-test=receipt-points-item]', { hasText: 'Paid with 30 points' }).count() >= 1, 'the receipt says the bun was paid with 30 points');

  // clean up
  await api('PATCH', `/products/${prod.id}`, { isActive: false });
  await api('PATCH', `/customers/${member.id}`, { isActive: false });
  const k = cats.find((c) => c.name === cat && c.parentId === g.id);
  if (k) await api('DELETE', `/categories/${k.id}`);
  await api('DELETE', `/categories/${g.id}`);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
