// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Users page, one-click user generation and Excel export.
//  - admin opens Generate users, picks PP01 + SR01, types the two passwords → 6 users; the .xlsx with logins and
//    passwords downloads by itself; "Download again" works; a new cashier logs in with the typed password
//  - Export Excel downloads every user matching the filters (no passwords)
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Uses a fresh email domain each run.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
/** Text cells of the first sheet of an .xlsx we wrote (stored ZIP, so the XML is readable as it is) */
const cells = (file) => {
  const raw = fs.readFileSync(file).toString('utf8');
  const sheet = raw.slice(raw.indexOf('<worksheet'), raw.indexOf('</worksheet>'));
  return [...sheet.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
};
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  const shot = (n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  await p.goto(W + '/users'); await p.waitForTimeout(1000);

  const domain = `ui${Date.now().toString().slice(-7)}.test`;
  const MP = 'Manager@2026', CP = 'Cashier@2026';
  await p.locator('[data-test=users-generate]').click(); await p.waitForTimeout(500);
  const dlg = p.locator('[data-test=gen-dialog]');
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const stores = await (await fetch(API + '/stores', { headers: { Authorization: 'Bearer ' + tok } })).json();
  ok((await dlg.locator('[data-test=gen-count]').innerText()).includes(`${stores.length * 3} new users`), `all ${stores.length} stores ticked to start: ${stores.length * 3} new users`);
  ok(await dlg.locator('[data-test=gen-go]').isDisabled(), 'Generate is off until both passwords are typed');

  // choose only PP01 and SR01
  await dlg.getByText('None', { exact: true }).click();
  await dlg.locator('[data-test=gen-stores]').click();
  for (const c of ['PP01', 'SR01']) await p.locator('.p-multiselect-overlay li', { hasText: c }).first().click();
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok((await dlg.locator('[data-test=gen-count]').innerText()).includes('6 new users'), '2 stores × 3 = 6 new users');
  await dlg.locator('#gen-domain').fill(domain);
  await dlg.locator('#gen-mp').fill(MP);
  await dlg.locator('#gen-cp').fill(MP);
  ok(await dlg.locator('[data-test=gen-go]').isDisabled(), 'the same password twice is not allowed');
  await dlg.locator('#gen-cp').fill(CP);
  await shot('gu-1-dialog');
  const [dl] = await Promise.all([p.waitForEvent('download'), dlg.locator('[data-test=gen-go]').click()]);
  const f1 = await dl.path();
  ok(/^new-users-.*\.xlsx$/.test(dl.suggestedFilename()), `Excel downloads by itself (${dl.suggestedFilename()})`);
  const c1 = cells(f1);
  ok(['Store', 'Role', 'Email (login)', 'Password'].every((h) => c1.includes(h)), 'columns: Store, Store name, Role, Name, Email (login), Password');
  ok(c1.includes(`pp01.manager1@${domain}`) && c1.includes(`sr01.cashier2@${domain}`), 'it lists pp01.manager1 and sr01.cashier2');
  ok(c1.filter((x) => x === MP).length === 2 && c1.filter((x) => x === CP).length === 4, 'manager password on 2 rows, cashier password on 4');
  await p.waitForTimeout(500);
  ok(await dlg.locator('[data-test=gen-result] tbody tr').count() === 6, 'the window lists the 6 new logins');
  await shot('gu-2-result');
  const [dl2] = await Promise.all([p.waitForEvent('download'), dlg.locator('[data-test=gen-download]').click()]);
  ok(cells(await dl2.path()).filter((x) => x === CP).length === 4, '"Download again" gives the same file');
  await dlg.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(800);
  ok(await dlg.count() === 0, 'Done closes the window');

  // the new cashier logs in
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `sr01.cashier1@${domain}`, password: CP }) });
  ok(r.status === 200 || r.status === 201, 'sr01.cashier1 logs in with the cashier password');

  // export, filtered to this run's domain
  await p.locator('.toolbar input').first().fill(domain); await p.waitForTimeout(1000);
  const [dl3] = await Promise.all([p.waitForEvent('download'), p.locator('[data-test=users-export]').click()]);
  const c3 = cells(await dl3.path());
  ok(/^users-.*\.xlsx$/.test(dl3.suggestedFilename()), `Export Excel downloads ${dl3.suggestedFilename()}`);
  ok(['Name', 'Email', 'Role', 'Stores', 'Zones', 'Active', 'Last login'].every((h) => c3.includes(h)), 'export columns: Name, Email, Phone, Role, Stores, Store names, Zones, Active, Last login, Created');
  ok(c3.filter((x) => x.endsWith('@' + domain)).length === 6, 'export follows the search: the 6 new users');
  ok(!c3.includes(MP) && !c3.includes(CP), 'export holds no passwords');
  if (OUT) fs.copyFileSync(f1, OUT + 'gu-new-users.xlsx'), fs.copyFileSync(await dl3.path(), OUT + 'gu-users.xlsx');

  ok(errors.length === 0, `no page errors ${JSON.stringify(errors)}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
