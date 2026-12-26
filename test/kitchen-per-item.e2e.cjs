// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: one kitchen slip per item, numbered across the order (store setting "One slip per item").
//  - Stores page: the setting is saved
//  - a sale of 2 x Mineral Water (Cold Drink) + 1 Coca-Cola (Hot Drink, for the test): Cold Drink prints 1/3 and 2/3,
//    Hot Drink prints 3/3
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 and the products back.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const login = async (email) => {
    const p = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
    return p;
  };
  const adm = await login('admin@pos.local');
  const tok = await adm.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; }
  };
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  const before = { printAuto: pp01.printAuto, printKitchen: pp01.printKitchen, printKitchenOnPay: pp01.printKitchenOnPay, kitchenPerItem: !!pp01.kitchenPerItem, kitchenStations: (pp01.kitchenStations ?? []).filter((s) => !s.id.startsWith('e2e-pi')) };
  for (const x of await call('GET', `/printers?storeId=${pp01.id}`)) if (x.name.startsWith('E2E3 ')) await call('DELETE', `/printers/${x.id}`);
  await call('PATCH', `/stores/${pp01.id}`, { printAuto: true, printKitchen: true, printKitchenOnPay: false, kitchenStations: [...before.kitchenStations, { id: 'e2e-pi-cold', name: 'PI Cold', categoryIds: [] }, { id: 'e2e-pi-hot', name: 'PI Hot', categoryIds: [] }] });

  // the Stores page setting
  await adm.goto(W + '/stores'); await adm.waitForSelector('.st-card');
  await adm.locator('.st-card', { hasText: 'PP01' }).click(); await adm.waitForTimeout(600);
  const sw = adm.locator('[data-test=kitchen-per-item]');
  ok(await sw.count() === 1, 'Stores: the "One slip per item" setting shows with kitchen tickets on');
  await sw.locator('.p-toggleswitch').click();
  await adm.locator('.p-dialog').getByRole('button', { name: /Save/ }).last().click(); await adm.waitForTimeout(1200);
  ok((await call('GET', '/stores')).find((s) => s.code === 'PP01').kitchenPerItem === true, 'the setting is saved');

  const mk = (b) => call('POST', '/printers', { storeId: pp01.id, receipts: false, kitchen: true, ...b });
  const cold = await mk({ name: 'E2E3 Cold', host: '192.0.2.31', stationIds: ['e2e-pi-cold'] });
  const hot = await mk({ name: 'E2E3 Hot', host: '192.0.2.32', stationIds: ['e2e-pi-hot'] });
  const find = async (q) => { const r = await call('GET', `/products?search=${encodeURIComponent(q)}&limit=5`); return (r.items ?? r.data ?? r).find((p) => p.name.includes(q)); };
  const water = await find('Mineral Water'), coke = await find('Coca-Cola');
  await call('PUT', '/products/kitchen-station', { productIds: [water.id], station: 'PI Cold' });
  await call('PUT', '/products/kitchen-station', { productIds: [coke.id], station: 'PI Hot' });
  const jobs = async () => (await call('GET', `/printers/jobs?storeId=${pp01.id}`)).filter((j) => [cold.id, hot.id].includes(j.printerId));

  const pos = await login('cashier1@pos.local');
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(2000);
  const search = pos.locator('input[placeholder*="Scan"], .search input').first();
  await search.fill('Mineral'); await pos.waitForTimeout(500);
  for (let k = 0; k < 2; k++) { await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300); }
  await search.fill('Coca'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Coca-Cola' }).first().click(); await pos.waitForTimeout(400);
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(600);
  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(4000);
  const parts = await pos.locator('[data-test=kt-part]').allTextContents();
  ok(JSON.stringify(parts) === JSON.stringify(['1 / 3', '2 / 3', '3 / 3']), `three slips numbered 1/3, 2/3, 3/3 (${parts.join(', ')})`);
  if (OUT) { const el = pos.locator('[data-test=kt-part]').first().locator('xpath=ancestor::div[contains(@class,"slip")]'); await el.screenshot({ path: OUT + 'pi-slip.png' }).catch(() => undefined); }
  const list = await jobs();
  ok(list.filter((j) => j.printerId === cold.id).length === 2, `Cold Drink prints 2 slips (the 2 waters) (${list.filter((j) => j.printerId === cold.id).length})`);
  ok(list.filter((j) => j.printerId === hot.id).length === 1, `Hot Drink prints 1 slip (${list.filter((j) => j.printerId === hot.id).length})`);

  // clean up
  await call('PUT', '/products/kitchen-station', { productIds: [water.id, coke.id], station: null });
  for (const p of [cold, hot]) await call('DELETE', `/printers/${p.id}`);
  await call('PATCH', `/stores/${pp01.id}`, before);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
