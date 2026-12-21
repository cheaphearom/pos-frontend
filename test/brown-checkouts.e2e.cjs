// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Sales → BROWN checkouts. Makes two BROWN checkouts in PP01 (one ordered, one left open), then checks
// the page: counts, the list, the status filter, the detail drawer and the link to the sale.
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
(async () => {
  const admin = (await call('POST', '/auth/login', { body: { email: 'admin@pos.local', password: 'Password@123' } })).j.accessToken;
  const pp01 = (await call('GET', '/stores', { token: admin })).j.find((s) => s.code === 'PP01');
  const oldOutlet = pp01.externalId ?? null;
  const outlet = String(Date.now()) + '0002';
  await call('PATCH', `/stores/${pp01.id}`, { token: admin, body: { externalId: outlet } });
  const key = (await call('POST', '/api-keys', { token: admin, body: { name: 'E2E BROWN checkouts page', scopes: ['brown:orders'] } })).j;
  try {
    const body = (qty) => ({ store_id: outlet, service: 'pickup', customer_type: 'STAFF', foods: [{ foodcode: 'CF-001', sizecode: '2', qty: String(qty) }] });
    const a = (await call('POST', '/brown/quote', { key: key.key, body: body(2) })).j;
    const b = (await call('POST', '/brown/quote', { key: key.key, body: body(1) })).j;
    ok(/^BRN-/.test(a.orderNo) && /^BRN-/.test(b.orderNo), `two checkouts made (${a.orderNo}, ${b.orderNo})`);
    const o = await call('POST', '/brown/orders', { key: key.key, body: { orderNo: a.orderNo, total: a.amountDue } });
    ok(o.s === 200, `${a.orderNo} ordered as ${o.j.receiptNo}`);

    // API: list, state, masking, store access
    const l = await call('GET', `/brown-checkouts?storeId=${pp01.id}&search=${a.orderNo}`, { token: admin });
    ok(l.s === 200 && l.j.data[0]?.state === 'ORDERED' && l.j.data[0].sale?.receiptNo === o.j.receiptNo, 'API: the ordered checkout links to its sale');
    ok(l.j.summary && l.j.keptDays === 30, 'API: summary counts and 30 days kept');
    const open = await call('GET', `/brown-checkouts?storeId=${pp01.id}&status=OPEN&limit=200`, { token: admin });
    ok(open.j.data.some((r) => r.orderNo === b.orderNo) && !open.j.data.some((r) => r.orderNo === a.orderNo), 'API: status OPEN lists only open ones');
    const det = await call('GET', `/brown-checkouts/${b.orderNo}`, { token: admin });
    ok(det.s === 200 && det.j.quote?.lines?.length === 1 && det.j.customer?.type === 'STAFF', 'API: detail has the quote lines and member type');
    ok((await call('GET', '/brown-checkouts', { key: key.key })).s === 403, 'API: a BROWN key cannot read the checkouts list');

    // Browser
    const browser = await chromium.launch();
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: OUT ? 2 : 1 });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(W + '/login'); await page.fill('#email', 'admin@pos.local'); await page.fill('#password', 'Password@123'); await page.click('button[type=submit]');
    await page.waitForTimeout(1500);
    await page.evaluate((id) => { try { localStorage.setItem('pos.currentStoreId', id); } catch {} }, pp01.id);
    await page.goto(W + '/sales'); await page.waitForTimeout(800);
    ok((await page.locator('a[href="/brown-checkouts"]').count()) > 0, 'menu: BROWN checkouts under Selling');
    await page.goto(W + '/brown-checkouts');
    await page.waitForSelector('[data-test=ck-summary]'); await page.waitForTimeout(800);
    const sum = await page.locator('[data-test=ck-summary]').innerText();
    ok(/Checkouts/.test(sum) && /Ordered/.test(sum) && /Never ordered/.test(sum) && /Open now/.test(sum), 'four count cards');
    const table = page.locator('[data-test=ck-table]');
    ok((await table.innerText()).includes(a.orderNo) && (await table.innerText()).includes(b.orderNo), 'both checkouts are listed');
    if (OUT) await page.screenshot({ path: OUT + 'ck-list.png' });

    await page.locator('[data-test=ck-status]').click();
    await page.getByRole('option', { name: 'Ordered', exact: true }).click(); await page.waitForTimeout(900);
    const t2 = await table.innerText();
    ok(t2.includes(a.orderNo) && !t2.includes(b.orderNo), 'filter Ordered hides the open one');
    await page.locator('[data-test=ck-status] .p-select-clear-icon, [data-test=ck-status] [data-pc-section=clearicon]').first().click().catch(() => {});
    await page.waitForTimeout(800);

    await page.fill('[data-test=ck-search]', b.orderNo); await page.waitForTimeout(1200);
    await table.locator('tbody tr').first().click();
    await page.waitForSelector('[data-test=ck-detail]');
    const d = await page.locator('[data-test=ck-detail]').innerText();
    ok(/Open/.test(d) && /STAFF/.test(d) && /To pay/.test(d) && /Waiting for BROWN/.test(d), 'drawer: open checkout with member type, lines and totals');
    if (OUT) await page.screenshot({ path: OUT + 'ck-detail.png' });
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);

    await page.fill('[data-test=ck-search]', a.orderNo); await page.waitForTimeout(1200);
    await table.locator('tbody tr').first().click();
    await page.waitForSelector('[data-test=ck-open-sale]');
    await page.click('[data-test=ck-open-sale]'); await page.waitForTimeout(1500);
    ok(page.url().includes('/sales') && (await page.locator('.p-drawer').innerText()).includes(o.j.receiptNo), 'Open sale goes to the receipt in Sales');

    await page.setViewportSize({ width: 390, height: 800 }); await page.goto(W + '/brown-checkouts'); await page.waitForTimeout(1200);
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
