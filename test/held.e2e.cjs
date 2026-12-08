// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: takeaway number, held bills (tabs, simple rows, detail, transfer, merge, void with PIN), split bill.
// Needs: seed data (café store, cashier1, manager PIN 2580), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: OUT ? 2 : 1 });
  ctx.on('page', (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text())); });
  const shot = (p, n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  const pos = await ctx.newPage();
  await pos.goto(W + '/login'); await pos.fill('#email', 'cashier1@pos.local'); await pos.fill('#password', 'Password@123'); await pos.click('button[type=submit]');
  await pos.waitForURL(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1200);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.held:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(800);
  const tok = await pos.evaluate(() => localStorage.getItem('pos.accessToken'));
  const get = async (p) => (await fetch(API + p, { headers: { Authorization: 'Bearer ' + tok } })).json();

  const tiles = pos.locator('.tile');
  async function add(n) {
    await tiles.nth(n).click(); await pos.waitForTimeout(300);
    const addBtn = pos.getByRole('button', { name: /^Add \$/ });
    if (await addBtn.count()) { await addBtn.click(); await pos.waitForTimeout(250); }
  }
  async function number(btn, no) {
    await pos.locator(btn).click(); await pos.waitForTimeout(250);
    if (no) await pos.locator('#table-no').fill(no);
    await pos.locator('.table-ok').click(); await pos.waitForTimeout(200);
  }
  const hold = async () => { await pos.getByRole('button', { name: 'Hold', exact: true }).click(); await pos.waitForTimeout(300); };
  const openHeld = async () => { await pos.getByRole('button', { name: /^Held \(/ }).click(); await pos.waitForTimeout(400); };
  const close = async () => { await pos.keyboard.press('Escape'); await pos.waitForTimeout(300); };
  const rows = () => pos.locator('[data-test=held-card]');

  // #1 Takeaway number
  await add(0); await add(1);
  await pos.locator('[data-test=ot-takeaway]').click(); await pos.waitForTimeout(250);
  ok(await pos.locator('.p-dialog-title', { hasText: 'Takeaway · number' }).count() === 1, 'Takeaway asks for a number');
  ok(await pos.getByRole('button', { name: 'No number' }).count() === 1, 'number is optional ("No number")');
  await pos.locator('#table-no').fill('12'); await shot(pos, 'h1-takeaway-number');
  await pos.locator('.table-ok').click(); await pos.waitForTimeout(200);
  ok((await pos.locator('[data-test=ot-takeaway]').textContent()).includes('#12'), 'Takeaway button shows #12');
  await hold();
  await add(2); await number('text=Dine-in', '5'); await hold();
  await add(3); await add(4); await number('text=Dine-in', '7'); await hold();

  // #3 + #4 Held list: tabs and short rows
  await openHeld();
  ok(await rows().count() === 3, 'held list shows 3 bills');
  ok((await pos.locator('[data-test=held-tabs]').textContent()).replace(/\s+/g, ' ').includes('Dine-in (2)'), 'tab counts: Dine-in (2)');
  ok(await pos.locator('.hrow .lcard, [data-test=held-card] table').count() === 0, 'rows are short (no item table in the list)');
  await shot(pos, 'h2-held-all');
  await pos.locator('[data-test=held-tabs]').getByText('Takeaway (1)').click(); await pos.waitForTimeout(200);
  ok(await rows().count() === 1 && (await rows().first().textContent()).includes('Takeaway · #12'), 'Takeaway tab: 1 bill, #12');
  await pos.locator('[data-test=held-tabs]').getByText('Dine-in (2)').click(); await pos.waitForTimeout(200);
  ok(await rows().count() === 2, 'Dine-in tab: 2 bills');
  await shot(pos, 'h3-held-dinein');

  // Detail, then Transfer (move) table 5 → table 9
  await rows().filter({ hasText: 'Table 5' }).getByRole('button', { name: 'Detail' }).click(); await pos.waitForTimeout(300);
  ok(await pos.locator('[data-test=held-detail] table tr').count() >= 1, 'Detail shows the items');
  await shot(pos, 'h4-held-detail');
  await pos.locator('[data-test=held-detail]').getByRole('button', { name: 'Transfer' }).click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=transfer-no]').fill('9'); await shot(pos, 'h5-transfer');
  await pos.locator('[data-test=transfer-move]').click(); await pos.waitForTimeout(300);
  ok((await pos.locator('[data-test=held-detail]').textContent()).includes('Table 9'), 'bill moved to table 9');
  // Merge table 9 into table 7
  await pos.locator('[data-test=held-detail]').getByRole('button', { name: 'Transfer' }).click(); await pos.waitForTimeout(300);
  pos.once('dialog', (d) => d.accept());
  await pos.locator('[data-test=merge-target]', { hasText: 'Table 7' }).click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=held-tabs]').getByText(/^All/).click(); await pos.waitForTimeout(200);
  ok(await rows().count() === 2, 'merged: 2 held bills left');
  const t7 = rows().filter({ hasText: 'Table 7' });
  ok((await t7.textContent()).includes('3 item(s)'), 'table 7 now has 3 items');

  // #2c Void held bill (#12) with manager PIN
  await rows().filter({ hasText: '#12' }).getByRole('button', { name: 'Detail' }).click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=held-detail]').getByRole('button', { name: 'Void' }).click(); await pos.waitForTimeout(300);
  await pos.locator('#void-held-reason').fill('customer left'); await pos.getByRole('button', { name: 'Manager PIN' }).click(); await pos.waitForTimeout(300);
  for (const k of '2580') await pos.locator('.pad button', { hasText: k }).first().click();
  await shot(pos, 'h6-void-pin');
  await pos.getByRole('button', { name: 'Approve' }).click(); await pos.waitForTimeout(800);
  ok(await rows().count() === 1, 'voided bill removed from Held');
  // the audit log is for managers
  const mgr = await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'manager.pp@pos.local', password: 'Password@123' }) })).json();
  const log = await (await fetch(API + '/audit?action=HELD_BILL_VOIDED&limit=5', { headers: { Authorization: 'Bearer ' + mgr.accessToken } })).json();
  const entry = (log.data ?? log.items ?? log)[0];
  ok(entry && /voided a held bill \(takeaway #12/.test(entry.summary) && /customer left/.test(entry.summary), 'void recorded in the audit log with reason');

  // #2a Split by items: recall table 7 (3 items), move 1 to a new bill, pay the rest
  await rows().first().getByRole('button', { name: 'Recall' }).click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=split-btn]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=split-more]').first().click(); await shot(pos, 'h7-split-items');
  await pos.locator('[data-test=split-items]').click(); await pos.waitForTimeout(400);
  ok(await pos.getByRole('button', { name: 'Held (1)' }).count() === 1, 'split: new bill put on hold');
  await pos.keyboard.press('F9'); await pos.waitForSelector('.pay'); await pos.locator('.quick button').last().click();
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {}); await pos.waitForSelector('text=Sale complete', { timeout: 10000 });
  const s1 = (await get('/sales?limit=1')).data?.[0] ?? (await get('/sales?limit=1'))[0];
  const full1 = await get('/sales/' + s1.id);
  ok(full1.orderType === 'DINE_IN' && full1.tableNo === '7', 'paid part of table 7 saved as dine-in table 7');
  await pos.keyboard.press('Enter'); await pos.waitForTimeout(400);

  // #1 on the server and receipt: takeaway #21 paid
  await add(0); await number('[data-test=ot-takeaway]', '21');
  await pos.keyboard.press('F9'); await pos.waitForSelector('.pay'); await pos.locator('.quick button').last().click();
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {}); await pos.waitForSelector('text=Sale complete', { timeout: 10000 });
  ok((await pos.locator('.receipt-box').textContent()).includes('Takeaway · #21'), 'receipt shows "Takeaway · #21"');
  const s2 = (await get('/sales?limit=1')).data?.[0];
  const full2 = await get('/sales/' + s2.id);
  ok(full2.orderType === 'TAKEAWAY' && full2.tableNo === '21', 'server saved takeaway number 21');
  await pos.keyboard.press('Enter'); await pos.waitForTimeout(400);

  // #2a Split equally in 3 parts, paid by card 3 times
  await add(0); await add(1); await add(2);
  await pos.locator('[data-test=split-btn]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=split-mode]').getByText('Equally').click(); await pos.waitForTimeout(200);
  await pos.getByRole('button', { name: 'More people' }).click();
  ok((await pos.locator('[data-test=split-people]').textContent()).trim() === '3', '3 people chosen');
  await shot(pos, 'h8-split-equal');
  await pos.locator('[data-test=split-equal]').click(); await pos.waitForSelector('.pay');
  ok((await pos.locator('[data-test=pay-parts]').textContent()).includes('3 people'), 'payment shows "Split equally · 3 people"');
  await pos.locator('.method', { hasText: /^\s*Card\s*$/ }).click(); await pos.waitForTimeout(200);
  const due = Number((await pos.locator('.due .big').textContent()).replace(/[^0-9.]/g, ''));
  const part = Math.floor(due * 100 / 3) / 100;
  const first = Number(await pos.locator('.amount-input').inputValue().then((v) => v.replace(/[^0-9.]/g, '')));
  ok(Math.abs(first - part) < 0.001, `first part prefilled ${first} = ${part}`);
  for (let i = 0; i < 3; i++) { await pos.locator('.amount-input').press('Enter'); await pos.waitForTimeout(300); if (i === 0) await shot(pos, 'h9-pay-parts'); }
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {}); await pos.waitForSelector('text=Sale complete', { timeout: 10000 });
  const s3 = (await get('/sales?limit=1')).data?.[0];
  const full3 = await get('/sales/' + s3.id);
  const sum = full3.payments.reduce((a, p) => a + Number(p.amount), 0);
  ok(full3.payments.length === 3 && Math.abs(sum - Number(full3.amountDue)) < 0.001, `3 card payments add up to ${full3.amountDue}`);
  ok(/Split equally · 3 people/.test(full3.note ?? ''), 'sale note says split equally');

  // Held tabs for delivery partner and app pickup bills
  await pos.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('pos.held:'));
    const h = JSON.parse(localStorage.getItem(key) ?? '[]');
    const base = { startedAt: new Date().toISOString(), heldAt: new Date().toISOString(), lines: [], customer: null, tableNo: '', discount: 0, discountPercent: 0, redeemPoints: 0, note: '' };
    h.push({ ...base, clientRef: 'held-partner-test', orderType: 'TAKEAWAY', partner: { id: 'x', code: 'GRAB', name: 'Grab' }, partnerOrderNo: 'G-881' });
    h.push({ ...base, clientRef: 'held-app-test', orderType: 'PICKUP', onlineOrderId: 'x' });
    localStorage.setItem(key, JSON.stringify(h));
  });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(800);
  await openHeld();
  const tabs = (await pos.locator('[data-test=held-tabs]').textContent()).replace(/\s+/g, ' ');
  ok(tabs.includes('Delivery partner (1)') && tabs.includes('App pickup (1)') && tabs.includes('Takeaway (0)'), 'tabs: Delivery partner (1), App pickup (1), Takeaway (0): ' + tabs);
  await pos.locator('[data-test=held-tabs]').getByText('Delivery partner (1)').click(); await pos.waitForTimeout(200);
  ok(await rows().count() === 1 && (await rows().first().textContent()).includes('GRAB #G-881'), 'Delivery partner tab: GRAB #G-881');
  await shot(pos, 'h10-held-partner');
  await pos.locator('[data-test=held-tabs]').getByText('App pickup (1)').click(); await pos.waitForTimeout(200);
  ok(await rows().count() === 1 && (await rows().first().textContent()).includes('Pickup'), 'App pickup tab: 1 pickup bill');
  await close();
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.held:')) localStorage.removeItem(k); });

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
