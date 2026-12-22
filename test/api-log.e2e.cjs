// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Integrations → API log. Makes a BROWN checkout with a test API key (with BROWN's sign-in fields and a
// card number in the body), then checks the API answers (super admin only, secrets hidden) and the page: menu, list,
// filters, the detail drawer with request and answer.
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Gives PP01 a test BROWN outlet id and puts it back.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
async function call(method, path, { token, key, body } = {}) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(key && { 'X-API-Key': key }) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j };
}
const login = async (email) => (await call('POST', '/auth/login', { body: { email, password: 'Password@123' } })).j.accessToken;
(async () => {
  const admin = await login('admin@pos.local');
  const cashier = await login('cashier1@pos.local');
  const pp01 = (await call('GET', '/stores', { token: admin })).j.find((s) => s.code === 'PP01');
  const oldOutlet = pp01.externalId ?? null;
  const outlet = String(Date.now()) + '0003';
  await call('PATCH', `/stores/${pp01.id}`, { token: admin, body: { externalId: outlet } });
  const key = (await call('POST', '/api-keys', { token: admin, body: { name: 'E2E BROWN API log', scopes: ['brown:orders'] } })).j;
  try {
    const q = await call('POST', '/brown/quote', {
      key: key.key,
      body: {
        dev_kid: '920210131814587895', username: 'tester', user_access_token: 'TOKEN-SHOULD-HIDE', data_enc: 'ENC-SHOULD-HIDE',
        store_id: outlet, service: 'pickup', card_number: '6001234567891234', foods: [{ foodcode: 'CF-001', sizecode: '2', qty: '1' }],
      },
    });
    ok(q.s === 200 || q.s === 201 || q.s === 422, `checkout sent (${q.s} ${q.j.orderNo ?? q.j.message ?? ''})`);
    const bad = await call('POST', '/brown/orders/NO-SUCH-ORDER/status', { key: key.key, body: { status: 'CANCELLED' } });
    ok(bad.s >= 400, `a failing status call (${bad.s})`);
    await new Promise((r) => setTimeout(r, 600)); // rows are saved just after the answer

    // API
    const l = await call('GET', '/api-logs?limit=50&path=quote', { token: admin });
    const row = l.j.data?.find((r) => r.caller === 'E2E BROWN API log');
    ok(l.s === 200 && row && row.direction === 'IN' && l.j.keptDays === 30, 'API: the checkout is logged as IN, kept 30 days');
    const det = await call('GET', `/api-logs/${row?.id}`, { token: admin });
    const req = JSON.stringify(det.j.requestBody ?? {});
    ok(det.s === 200 && det.j.responseBody && /CF-001/.test(req), 'API: detail has the request body and the answer');
    ok(!/SHOULD-HIDE|920210131814587895|6001234567891234/.test(req) && /\*\*\*\*1234/.test(req) && /"dev_kid":"\*\*\*"/.test(req), 'API: sign-in fields hidden, card shows last 4 digits');
    const st = await call('GET', '/api-logs?limit=5&search=NO-SUCH-ORDER&result=error', { token: admin });
    ok(st.j.data?.[0]?.orderNo === 'NO-SUCH-ORDER' && st.j.data[0].status >= 400, 'API: failing call found by its order number and the Errors filter');
    ok((await call('GET', '/api-logs', { token: cashier })).s === 403, 'API: a cashier cannot read the API log');
    ok((await call('GET', '/api-logs', { key: key.key })).s === 403, 'API: a BROWN key cannot read the API log');

    // Browser
    const browser = await chromium.launch();
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: OUT ? 2 : 1 });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(W + '/login'); await page.fill('#email', 'admin@pos.local'); await page.fill('#password', 'Password@123'); await page.click('button[type=submit]');
    await page.waitForTimeout(1500);
    ok((await page.locator('a[href="/integration-log"]').count()) > 0, 'menu: API log under Administration');
    await page.goto(W + '/integration-log');
    const table = page.locator('[data-test=log-table]');
    await page.waitForSelector('[data-test=log-table] tbody tr'); await page.waitForTimeout(600);
    ok(/brown\/quote/.test(await table.innerText()), 'the list shows the checkout call');
    if (OUT) await page.screenshot({ path: OUT + 'log-list.png' });

    await page.fill('[data-test=log-search]', 'NO-SUCH-ORDER'); await page.waitForTimeout(1200);
    const t2 = await table.innerText();
    ok(t2.includes('NO-SUCH-ORDER') && !/brown\/quote/.test(t2), 'search by order number');
    await page.fill('[data-test=log-search]', ''); await page.fill('[data-test=log-path]', 'quote'); await page.waitForTimeout(1200);
    await table.locator('tbody tr').first().click();
    await page.waitForSelector('[data-test=log-detail]'); await page.waitForTimeout(500);
    const reqText = await page.locator('[data-test=log-request]').innerText();
    const resText = await page.locator('[data-test=log-response]').innerText();
    ok(/CF-001/.test(reqText) && /\*\*\*/.test(reqText) && resText.length > 20, 'drawer: request (secrets hidden) and answer shown');
    if (OUT) await page.screenshot({ path: OUT + 'log-detail.png' });
    await page.keyboard.press('Escape');

    const cpage = await browser.newPage();
    await cpage.goto(W + '/login'); await cpage.fill('#email', 'cashier1@pos.local'); await cpage.fill('#password', 'Password@123'); await cpage.click('button[type=submit]');
    await cpage.waitForTimeout(1500); await cpage.goto(W + '/integration-log'); await cpage.waitForTimeout(1000);
    ok(!cpage.url().includes('/integration-log'), 'a cashier opening /integration-log is sent away');

    await page.setViewportSize({ width: 390, height: 800 }); await page.goto(W + '/integration-log'); await page.waitForTimeout(1200);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    ok(sw <= 392, `phone width: no sideways page scroll (${sw}px)`);
    ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    await browser.close();
  } finally {
    await call('PATCH', `/stores/${pp01.id}`, { token: admin, body: { externalId: oldOutlet } });
    if (key.id) await call('DELETE', `/api-keys/${key.id}`, { token: admin });
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
