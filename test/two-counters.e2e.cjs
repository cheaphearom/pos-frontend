// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a store with two counters and drink stations, like
//   Cashier 1 (POS 1), Cashier 2 (POS 2), Kitchen, Cold Drink and Hot Drink printers.
//  - Products: tick products, Kitchen station → "Cold Drink" (a station with no categories)
//  - Printers page: POS 2's card (its print app PC) → Cashier printer "Cashier 2"
//  - the till on that PC finds it by itself (it asks LOK Print at 127.0.0.1:17800, faked here): no setup on the till
//  - a till on a PC without LOK Print shows a warning and prints on the store's first receipt printer
//  - a sale: the receipt goes to Cashier 2, the drink ticket to the Cold Drink printer
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 and the product back.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const login = async (email, whoami) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' });
    // LOK Print on this PC: answers who it is, or (no whoami) nothing is running
    await ctx.route('http://127.0.0.1:17800/whoami', (r) => whoami ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(whoami) }) : r.abort());
    const p = await ctx.newPage();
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

  // two print apps (POS 1 and POS 2 PCs); the Printers page sets POS 2 → Cashier 2
  const pairApp = async (name) => {
    const code = (await call('POST', '/printers/pair-code', { storeId: pp01.id })).code;
    return (await fetch(API + '/print-agent/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name, version: '0.1.1', os: 'windows' }) }).then((r) => r.json()));
  };
  const app1 = await pairApp('E2E2-POS1'), app2 = await pairApp('E2E2-POS2');
  ok(!!(app1.agentId && app2.agentId), 'two print apps are linked to PP01');
  await adm.goto(W + '/printers'); await adm.waitForTimeout(1500);
  await adm.locator('[data-test=printer-store-filter]').click();
  await adm.getByRole('option', { name: /^PP01/ }).click(); await adm.waitForTimeout(800);
  const group = adm.locator('[data-test=printer-group]', { hasText: 'PP01' }).first();
  const card2 = group.locator('[data-test=print-app-agent]', { hasText: 'E2E2-POS2' });
  ok(await card2.count() === 1 && await group.locator('[data-test=print-app-agent]', { hasText: 'E2E2-POS1' }).count() === 1, 'the Printers page shows one card per POS');
  await card2.locator('[data-test=print-app-cashier]').click(); await adm.waitForTimeout(300);
  await adm.locator('.p-select-option', { hasText: 'E2E2 Cashier 2' }).click(); await adm.waitForTimeout(1200);
  if (OUT) await group.screenshot({ path: OUT + 'tc-1-pos-cards.png' });
  const agents = await call('GET', `/printers/agents?storeId=${pp01.id}`);
  ok(agents.find((a) => a.id === app2.agentId)?.receiptPrinterId === c2.id, 'POS 2\'s cashier printer is saved as Cashier 2');

  // a till on a PC without LOK Print: a warning, receipts on the store's first receipt printer
  const lost = await login('cashier1@pos.local');
  await lost.goto(W + '/pos'); await lost.waitForSelector('.tile'); await lost.waitForTimeout(2500);
  const warn = (await lost.locator('[data-test=till-printer]').textContent().catch(() => '')) ?? '';
  ok(/Till printer not set/.test(warn), `a till that can't find LOK Print warns (${warn.trim()})`);
  await lost.context().close();

  // the till on POS 2's PC: finds Cashier 2 by itself
  const pos = await login('cashier1@pos.local', { agentId: app2.agentId, storeCode: 'PP01', name: 'E2E2-POS2', version: '0.1.1' });
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(2500);
  const tag = pos.locator('[data-test=till-printer]');
  ok(await tag.count() === 1 && (await tag.textContent()).includes('E2E2 Cashier 2') && !/not set/.test(await tag.textContent()), 'the till shows Cashier 2 without anyone choosing it');
  if (OUT) await pos.screenshot({ path: OUT + 'tc-2-till.png' });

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
  if (OUT) await pos.screenshot({ path: OUT + 'tc-3-after-sale.png' });

  // clean up
  await call('PUT', '/products/kitchen-station', { productIds: [water.id], station: null });
  for (const id of mine) await call('DELETE', `/printers/${id}`);
  for (const a of [app1, app2]) await call('DELETE', `/printers/agents/${a.agentId}`);
  await call('PATCH', `/stores/${pp01.id}`, before);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
