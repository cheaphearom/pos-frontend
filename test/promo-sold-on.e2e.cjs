// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: a promotion's "Sold on" setting (POS tills / BROWN App).
//  - a new promotion starts as POS tills only
//  - unticking both is refused with a warning
//  - BROWN App only is saved, shown in the list and stored (onTill false, onBrown true)
//  - editing it to both shows "POS tills + BROWN App"; the promotion is deleted at the end
// Needs: seed data, API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const api = async (method, path) => { const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok } }); try { return await r.json(); } catch { return null; } };
  const name = 'E2E Sold on ' + Date.now().toString(36);
  const checked = (k) => p.locator(`[data-test="promo-on-${k}"] input`).isChecked();
  const tick = (k) => p.locator(`[data-test="promo-on-${k}"]`).click();

  await p.goto(W + '/promotions'); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'New promotion' }).click();
  const dlg = p.locator('.p-dialog');
  await dlg.waitFor();
  ok(await checked('till') && !(await checked('brown')), 'a new promotion starts as POS tills only');
  await dlg.locator('input[maxlength="100"]').fill(name);
  await dlg.locator('.p-inputnumber input').first().fill('10');
  await dlg.locator('.p-toggleswitch').first().click();
  await tick('till');
  await dlg.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(700);
  ok(await dlg.isVisible() && await p.getByText('Choose where it is sold').count() > 0, 'saving with neither ticked is refused with a warning');
  await tick('brown');
  if (OUT) await p.screenshot({ path: OUT + 'promo-sold-on.png' });
  await dlg.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(1200);
  ok(!(await dlg.isVisible()), 'BROWN App only is saved');
  const row = p.locator('tr', { hasText: name });
  ok((await row.locator('[data-test="promo-sold-on-cell"]').innerText()).trim() === 'BROWN App', 'the list shows "BROWN App"');
  const list = await api('GET', '/promotions?search=' + encodeURIComponent(name));
  const saved = (list.data ?? list).find((x) => x.name === name);
  ok(saved?.onTill === false && saved?.onBrown === true, 'stored as onTill false, onBrown true');

  await row.click(); await p.waitForTimeout(600);
  if (!(await dlg.isVisible())) { await row.locator('button').first().click(); await p.waitForTimeout(600); }
  ok(!(await checked('till')) && await checked('brown'), 'editing shows the saved setting');
  await tick('till');
  await dlg.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(1200);
  ok((await row.locator('[data-test="promo-sold-on-cell"]').innerText()).trim() === 'POS tills + BROWN App', 'both ticked: "POS tills + BROWN App"');
  if (OUT) await p.screenshot({ path: OUT + 'promo-sold-on-list.png' });

  if (saved) await api('DELETE', '/promotions/' + saved.id);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
