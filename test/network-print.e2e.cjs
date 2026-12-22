// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a store with a network printer (admin → Printers) prints the sale's receipt through LOK Print.
//  - the sale's receipt becomes a RECEIPT print job for the store's receipt printer (with "print automatically")
//  - Print on the receipt window sends it again as a new job
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 back and removes its test printer.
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
  const autoStart = pp01.printAuto;
  for (const x of await call('GET', `/printers?storeId=${pp01.id}`)) if (x.name.startsWith('E2E receipt')) await call('DELETE', `/printers/${x.id}`); // left over from an interrupted run
  await call('PATCH', `/stores/${pp01.id}`, { printAuto: true });
  const printer = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E receipt ' + String(Date.now()).slice(-4), host: '192.0.2.10', receipts: true });
  ok(!!printer.id, 'a network receipt printer is added to PP01');
  const jobs = async () => (await call('GET', `/printers/jobs?storeId=${pp01.id}`)).filter((j) => j.printerId === printer.id);

  const pos = await login('cashier1@pos.local');
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  await pos.locator('input[placeholder*="Scan"], .search input').first().fill('Mineral'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300);
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(600);
  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(3000);
  if (OUT) await pos.screenshot({ path: OUT + 'np-0-after-pay.png' });
  let list = await jobs();
  ok(list.length === 1 && list[0].kind === 'RECEIPT', `the sale's receipt is a print job for LOK Print (${list.map((j) => j.kind).join(', ')})`);
  ok(/^Receipt /.test(list[0]?.title ?? ''), `the job is named after the receipt ("${list[0]?.title}")`);
  ok(await pos.locator('.p-toast-message', { hasText: 'LOK Print is offline' }).count() > 0, 'no print app online: the cashier is told the slip is waiting');
  if (OUT) await pos.screenshot({ path: OUT + 'np-1-receipt.png' });

  await pos.getByRole('button', { name: 'Print', exact: true }).click(); await pos.waitForTimeout(2500);
  list = await jobs();
  ok(list.length === 2, `Print again sends a second job (${list.length})`);

  await call('DELETE', `/printers/${printer.id}`);
  await call('PATCH', `/stores/${pp01.id}`, { printAuto: autoStart });
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
