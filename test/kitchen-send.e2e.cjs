// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the till's Send order button (store setting "Kitchen / bar tickets print: Send order button").
//  - Send order prints the kitchen ticket before payment; pressing it again with no change prints nothing
//  - after adding an item, it prints only the new one (ADD); after taking one off, a CANCEL line
//  - completing the sale prints what was never sent, and no full kitchen ticket again; the receipt shows the order code
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts PP01 back and removes its test printers.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const login = async (email) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' });
    await ctx.route('http://127.0.0.1:17800/**', (r) => r.abort());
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
  const start = { printAuto: pp01.printAuto, printKitchen: pp01.printKitchen, printKitchenOnPay: pp01.printKitchenOnPay, printKitchenOnSend: pp01.printKitchenOnSend, kitchenStations: pp01.kitchenStations, kitchenPerItem: pp01.kitchenPerItem };
  for (const x of await call('GET', `/printers?storeId=${pp01.id}`)) if (x.name.startsWith('E2E ')) await call('DELETE', `/printers/${x.id}`);

  // the store setting
  await call('PATCH', `/stores/${pp01.id}`, { printKitchen: true });
  await adm.goto(W + '/stores'); await adm.waitForTimeout(1000);
  await adm.locator('.st-card', { hasText: 'PP01' }).first().click(); await adm.waitForTimeout(800);
  const when = adm.locator('[data-test=kitchen-when]');
  ok(await when.getByText('Send order button').count() === 1, 'Stores: "Send order button" choice under Kitchen ticket');
  await when.getByText('Send order button').click(); await adm.waitForTimeout(300);
  ok(/Send order/.test(await when.innerText()), 'choosing it explains the button');
  await when.scrollIntoViewIfNeeded();
  if (OUT) await adm.screenshot({ path: OUT + 'ks-1-store-setting.png' });
  await adm.keyboard.press('Escape');

  const set = await call('PATCH', `/stores/${pp01.id}`, { printAuto: true, printKitchen: true, printKitchenOnPay: false, printKitchenOnSend: true, kitchenStations: [], kitchenPerItem: false });
  ok(set.printKitchenOnSend === true, 'the store saves printKitchenOnSend');
  const receiptPr = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E receipt', host: '192.0.2.11', receipts: true });
  const kitchenPr = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E kitchen', host: '192.0.2.12', receipts: false, kitchen: true });
  const jobs = async () => (await call('GET', `/printers/jobs?storeId=${pp01.id}`)).filter((j) => j.printerId === receiptPr.id || j.printerId === kitchenPr.id);
  const count = async (kind) => (await jobs()).filter((j) => j.kind === kind).length;

  const pos = await login('cashier1@pos.local');
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  // keep the text of every kitchen ticket the till draws
  await pos.evaluate(() => {
    window.__kt = [];
    let last = '';
    new MutationObserver(() => {
      const now = [...document.querySelectorAll('.slip .kt')].map((el) => el.textContent).join('\n=====\n');
      if (now && now !== last) { last = now; window.__kt.push(now); }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const tickets = () => pos.evaluate(() => window.__kt.slice());
  const send = pos.locator('[data-test=send-order]');
  const addWater = async () => { await pos.locator('input[placeholder*="Scan"], .search input').first().fill('Mineral'); await pos.waitForTimeout(500); await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(400); };

  await addWater();
  ok(await send.count() === 1, 'the till shows a Send order button');
  ok(await count('KITCHEN') === 0, 'nothing printed while the order is rung up');
  await send.click(); await pos.waitForTimeout(2500);
  ok(await count('KITCHEN') === 1, 'Send order prints the kitchen ticket before payment');
  let t = await tickets();
  ok(t.length === 1 && /Mineral Water/.test(t[0]) && /Not paid yet/.test(t[0]), 'the ticket has the order, marked "Not paid yet"');
  if (OUT) await pos.screenshot({ path: OUT + 'ks-2-sent.png' });
  await send.click(); await pos.waitForTimeout(1500);
  ok(await count('KITCHEN') === 1, 'Send order again with no change prints nothing');

  await addWater(); // now 2 waters
  ok(/Send changes \(1\)/.test(await send.innerText()), `the button shows 1 change (${(await send.innerText()).trim()})`);
  await send.click(); await pos.waitForTimeout(2500);
  t = await tickets();
  ok(await count('KITCHEN') === 2 && /ADD/.test(t[1]) && /1\s*×\s*Mineral Water/.test(t[1]), 'after adding one, it prints only the new one, marked ADD');

  await pos.locator('[aria-label=Less]').first().click(); await pos.waitForTimeout(400); // back to 1 water, not sent
  ok(/Send changes \(1\)/.test(await send.innerText()), 'taking one off counts as a change');

  // complete without sending: the CANCEL prints now, the full order does not print again
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(800);
  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(3500);
  t = await tickets();
  ok(await count('KITCHEN') === 3 && /CANCEL Mineral Water/.test(t[2]) && /paid/i.test(t[2]), `completing prints the unsent change (CANCEL line) (${await count('KITCHEN')} kitchen tickets)`);
  ok(await count('RECEIPT') === 1, 'after the sale the receipt prints, and no full kitchen ticket again');
  ok(/Order ticket\s*#[0-9A-F]{4}/.test(await pos.locator('.receipt-box').innerText()), 'the receipt shows the order ticket code');
  if (OUT) await pos.screenshot({ path: OUT + 'ks-3-receipt.png' });

  await call('DELETE', `/printers/${receiptPr.id}`); await call('DELETE', `/printers/${kitchenPr.id}`);
  await call('PATCH', `/stores/${pp01.id}`, start);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
