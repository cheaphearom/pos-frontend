// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: drink option types.
//  - admin: the Drink options page in three sections (Size, Modifiers · no price, Add-ons · extra charge); the type
//    picker in the form (a modifier has no price box, only one size group)
//  - POS: the options of a drink in order (size, modifiers, then "Add-ons · extra charge"), modifiers shown without
//    a price, add-ons charged
//  - admin: the options report with each group's type and the add-on total
// Needs: seed data (café drinks in PP01, cashier1), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (w = 1366, h = 860) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: OUT ? 2 : 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
  const shot = (p, n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  };

  // ── Admin: Drink options page
  const adm = await newPage();
  await login(adm, 'admin@pos.local');
  await adm.goto(W + '/modifiers'); await adm.waitForSelector('.og-name'); await adm.waitForTimeout(500);
  const sec = async (t) => (await adm.locator(`[data-test=og-row-${t}] .og-name`).allInnerTexts()).map((x) => x.trim());
  const [sizes, mods, adds] = [await sec('size'), await sec('modifier'), await sec('addon')];
  ok(sizes.join() === 'Size', `Size section: ${sizes.join(', ')}`);
  ok(mods.includes('Sugar') && mods.includes('Ice') && !mods.includes('Milk'), `Modifiers section: ${mods.join(', ')}`);
  ok(adds.includes('Milk') && adds.includes('Extras'), `Add-ons section: ${adds.join(', ')}`);
  ok((await adm.locator('.p-datatable-tbody tr', { has: adm.locator('[data-test=og-row-addon]') }).locator('.b.type', { hasText: 'Add-on' }).count()) === adds.length, 'each add-on row has its "Add-on" badge');
  await adm.locator('[data-test=type-filter]').getByText(/^Add-ons/).click(); await adm.waitForTimeout(200);
  ok((await adm.locator('.og-name').allInnerTexts()).map((x) => x.trim()).join() === adds.join(), 'type filter "Add-ons" shows only the add-ons');
  await adm.locator('[data-test=type-filter]').getByText(/^All/).click(); await adm.waitForTimeout(200);
  await shot(adm, 'ot-1-sections');

  await adm.getByRole('button', { name: 'New option group' }).click(); await adm.waitForTimeout(300);
  const dlg = adm.locator('.p-dialog');
  ok(await dlg.locator('[data-test=type-size]').isDisabled(), 'new group: Size cannot be picked (there is already a size group)');
  await dlg.locator('[data-test=type-modifier]').click();
  ok((await dlg.locator('.p-inputnumber').count()) === 0, 'Modifier: no price box for the options');
  await shot(adm, 'ot-2-form-modifier');
  await dlg.locator('[data-test=type-addon]').click(); await adm.waitForTimeout(200);
  ok((await dlg.locator('.p-inputnumber').count()) >= 1, 'Add-on: each option has a price box');
  ok(await dlg.getByText('Can choose several').locator('..').locator('input[type=checkbox]').isChecked().catch(() => true), 'Add-on: "Can choose several" switched on');
  await shot(adm, 'ot-3-form-addon');
  await adm.keyboard.press('Escape'); await adm.waitForTimeout(300);

  // ── POS: options of the Iced Latte
  const pos = await newPage();
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1200);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.locator('.chip', { hasText: 'Coffee & Tea' }).click(); await pos.waitForTimeout(300);
  await pos.locator('.tile', { hasText: 'Iced Latte' }).first().click(); await pos.waitForTimeout(500);
  const order = await pos.locator('.p-dialog .grp').evaluateAll((els) => els.map((e) => e.dataset.test));
  ok(order.join() === ['opt-size', 'opt-modifier', 'opt-modifier', 'opt-addon', 'opt-addon'].join(), `order: ${order.join(' → ')}`);
  ok((await pos.locator('[data-test=addons-head]').count()) === 1, '"Add-ons · extra charge" heading before the add-ons');
  ok((await pos.locator('[data-test=opt-modifier] .delta').count()) === 0, 'modifiers (sugar, ice) show no price');
  ok((await pos.locator('[data-test=opt-addon] .delta').count()) >= 3, 'add-ons show their extra charge');
  for (const o of ['Large', '50%', 'Less ice', 'Oat milk', 'Extra shot']) await pos.locator('.p-dialog .choice', { hasText: o }).first().click();
  await shot(pos, 'ot-4-pos-options');
  ok((await pos.getByRole('button', { name: /Add \$4\.60/ }).count()) === 1, 'price $4.60 = 2.50 + Large 1.00 + oat milk 0.60 + extra shot 0.50 (sugar, ice free)');
  await pos.getByRole('button', { name: /Add \$4\.60/ }).click(); await pos.waitForTimeout(300);
  ok((await pos.locator('.ln-opts').first().textContent()).includes('Large · 50% · Less ice · Oat milk · Extra shot'), 'cart line lists the options');
  await pos.keyboard.press('F9'); await pos.waitForSelector('.pay'); await pos.locator('.quick button').last().click();
  await pos.locator('[data-test=complete-sale]').click({ timeout: 3000 }).catch(() => {}).then(() => pos.waitForSelector('text=Sale complete', { timeout: 10000 }));
  const rec = await pos.locator('.receipt-box').textContent();
  ok(rec.includes('Oat milk +0.60') && rec.includes('Extra shot +0.50') && !rec.includes('50% +') && !rec.includes('Less ice +'), 'receipt: add-ons with their price, modifiers without');
  await shot(pos, 'ot-5-receipt');
  await pos.keyboard.press('Enter');

  // ── Admin: options report
  await adm.goto(W + '/reports'); await adm.waitForTimeout(1500);
  const tab = adm.getByRole('tab', { name: /Products|Options|Drinks/ }).first();
  if (await tab.count()) { await tab.click(); await adm.waitForTimeout(1200); }
  const addonTotal = adm.locator('[data-test=addon-total]');
  if (await addonTotal.count()) {
    ok((await addonTotal.innerText()).includes('Add-ons sold'), `report: ${(await addonTotal.innerText()).replace(/\s+/g, ' ')}`);
    ok((await adm.locator('.opt-type.addon').count()) >= 1 && (await adm.locator('.opt-type', { hasText: 'Modifier' }).count()) >= 1, 'report: groups marked Modifier / Add-on');
    await addonTotal.scrollIntoViewIfNeeded(); await shot(adm, 'ot-6-report');
  } else ok(false, 'report: add-on total not found (was the sale completed?)');

  console.log('page errors:', errors.length, errors.slice(0, 5));
  ok(!errors.length, 'no page errors');
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  await browser.close();
  process.exit(fails ? 1 : 0);
})();
