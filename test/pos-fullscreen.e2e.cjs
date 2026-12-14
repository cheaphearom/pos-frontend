// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// The POS full screen button: enters full screen, shows the exit icon, and leaves full screen again.
const { chromium } = require('playwright');
const W = 'http://localhost:4173';
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/fs-' : '';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: OUT ? 2 : 1 });
  const pos = await ctx.newPage();
  pos.on('pageerror', (e) => errors.push(e.message));
  await pos.goto(W + '/login'); await pos.fill('#email', 'cashier1@pos.local'); await pos.fill('#password', 'Password@123'); await pos.click('button[type=submit]');
  await pos.waitForURL(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(800);

  const btn = pos.locator('[data-test=pos-fullscreen]');
  ok(await btn.count() === 1, 'full screen button is in the POS top bar');
  ok(await btn.getAttribute('aria-label') === 'Full screen', 'button starts as "Full screen"');
  ok(await btn.locator('.pi-window-maximize').count() === 1, 'it shows the maximise icon');
  if (OUT) await pos.screenshot({ path: OUT + 'bar.png', clip: { x: 760, y: 0, width: 606, height: 60 } });

  await btn.click(); await pos.waitForTimeout(400);
  ok(await pos.evaluate(() => !!document.fullscreenElement), 'clicking it puts the page in full screen');
  ok(await btn.getAttribute('aria-label') === 'Exit full screen', 'button now reads "Exit full screen"');
  ok(await btn.locator('.pi-window-minimize').count() === 1, 'it shows the minimise icon');

  await btn.click(); await pos.waitForTimeout(400);
  ok(await pos.evaluate(() => !document.fullscreenElement), 'clicking again leaves full screen');
  ok(await btn.getAttribute('aria-label') === 'Full screen', 'button is back to "Full screen"');

  await btn.click(); await pos.waitForTimeout(400);
  await pos.evaluate(() => document.exitFullscreen()); await pos.waitForTimeout(400);
  ok(await btn.getAttribute('aria-label') === 'Full screen', 'leaving full screen another way (Esc) updates the button');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
