// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: zones (e.g. Zone 21 with its stores).
//  - admin creates a zone with PP01 and PP02, adds SR01 from the card, gives the zone to manager.sr in Users
//  - manager.sr's store picker lists the stores under the zone heading; switching store works
//  - the zone is deleted at the end and manager.sr is back to SR01 only
// Needs: seed data (manager.sr in SR01 only), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async () => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    return p;
  };
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  };
  const p = await page();
  const shot = (pg, n) => (OUT ? pg.screenshot({ path: OUT + n + '.png' }) : null);
  await login(p, 'admin@pos.local');
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const get = async (path) => (await fetch(API + path, { headers: { Authorization: 'Bearer ' + tok } })).json();

  // 1. a new zone with PP01 and PP02
  const code = 'Z' + String(Date.now()).slice(-4), name = 'Zone ' + code.slice(1);
  await p.goto(W + '/zones'); await p.waitForTimeout(800);
  ok(await p.locator('.nav-item', { hasText: 'Zones' }).count() === 1, 'Zones is in the menu');
  await p.locator('[data-test=zone-new]').click();
  await p.fill('#z-code', code.toLowerCase()); await p.fill('#z-name', name); await p.fill('#z-note', 'Test stores');
  await p.locator('[data-test=zone-stores]').click();
  for (const c of ['PP01', 'PP02']) await p.locator('.p-multiselect-option', { hasText: c }).click();
  await p.keyboard.press('Escape');
  await p.locator('[data-test=zone-save]').click(); await p.waitForTimeout(900);
  const card = p.locator('[data-test=zone-card]', { hasText: name });
  ok(await card.count() === 1, `zone "${name}" created`);
  ok(await card.locator('[data-test=zone-code]').innerText() === code, `code saved in capitals: ${code}`);
  ok(await card.locator('[data-test=zone-store]').count() === 2, 'the zone has PP01 and PP02');

  // 2. add SR01 straight from the card
  await card.locator('[data-test=zone-add]').click();
  await p.locator('.p-select-option', { hasText: 'SR01' }).click(); await p.waitForTimeout(900);
  ok(await card.locator('[data-test=zone-store]').count() === 3, 'SR01 added from the card: 3 stores');
  ok(await p.locator('[data-test=unzoned]').locator('.chip', { hasText: 'SR01' }).count() === 0, 'SR01 is no longer under "No zone"');

  // 3. give the zone to manager.sr in Users
  await p.goto(W + '/users'); await p.waitForTimeout(900);
  await p.locator('.p-datatable-tbody tr', { hasText: 'manager.sr@pos.local' }).click(); await p.waitForTimeout(500);
  const zf = p.locator('[data-test=user-zones]');
  ok(await zf.count() === 1, 'the user form has a Zones field for a store manager');
  await zf.locator('.p-multiselect').click();
  await p.locator('.p-multiselect-option', { hasText: name }).click();
  await p.keyboard.press('Escape');
  await shot(p, 'zones-user-form');
  await p.locator('.p-dialog button[type=submit]').click(); await p.waitForTimeout(900);
  const srRow = p.locator('.p-datatable-tbody tr', { hasText: 'manager.sr@pos.local' });
  ok((await srRow.locator('[data-test=user-stores]').innerText()).includes(name), `users list shows "${name}" for manager.sr`);
  await p.goto(W + '/zones'); await p.waitForTimeout(800);
  ok(await card.locator('.mtag').count() === 1, `the zone card lists one manager: ${await card.locator('.mtag').allInnerTexts()}`);
  await shot(p, 'zones-page');

  // 4. manager.sr's store picker: stores under the zone heading
  const m = await page();
  await login(m, 'manager.sr@pos.local');
  ok(!/p-disabled/.test(await m.locator('[data-test=store-select]').getAttribute('class')), 'manager.sr has more than one store: picker enabled');
  await m.locator('[data-test=store-select]').click(); await m.waitForTimeout(400);
  const heads = await m.locator('[data-test=store-zone]').allInnerTexts();
  ok(heads.length === 1 && heads[0].toLowerCase().includes(name.toLowerCase()), `picker groups the stores under "${name}" (${heads.join(' | ')})`);
  const opts = await m.locator('.p-select-option').allInnerTexts();
  ok(['PP01', 'PP02', 'SR01'].every((c) => opts.some((o) => o.includes(c))), `manager.sr can pick PP01, PP02 and SR01 (${opts.length} stores)`);
  await shot(m, 'zones-picker');
  await m.locator('.p-select-option', { hasText: 'PP02' }).click(); await m.waitForTimeout(600);
  ok((await m.locator('[data-test=store-select]').innerText()).includes((await get('/stores')).find((s) => s.code === 'PP02').name), 'manager.sr switched to PP02');

  // 5. delete the zone: manager.sr back to SR01 only
  await p.goto(W + '/zones'); await p.waitForTimeout(800);
  await card.locator('[data-test=zone-del]').click(); await p.waitForTimeout(900);
  ok(await card.count() === 0, 'zone deleted');
  const sr = (await get('/users?limit=100')).data.find((u) => u.email === 'manager.sr@pos.local');
  ok(sr.zones.length === 0 && sr.stores.map((s) => s.code).join() === 'SR01', 'manager.sr has no zone and keeps SR01');
  await m.reload(); await m.waitForTimeout(1000);
  ok(/p-disabled/.test(await m.locator('[data-test=store-select]').getAttribute('class')), 'manager.sr has one store again (picker disabled)');

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
