// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: "Scan with BROWN App" member QR on the customer display.
//  - The cashier taps BROWN App: the customer display shows the QR and a countdown; the till shows "Waiting"
//  - BROWN's server claims the code with the member (STAFF): the till puts the member on the sale with points and wallet
//  - Without a customer display, the till shows the QR itself; Cancel stops it and BROWN gets 410
// Needs: seed data, API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = async () => { const p = await ctx.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
  const run = Date.now().toString(36).toUpperCase();
  const pos = await page();
  await pos.goto(W + '/login'); await pos.fill('#email', 'cashier1@pos.local'); await pos.fill('#password', 'Password@123'); await pos.click('button[type=submit]');
  await pos.waitForURL((u) => !u.pathname.startsWith('/login'));
  const login = await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@pos.local', password: 'Password@123' }) })).json();
  const call = async (method, p, body, key) => { const r = await fetch(API + p, { method, headers: { ...(key ? { 'X-API-Key': key } : { Authorization: 'Bearer ' + login.accessToken }), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
  const k = (await call('POST', '/api-keys', { name: 'E2E BROWN link', scopes: ['brown:orders'] })).j;
  const memberId = `E2E-${run}`, name = 'E2E BROWN ' + run;
  const up = (await call('PUT', `/brown/members/${memberId}`, { name, phone: '097' + String(Date.now()).slice(-7) }, k.key)).j;
  await call('POST', `/customers/${up.member.id}/points/adjust`, { points: 75, reason: 'E2E' });

  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  const sid = await pos.evaluate(() => localStorage.getItem('pos.currentStoreId'));
  const disp = await page(); await disp.goto(W + '/display?store=' + sid); await disp.waitForTimeout(1500);
  ok(await pos.getByRole('button', { name: 'Display on' }).count() === 1, 'the customer display is connected');

  const links = [];
  pos.on('response', async (r) => { if (r.url().endsWith('/member-links') && r.request().method() === 'POST') links.push(await r.json()); });

  // 1. with the customer display (an empty sale first, then with an item)
  await pos.locator('[data-test="pos-brown-link"]').click(); await pos.waitForTimeout(1200);
  ok(await disp.locator('[data-test="cd-brown-qr"] img').count() === 1, 'empty sale: the welcome screen shows the QR');
  await pos.locator('[data-test="pos-brown-cancel"]').click(); await pos.waitForTimeout(600);
  await pos.locator('.search-input').fill('SKU-0015'); await pos.keyboard.press('Enter'); await pos.waitForTimeout(800);
  await pos.locator('[data-test="pos-brown-link"]').click(); await pos.waitForTimeout(1200);
  ok(await pos.locator('[data-test="pos-brown-waiting"]').count() === 1, 'the till shows "Waiting for BROWN App scan"');
  ok(await pos.locator('[data-test="pos-brown-qr"]').count() === 0, 'with a display, the QR is not on the till');
  ok(await disp.locator('[data-test="cd-brown-qr"] img').count() === 1 && /Scan with BROWN App/.test(await disp.locator('[data-test="cd-brown-qr"]').innerText()), 'the customer display shows "Scan with BROWN App" and the QR');
  if (OUT) await disp.screenshot({ path: OUT + 'brown-link-display.png' });
  await pos.locator('[data-test="pos-brown-cancel"]').click(); await pos.waitForTimeout(600);
  ok(await disp.locator('[data-test="cd-brown-qr"]').count() === 0, 'Cancel takes the QR off the display');
  await pos.locator('[data-test="pos-brown-link"]').click(); await pos.waitForTimeout(1200);
  const link = links.at(-1);
  ok(!!link?.qr, 'the till made a new member QR');
  const claim = await call('POST', '/brown/member-links/claim', { code: link.qr, member: { memberId, name, type: 'STAFF' } }, k.key);
  ok(claim.s === 200 && claim.j.status === 'LINKED', 'BROWN claims the code with the member');
  await pos.waitForTimeout(3000);
  ok(await pos.locator('[data-test="pos-brown-waiting"]').count() === 0, 'the till stops waiting');
  ok((await pos.locator('.cust').first().innerText()).includes(name), 'the member is on the sale');
  ok((await pos.locator('[data-test="pos-member-type"]').innerText()).trim() === 'STAFF', 'with the STAFF tag BROWN sent');
  ok(/75 points/.test(await pos.locator('.cust').first().innerText()) && await pos.locator('[data-test="pos-member-wallet"]').count() === 1, 'with 75 points and wallet money');
  ok(/BROWN member/.test((await pos.locator('.p-toast-message').allInnerTexts()).join(' ')), 'the till says "BROWN member"');
  ok(await disp.locator('[data-test="cd-brown-qr"]').count() === 0 && (await disp.locator('.member').innerText({ timeout: 3000 }).catch(() => '')).includes(name), 'the display drops the QR and shows the member');
  if (OUT) await pos.screenshot({ path: OUT + 'brown-link-pos.png' });

  // 2. without a customer display: the QR is on the till
  await pos.locator('[aria-label="Remove customer"]').click();
  await pos.getByRole('button', { name: 'Display on' }).click(); await pos.waitForTimeout(800);
  await pos.locator('[data-test="pos-brown-link"]').click(); await pos.waitForTimeout(1200);
  ok(await pos.locator('[data-test="pos-brown-qr"]').count() === 1, 'no display: the till shows the QR itself');
  const l2 = links.at(-1);
  await pos.locator('[data-test="pos-brown-cancel"]').click(); await pos.waitForTimeout(800);
  ok((await call('POST', '/brown/member-links/claim', { code: l2.qr, member: { memberId, name } }, k.key)).s === 410, 'after Cancel, BROWN gets 410');

  await call('PATCH', `/customers/${up.member.id}`, { typeId: null, isActive: false });
  if (k?.id) await call('DELETE', `/api-keys/${k.id}`);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
