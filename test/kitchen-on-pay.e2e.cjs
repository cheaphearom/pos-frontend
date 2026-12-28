// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: order tickets print when the cashier presses Pay (store setting "print kitchen tickets on Pay").
//  - Pay prints the kitchen ticket (a KITCHEN print job for LOK Print) before payment
//  - Pay again with the same order: no second ticket; after a change: one more (UPDATED)
//  - after the sale only the receipt prints, with the order ticket's code
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 back and removes its test printers.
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
  const start = { printAuto: pp01.printAuto, printKitchen: pp01.printKitchen, printKitchenOnPay: pp01.printKitchenOnPay, kitchenStations: pp01.kitchenStations };
  for (const x of await call('GET', `/printers?storeId=${pp01.id}`)) if (x.name.startsWith('E2E ')) await call('DELETE', `/printers/${x.id}`); // left over from an interrupted run

  // the store setting, on the Stores page
  await adm.goto(W + '/stores'); await adm.waitForTimeout(1000);
  await adm.locator('.st-card', { hasText: 'PP01' }).first().click(); await adm.waitForTimeout(800);
  if (!(await adm.locator('[data-test=kitchen-when]').count())) await adm.getByText('Kitchen ticket (no prices)').click();
  ok(await adm.locator('[data-test=kitchen-when]').getByText('When Pay is pressed').count() === 1, 'Stores: "When Pay is pressed" choice under Kitchen ticket');
  await adm.locator('[data-test=kitchen-when]').scrollIntoViewIfNeeded();
  if (OUT) await adm.screenshot({ path: OUT + 'kp-1-store-setting.png' });
  await adm.keyboard.press('Escape');

  await call('PATCH', `/stores/${pp01.id}`, { printAuto: true, printKitchen: true, printKitchenOnPay: true, kitchenStations: [] });
  const receiptPr = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E receipt', host: '192.0.2.11', receipts: true });
  const kitchenPr = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E kitchen', host: '192.0.2.12', receipts: false, kitchen: true });
  const jobs = async () => (await call('GET', `/printers/jobs?storeId=${pp01.id}`)).filter((j) => j.printerId === receiptPr.id || j.printerId === kitchenPr.id);
  const kinds = async () => (await jobs()).map((j) => j.kind).sort().join(',');

  const pos = await login('cashier1@pos.local');
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  await pos.locator('input[placeholder*="Scan"], .search input').first().fill('Mineral'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300);

  const pay = async () => { await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(2500); };
  const closePay = async () => { await pos.keyboard.press('Escape'); await pos.waitForTimeout(400); };
  ok(await kinds() === '', 'nothing printed while the order is rung up');
  await pay();
  ok(await kinds() === 'KITCHEN', `Pay prints the kitchen ticket before payment (${await kinds()})`);
  if (OUT) await pos.screenshot({ path: OUT + 'kp-2-pay.png' });
  await closePay(); await pay();
  ok(await kinds() === 'KITCHEN', 'Pay again with the same order: no second ticket');
  await closePay();
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300);
  await pay();
  const k = (await jobs()).filter((j) => j.kind === 'KITCHEN');
  ok(k.length === 2, `the order changed: Pay prints it again (${k.length} kitchen tickets)`);

  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(3000);
  ok(await kinds() === 'KITCHEN,KITCHEN,RECEIPT', `after the sale only the receipt prints (${await kinds()})`);
  const rc = await pos.locator('.receipt-box').innerText();
  ok(/Order ticket\s*#[0-9A-F]{4}/.test(rc), 'the receipt shows the order ticket code');
  if (OUT) await pos.screenshot({ path: OUT + 'kp-3-receipt.png' });

  await call('DELETE', `/printers/${receiptPr.id}`); await call('DELETE', `/printers/${kitchenPr.id}`);
  await call('PATCH', `/stores/${pp01.id}`, start);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
