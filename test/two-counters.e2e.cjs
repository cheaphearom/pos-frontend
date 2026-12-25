// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a store with two counters and drink stations, like
//   Cashier 1 (POS 1), Cashier 2 (POS 2), Kitchen, Cold Drink and Hot Drink printers.
//  - Products: tick products, Kitchen station → "Cold Drink" (a station with no categories)
//  - the till's Printer button: this till chooses Cashier 2 (kept on the computer)
//  - a sale: the receipt goes to Cashier 2, the drink ticket to the Cold Drink printer
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 and the product back.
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
  const before = { printAuto: pp01.printAuto, printKitchen: pp01.printKitchen, printKitchenOnPay: pp01.printKitchenOnPay, kitchenStations: (pp01.kitchenStations ?? []).filter((s) => s.id !== 'e2e-cold') };
  for (const x of await call('GET', `/printers?storeId=${pp01.id}`)) if (x.name.startsWith('E2E2 ')) await call('DELETE', `/printers/${x.id}`); // left over
  await call('PATCH', `/stores/${pp01.id}`, { printAuto: true, printKitchen: true, printKitchenOnPay: false, kitchenStations: [...before.kitchenStations.filter((s) => s.id !== 'e2e-cold'), { id: 'e2e-cold', name: 'Cold Drink', categoryIds: [] }] });
  const mk = (b) => call('POST', '/printers', { storeId: pp01.id, ...b });
  const c1 = await mk({ name: 'E2E2 Cashier 1', host: '192.0.2.21', receipts: true, openDrawer: true });
  const c2 = await mk({ name: 'E2E2 Cashier 2', host: '192.0.2.22', receipts: true, openDrawer: true });
  const cold = await mk({ name: 'E2E2 Cold Drink', host: '192.0.2.23', receipts: false, kitchen: true, stationIds: ['e2e-cold'] });
  ok(!!(c1.id && c2.id && cold.id), 'PP01 gets Cashier 1, Cashier 2 and a Cold Drink printer');
  const mine = [c1.id, c2.id, cold.id];
  const jobs = async () => (await call('GET', `/printers/jobs?storeId=${pp01.id}`)).filter((j) => mine.includes(j.printerId));

  // Products: Mineral Water → Cold Drink, with the bulk action
  await adm.goto(W + '/products'); await adm.waitForTimeout(1200);
  await adm.fill('input[placeholder="Name, SKU or barcode"]', 'Mineral Water'); await adm.waitForTimeout(1200);
  const row = adm.locator('.p-datatable-tbody tr', { hasText: 'Mineral Water' }).first();
  await row.locator('.p-checkbox').first().click(); await adm.waitForTimeout(300);
  await adm.locator('[data-test=station-open]').click(); await adm.waitForTimeout(400);
  ok(await adm.locator('#station-names option[value="Cold Drink"]').count() === 1, 'the station box offers the stores\' station names (Cold Drink)');
  await adm.fill('[data-test=station-name]', 'Cold Drink');
  if (OUT) await adm.screenshot({ path: OUT + 'tc-0-station.png' });
  await adm.locator('[data-test=station-apply]').click(); await adm.waitForTimeout(1200);
  const pl = await call('GET', '/products?search=Mineral%20Water&limit=5'); const water = (pl.items ?? pl.data ?? pl).find((p) => p.name.includes('Mineral Water'));
  ok(water?.kitchenStation === 'Cold Drink', `Mineral Water now prints at Cold Drink (${water?.kitchenStation})`);

  // the till: choose this till's receipt printer
  const pos = await login('cashier1@pos.local');
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); localStorage.removeItem('pos.tillReceipt'); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(2000);
  const btn = pos.locator('[data-test=till-printer]');
  ok(await btn.count() === 1, 'the till shows a Printer button (the store has two receipt printers)');
  await btn.click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=till-printer-select]').click(); await pos.waitForTimeout(300);
  await pos.locator('.p-select-option', { hasText: 'E2E2 Cashier 2' }).click(); await pos.waitForTimeout(200);
  if (OUT) await pos.screenshot({ path: OUT + 'tc-1-till-printer.png' });
  await pos.locator('[data-test=till-printer-save]').click(); await pos.waitForTimeout(500);
  const saved = await pos.evaluate(() => JSON.parse(localStorage.getItem('pos.tillReceipt') ?? '{}'));
  ok(Object.values(saved).includes(c2.id), 'this till keeps Cashier 2 as its receipt printer (on this computer)');
  ok((await btn.textContent()).includes('E2E2 Cashier 2'), 'the button shows the chosen printer');

  // a sale
  await pos.locator('input[placeholder*="Scan"], .search input').first().fill('Mineral'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(400);
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(600);
  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(3500);
  const list = await jobs();
  const rc = list.filter((j) => j.kind === 'RECEIPT'), kt = list.filter((j) => j.kind === 'KITCHEN');
  ok(rc.length === 1 && rc[0].printerId === c2.id && rc[0].openDrawer, `the receipt goes to Cashier 2 and opens its drawer (${rc.map((j) => j.printerId === c2.id ? 'Cashier 2' : 'other').join(', ')})`);
  ok(!list.some((j) => j.printerId === c1.id), 'nothing goes to Cashier 1');
  ok(kt.length === 1 && kt[0].printerId === cold.id, `the drink ticket goes to the Cold Drink printer (${kt.length})`);
  if (OUT) await pos.screenshot({ path: OUT + 'tc-2-after-sale.png' });

  // clean up
  await call('PUT', '/products/kitchen-station', { productIds: [water.id], station: null });
  for (const id of mine) await call('DELETE', `/printers/${id}`);
  await call('PATCH', `/stores/${pp01.id}`, before);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
