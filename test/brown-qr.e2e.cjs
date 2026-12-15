// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the signed member QR from the BROWN app, scanned at the till.
//  - BROWN sends a member (PUT /brown/members/:id) with a STAFF type; the member gets 75 points
//  - Scanning a fresh QR in the search box puts the member on the sale: name, STAFF tag, points and wallet money
//  - An expired QR is refused with "expired"; a QR signed with another secret with "not genuine"
//  - Customers shows a BROWN tag on the member
// Needs: seed data, API on :3000 started with BROWN_QR_SECRET (same as here), vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const { createHmac } = require('crypto');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
const SECRET = process.env.BROWN_QR_SECRET ?? 'e2e-brown-qr-secret-not-for-production';
const qr = (id, exp, secret = SECRET) => { const k = createHmac('sha256', secret).update(`member:${id}`).digest(); const b = `BRN1.${id}.${exp}`; return `${b}.${createHmac('sha256', k).update(b).digest('base64url')}`; };
const now = () => Math.floor(Date.now() / 1000);
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (vp = { width: 1366, height: 768 }) => {
    const p = await (await browser.newContext({ viewport: vp })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  };
  const run = Date.now().toString(36).toUpperCase();
  const adm = await page({ width: 1280, height: 860 });
  await login(adm, 'admin@pos.local');
  const tok = await adm.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, p, body, key) => { const r = await fetch(API + p, { method, headers: { ...(key ? { 'X-API-Key': key } : { Authorization: 'Bearer ' + tok }), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); try { return await r.json(); } catch { return null; } };

  const k = await call('POST', '/api-keys', { name: 'E2E BROWN QR', scopes: ['brown:orders'] });
  const memberId = `E2E-${run}`;
  const name = 'E2E BROWN ' + run;
  const up = await call('PUT', `/brown/members/${memberId}`, { name, phone: '097' + String(Date.now()).slice(-7), type: 'STAFF' }, k.key);
  ok(up?.action === 'created', 'BROWN sends a new member with type STAFF');
  await call('POST', `/customers/${up.member.id}/points/adjust`, { points: 75, reason: 'E2E' });

  const pos = await page();
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  const scan = async (code) => { await pos.locator('.search-input').fill(code); await pos.keyboard.press('Enter'); await pos.waitForTimeout(1200); };
  const toasts = async () => (await pos.locator('.p-toast-message').allInnerTexts()).join(' | ');

  await scan(qr(memberId, now() - 120));
  ok(/expired/i.test(await toasts()), 'an expired QR is refused: "expired"');
  await scan(qr(memberId, now() + 60, 'another-secret'));
  ok(/not genuine/i.test(await toasts()), 'a QR signed with another secret is refused: "not genuine"');
  ok(!(await pos.locator('[data-test="pos-member-type"]').count()), 'no member on the sale yet');

  await scan(qr(memberId, now() + 60));
  const t = await toasts();
  ok(/BROWN member/.test(t) && t.includes(name), 'a fresh QR: "BROWN member" with the name');
  ok(/75 points/.test(t) && /wallet/.test(t) && /STAFF/.test(t), 'the message shows points, wallet money and STAFF');
  ok((await pos.locator('[data-test="pos-member-type"]').innerText()).trim() === 'STAFF', 'the member on the sale shows a STAFF tag');
  ok(/75 points/.test(await pos.locator('.cust').first().innerText().catch(() => '')) || /75 points/.test(await pos.content()), 'the member shows 75 points');
  ok(await pos.locator('[data-test="pos-member-wallet"]').count() === 1, 'the member shows wallet money');
  if (OUT) await pos.screenshot({ path: OUT + 'brown-qr-pos.png' });

  await adm.goto(W + '/customers'); await adm.waitForTimeout(900);
  await adm.locator('input[placeholder*="Search"]').first().fill(name); await adm.waitForTimeout(1200);
  ok(await adm.locator('.p-datatable-tbody tr', { hasText: name }).locator('[data-test="cust-brown"]').count() === 1, 'Customers shows a BROWN tag on the member');

  await call('PATCH', `/customers/${up.member.id}`, { typeId: null, isActive: false });
  if (k?.id) await call('DELETE', `/api-keys/${k.id}`);
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
