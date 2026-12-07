// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: on-screen keyboard inside pop-ups (touch tills), active-field colour, held list height.
// Needs: seed data (café store, cashier1), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pos = await ctx.newPage();
  const errors = [];
  pos.on('pageerror', (e) => errors.push(e.message));
  const shot = (n) => (OUT ? pos.screenshot({ path: OUT + n + '.png' }) : null);

  await pos.goto(W + '/login'); await pos.fill('#email', 'cashier1@pos.local'); await pos.fill('#password', 'Password@123'); await pos.click('button[type=submit]');
  await pos.waitForURL(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1200);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.held:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(800);

  // Hold 9 bills so the list is longer than its box
  for (let i = 0; i < 9; i++) {
    await pos.locator('.tile').nth(i % 4).click(); await pos.waitForTimeout(250);
    const addBtn = pos.getByRole('button', { name: /^Add \$/ });
    if (await addBtn.count()) { await addBtn.click(); await pos.waitForTimeout(200); }
    await pos.getByRole('button', { name: 'Hold', exact: true }).click(); await pos.waitForTimeout(250);
  }
  await pos.locator('.kt').first().click(); await pos.waitForTimeout(200);   // on-screen keyboard mode on
  await pos.locator('.pos-kb [aria-label="Hide keyboard"]').click().catch(() => {});

  // Held list: fixed height, rows the same height, scrolls
  await pos.getByRole('button', { name: /^Held \(/ }).click(); await pos.waitForTimeout(500);
  const list = pos.locator('[data-test=held-list]');
  const m = await list.evaluate((el) => ({ h: el.clientHeight, sh: el.scrollHeight, rows: [...el.querySelectorAll('.hrow')].map((r) => r.getBoundingClientRect().height) }));
  ok(m.rows.length === 9, `9 held rows (${m.rows.length})`);
  ok(m.rows.every((h) => Math.round(h) === 64), 'every row is 64px high');
  ok(m.h <= 420 && m.sh > m.h, `list has a fixed height and scrolls (${m.h}px box, ${m.sh}px content)`);
  const sel = await pos.locator('[data-test=held-tabs] .p-togglebutton-checked').evaluate((el) => getComputedStyle(el).backgroundColor);
  ok(sel !== 'rgba(0, 0, 0, 0)' && sel !== 'rgb(255, 255, 255)', `selected tab is filled with colour (${sel})`);
  await shot('kb-1-held-list');

  // Void reason: tapping the box brings the keyboard inside the popup and highlights the box
  await pos.locator('[data-test=held-card]').first().getByRole('button', { name: 'Detail' }).click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=held-detail]').getByRole('button', { name: /Void/ }).click(); await pos.waitForTimeout(400);
  const reason = pos.locator('#void-held-reason');
  await reason.click(); await pos.waitForTimeout(300);
  ok(await pos.locator('.p-dialog [data-test=dlg-kb]').count() === 1, 'keyboard shows inside the Void popup');
  ok(await reason.evaluate((el) => el.inputMode === 'none' && el.classList.contains('pad-target')), 'box is highlighted and the device keyboard stays hidden');
  for (const k of ['l', 'a', 't', 'e']) await pos.locator('[data-test=dlg-kb] .k', { hasText: new RegExp('^' + k + '$', 'i') }).first().click();
  ok((await reason.inputValue()).toLowerCase() === 'late', `typing on the keyboard fills the box (${await reason.inputValue()})`);
  const bw = await reason.evaluate((el) => getComputedStyle(el).borderTopWidth);
  ok(bw === '2px', `active box has a thick outline (${bw})`);
  await shot('kb-2-void-reason');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(400);
  ok(await pos.locator('[data-test=dlg-kb]').count() === 0, 'keyboard goes away with the popup');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);

  // Cash in/out: number pad for the amount, then keyboard for the reason
  await pos.getByRole('button', { name: 'Cash in/out' }).click(); await pos.waitForTimeout(500);
  ok(await pos.locator('[data-test=cash-pad]').count() === 1, 'cash in/out shows a number pad for the amount');
  for (const k of ['1', '2']) await pos.locator('[data-test=cash-pad] .k', { hasText: new RegExp('^' + k + '$') }).click();
  await pos.locator('[data-test=cash-pad] .k.enter').click(); await pos.waitForTimeout(300);
  ok(await pos.locator('[data-test=cash-pad]').count() === 0 && await pos.locator('.p-dialog [data-test=dlg-kb]').count() === 1, 'Next moves to the reason box with the keyboard');
  const amt = await pos.locator('.p-dialog .p-inputnumber input').first().inputValue();
  ok(/12/.test(amt), `amount typed on the pad (${amt})`);
  await shot('kb-3-cash-reason');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
