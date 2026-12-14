// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the Printers page (network printers by IP, per store).
//  - admin adds a receipt printer to PP01, sees a bad IP refused, edits it into a kitchen printer, switches it off
//  - manager.sr sees only SR01 and adds a printer there
//  - everything added is removed at the end
// Needs: seed data, API on :3000, vite preview on :4173, Playwright.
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
  const shot = (pg, n) => (OUT ? pg.screenshot({ path: OUT + n + '.png' }) : null);
  const p = await page();
  await login(p, 'admin@pos.local');
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const get = async (path) => (await fetch(API + path, { headers: { Authorization: 'Bearer ' + tok } })).json();
  const del = (id) => fetch(API + '/printers/' + id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } });
  for (const pr of await get('/printers')) if (/^E2E /.test(pr.name)) await del(pr.id);

  // the menu item and the page
  await p.locator('.nav-item', { hasText: 'Printers' }).first().click();
  await p.waitForURL(/\/printers/); await p.waitForTimeout(600);
  ok(await p.locator('h1', { hasText: 'Printers' }).isVisible(), 'Printers page opens from the menu');
  await p.locator('[data-test=printer-store-filter]').click();
  await p.getByRole('option', { name: 'All my stores' }).click(); await p.waitForTimeout(500);
  ok(await p.locator('[data-test=printer-group]').count() >= 3, 'All my stores shows a card per store');

  // add to PP01 from its card
  const pp = p.locator('[data-test=printer-group]', { hasText: 'PP01' });
  await pp.locator('[data-test=printer-add-here]').click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('[data-test=printer-name-input]').fill('E2E Front');
  await dlg.locator('[data-test=printer-host]').fill('192.168.1.300');
  ok(await dlg.locator('.err').isVisible(), 'a bad IP shows a message under the field');
  await dlg.locator('[data-test=printer-save]').click(); await p.waitForTimeout(400);
  ok(await dlg.isVisible(), 'saving with a bad IP is refused');
  await dlg.locator('[data-test=printer-host]').fill('192.168.1.50');
  await dlg.locator('[data-test=printer-drawer]').click();
  await shot(p, 'printers-dialog');
  await dlg.locator('[data-test=printer-save]').click(); await p.waitForTimeout(800);
  ok(!(await dlg.isVisible()), 'printer saved');
  const row = pp.locator('[data-test=printer-row]', { hasText: 'E2E Front' });
  ok(await row.isVisible() && (await row.locator('[data-test=printer-addr]').innerText()) === '192.168.1.50:9100', 'PP01 card lists E2E Front at 192.168.1.50:9100');
  ok((await row.innerText()).includes('Receipts') && (await row.innerText()).includes('Cash drawer') && (await row.innerText()).includes('80 mm'), 'row shows Receipts, 80 mm and Cash drawer');

  // same IP again in PP01 is refused by the server
  await pp.locator('[data-test=printer-add-here]').click();
  await dlg.locator('[data-test=printer-name-input]').fill('E2E Twin');
  await dlg.locator('[data-test=printer-host]').fill('192.168.1.50');
  await dlg.locator('[data-test=printer-save]').click(); await p.waitForTimeout(800);
  ok(await p.getByText('already has a printer at that IP').first().isVisible(), 'same IP in the same store is refused with a clear message');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  // edit into a kitchen printer at 58 mm
  await row.locator('[data-test=printer-edit]').click();
  await dlg.locator('[data-test=printer-receipts]').click();
  await dlg.locator('[data-test=printer-kitchen]').click();
  ok(await dlg.locator('[data-test=printer-drawer] input').isDisabled(), 'cash drawer is off for a kitchen-only printer');
  await dlg.getByText('58 mm').click();
  await dlg.locator('[data-test=printer-save]').click(); await p.waitForTimeout(800);
  const txt = await row.innerText();
  ok(txt.includes('Kitchen: all tickets') && txt.includes('58 mm') && !txt.includes('Cash drawer'), 'now a 58 mm kitchen printer for all tickets');
  ok(await pp.getByText('No receipt printer').isVisible(), 'PP01 warns it has no receipt printer');

  // switch off
  await row.locator('[data-test=printer-active]').click(); await p.waitForTimeout(800);
  ok(await row.evaluate((e) => e.classList.contains('off')), 'switched off: the row is dimmed');
  await shot(p, 'printers-page');

  // manager.sr: only SR01
  const m = await page();
  await login(m, 'manager.sr@pos.local');
  await m.goto(W + '/printers'); await m.waitForTimeout(800);
  const cards = await m.locator('[data-test=printer-group]').allInnerTexts();
  ok(cards.length === 1 && cards[0].includes('SR01'), 'manager.sr sees only SR01');
  await m.locator('[data-test=printer-new]').click();
  const md = m.getByRole('dialog');
  await md.locator('[data-test=printer-name-input]').fill('E2E Bar');
  await md.locator('[data-test=printer-host]').fill('bar-printer.local');
  await md.locator('[data-test=printer-save]').click(); await m.waitForTimeout(800);
  ok(await m.locator('[data-test=printer-row]', { hasText: 'E2E Bar' }).isVisible(), 'manager.sr adds a printer by host name to SR01');

  // the menu search finds it by keyword
  await p.locator('[data-test=nav-search]').fill('kitchen ip'); await p.waitForTimeout(300);
  ok(await p.locator('.nav-item', { hasText: 'Printers' }).isVisible(), 'menu search "kitchen ip" finds Printers');

  // clean up
  for (const pr of await get('/printers')) if (/^E2E /.test(pr.name)) await del(pr.id);
  ok(!(await get('/printers')).some((pr) => /^E2E /.test(pr.name)), 'test printers removed');
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
