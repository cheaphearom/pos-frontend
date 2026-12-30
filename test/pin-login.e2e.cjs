// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: cashier PIN sign-in.
//  - a manager opens the POS and taps "Set up as till": the device becomes till "Counter E2E" for PP01
//  - Lock: the login page now shows the PIN screen with the store's people; tap name, wrong PIN, right PIN → POS
//  - Lock with an open sale puts it on hold under the cashier's name
//  - the cashier changes their own PIN; the Users page shows the PIN tag; a cashier needs no email
//  - Tills page: Remove → the device goes back to email sign-in
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Removes what it adds.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  // tap Lock once no notification covers the top bar
  const tapLock = async () => { await p.locator('.p-toast-message').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined); await p.locator('[data-test=till-lock]').click(); };
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; }
  };
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  // users left by an earlier, interrupted run
  for (const u of (await call('GET', '/users?search=E2E%20Srey&limit=100')).data ?? []) if (u.isActive) await call('PATCH', `/users/${u.id}`, { isActive: false });
  const name = `E2E Srey ${Date.now() % 100000}`;
  const user = await call('POST', '/users', { fullName: name, role: 'CASHIER', pin: '2468', storeIds: [pp01.id] });
  ok(!!user.id && user.email === null, 'a cashier with only a name and PIN (no email)');

  // Users page: the PIN tag, and the form without email for a cashier
  await p.goto(W + '/users'); await p.waitForTimeout(1000);
  await p.fill('input[placeholder="Name or email"]', name); await p.waitForTimeout(1000);
  const urow = p.locator('.p-datatable-tbody tr', { hasText: name }).first();
  ok(/PIN/.test(await urow.innerText()) && /No email/.test(await urow.innerText()), 'the Users list shows "PIN" and "No email"');
  await urow.click(); await p.waitForTimeout(500);
  ok(await p.locator('[data-test=user-pin-field]').isVisible() && /Has a PIN/.test(await p.locator('[data-test=user-pin-field]').innerText()), 'the user form shows the till PIN field (Has a PIN)');
  ok(!(await p.locator('[data-test=user-email]').getAttribute('required')), 'email is not required for a cashier');
  if (OUT) await p.locator('.p-dialog').screenshot({ path: OUT + 'pin-0-user.png' });
  await p.keyboard.press('Escape');

  // the manager sets the device up as a till for PP01
  await p.evaluate((id) => localStorage.setItem('pos.currentStoreId', id), pp01.id);
  await p.goto(W + '/pos'); await p.waitForSelector('.tile'); await p.waitForTimeout(1200);
  await p.locator('[data-test=till-setup]').click(); await p.waitForTimeout(300);
  await p.fill('[data-test=till-name]', 'Counter E2E');
  if (OUT) await p.locator('[data-test=till-dlg]').screenshot({ path: OUT + 'pin-1-setup.png' });
  await p.locator('[data-test=till-save]').click(); await p.waitForTimeout(1000);
  ok(/Counter E2E/.test(await p.locator('[data-test=till-setup]').innerText()), 'the top bar shows "Counter E2E"');
  ok(await p.locator('[data-test=till-lock]').isVisible(), 'a Lock button appears');
  const setup = await p.evaluate(() => JSON.parse(localStorage.getItem('pos.tillSetup')));
  ok(setup?.store.code === 'PP01' && setup.token.length > 30, 'the device keeps its till token for PP01');

  // Lock → PIN screen
  await tapLock(); await p.waitForURL(/\/login/); await p.waitForSelector('[data-test=pin-screen]');
  await p.waitForTimeout(800);
  ok(/PP01/.test(await p.locator('[data-test=pin-screen]').innerText()) && /Counter E2E/.test(await p.locator('[data-test=pin-screen]').innerText()), 'the PIN screen shows PP01 and the till name');
  const person = p.locator('[data-test=pin-person]', { hasText: name });
  ok(await person.count() === 1, `"${name}" is on the PIN screen`);
  if (OUT) await p.screenshot({ path: OUT + 'pin-2-people.png' });
  await p.locator('.p-toast-message').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined);
  await person.click(); await p.waitForTimeout(300);
  for (const d of '1111') await p.locator(`[data-test=pin-key-${d}]`).click();
  await p.waitForTimeout(900);
  ok(/Wrong PIN \(4 tries left\)/.test(await p.locator('[data-test=pin-msg]').innerText()), 'a wrong PIN: "Wrong PIN (4 tries left)"');
  if (OUT) await p.screenshot({ path: OUT + 'pin-3-wrong.png' });
  await p.keyboard.type('2468'); // the keyboard works too
  await p.waitForURL(/\/pos/); await p.waitForSelector('.tile'); await p.waitForTimeout(1200);
  ok((await p.locator('[data-test=my-pin]').innerText()).includes(name), 'the right PIN opens the POS as that cashier');
  ok(await p.locator('[data-test=till-lock]').isVisible() && !(await p.locator('[data-test=till-setup]').count()), 'the cashier sees Lock, not the till setup');
  if (await p.getByRole('button', { name: 'Open shift' }).count()) { await p.getByRole('button', { name: 'Open shift' }).click(); await p.locator('.p-dialog input').first().fill('20'); await p.locator('.p-dialog button[type=submit]').click(); await p.waitForTimeout(800); }

  // Lock with an open sale: it goes on hold
  await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.held')) localStorage.removeItem(k); });
  await p.reload(); await p.waitForSelector('.tile'); await p.waitForTimeout(1200);
  await p.locator('input[placeholder*="Scan"]').first().fill('Mineral'); await p.waitForTimeout(500);
  await p.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await p.waitForTimeout(400);
  await tapLock(); await p.waitForURL(/\/login/); await p.waitForSelector('[data-test=pin-person]');
  await p.locator('[data-test=pin-person]', { hasText: name }).click(); await p.keyboard.type('2468');
  await p.waitForURL(/\/pos/); await p.waitForSelector('.tile'); await p.waitForTimeout(1200);
  ok(/Held \(1\)/.test(await p.locator('body').innerText()), 'the sale open at Lock is on hold');

  // the cashier changes their own PIN
  await p.locator('[data-test=my-pin]').click(); await p.waitForTimeout(300);
  await p.locator('[data-test=pin-dlg] input').first().fill('2468');
  await p.fill('[data-test=pin-new]', '1357'); await p.fill('[data-test=pin-again]', '1357');
  await p.locator('[data-test=pin-save]').click(); await p.waitForTimeout(800);
  ok(!(await p.locator('[data-test=pin-dlg]').isVisible()), 'the cashier changes their PIN');
  await tapLock(); await p.waitForSelector('[data-test=pin-person]');
  await p.locator('[data-test=pin-person]', { hasText: name }).click(); await p.keyboard.type('1357');
  await p.waitForURL(/\/pos/, { timeout: 5000 }).catch(() => undefined);
  ok(p.url().includes('/pos'), 'the new PIN works');

  // Tills page (manager): Remove → email sign-in again
  const tills = await call('GET', `/tills/setup?storeId=${pp01.id}`);
  ok(tills.some((t) => t.id === setup.tillId && t.name === 'Counter E2E' && t.lastUserName === name), 'the Tills list shows the till and who used it last');
  await tapLock(); await p.waitForSelector('[data-test=pin-screen]');
  await p.locator('.p-toast-message').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined);
  await p.locator('[data-test=pin-use-email]').click();
  await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.goto(W + '/tills'); await p.waitForTimeout(1200);
  const trow = p.locator('[data-test=tills-table] tr', { hasText: 'Counter E2E' }).first();
  ok(/this device/.test(await trow.innerText()), 'the Tills page marks "this device"');
  if (OUT) await p.screenshot({ path: OUT + 'pin-4-tills.png' });
  p.once('dialog', (d) => d.accept());
  await trow.locator('[data-test=till-remove]').click(); await p.waitForTimeout(1000);
  ok(!(await p.evaluate(() => localStorage.getItem('pos.tillSetup'))), 'removing this device forgets its till setup');
  await p.evaluate(() => { localStorage.removeItem('pos.accessToken'); localStorage.removeItem('pos.refreshToken'); });
  await p.goto(W + '/login'); await p.waitForTimeout(800);
  ok(await p.locator('#email').isVisible() && !(await p.locator('[data-test=pin-screen]').count()), 'the device shows email sign-in again');

  ok(!errors.length, `no page errors ${errors.join(' | ')}`);
  await call('PATCH', `/users/${user.id}`, { isActive: false });
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
