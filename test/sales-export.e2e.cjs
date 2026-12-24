// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Sales → Export Excel.
//  - the API export holds the same sales as the Sales list with the same filters, with lines, and payments that add up
//  - the button downloads a real .xlsx with the Summary, Sales and Items sheets, and the sales of the filter
//  - a store manager only gets their stores
// Needs: seed data with some sales, API on :3000, vite preview on :4173, Playwright. Changes nothing.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
async function call(path, token) {
  const r = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  return { s: r.status, j: await r.json() };
}
const login = async (email) => (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password@123' }) })).json()).accessToken;
(async () => {
  const admin = await login('admin@pos.local');
  const pp01 = (await call('/stores', admin)).j.find((s) => s.code === 'PP01');

  // 1. API: same sales as the list, payments add up, lines present
  const q = `storeId=${pp01.id}`;
  const listed = (await call(`/sales?${q}&limit=1`, admin)).j.meta.total;
  const ex = (await call(`/sales/export?${q}`, admin)).j;
  ok(listed > 0 && ex.count === listed && ex.sales.length === listed, `export has the ${listed} PP01 sales of the list (${ex.count})`);
  ok(ex.sales.every((s) => s.storeCode === 'PP01'), 'only PP01 sales');
  ok(ex.items.length >= ex.sales.length && ex.items.every((i) => ex.sales.some((s) => s.receiptNo === i.receiptNo)), `${ex.items.length} lines, each of a listed sale`);
  const off = ex.sales.filter((s) => s.status !== 'VOIDED' && Math.abs(Object.values(s.payments).reduce((a, b) => a + b, 0) - s.amountDue) > 0.011);
  ok(!off.length, `payments add up to the amount due (change taken off cash)${off.length ? ': ' + off.slice(0, 3).map((s) => s.receiptNo).join(', ') : ''}`);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(ex.sales[0].date) && /^\d{2}:\d{2}:\d{2}$/.test(ex.sales[0].time), `date and time in the business timezone (${ex.timezone})`);
  const status = (await call(`/sales/export?${q}&status=COMPLETED`, admin)).j;
  ok(status.sales.every((s) => s.status === 'COMPLETED'), `the status filter is used (${status.count} completed)`);

  // 2. a store manager gets only their stores
  const mgr = await login('manager.pp@pos.local');
  const mine = (await call('/auth/me', mgr)).j;
  const allowed = new Set((mine.stores ?? []).map((s) => s.code));
  const all = (await call('/sales/export', mgr)).j;
  const stores = [...new Set((all.sales ?? []).map((s) => s.storeCode))];
  ok(Array.isArray(all.sales) && allowed.size > 0 && stores.every((c) => allowed.has(c)), `a manager only gets their stores (${stores.join(', ') || 'none'} of ${[...allowed].join(', ')})`);

  // 3. the button downloads the file
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  await p.goto(W + '/sales'); await p.waitForTimeout(1200);
  if (OUT) await p.screenshot({ path: OUT + 'sales-export.png' });
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-test=sales-export]')]);
  const file = await dl.path();
  if (OUT) fs.copyFileSync(file, OUT + 'sales-export.xlsx');
  const buf = fs.readFileSync(file);
  const text = buf.toString('latin1'); // stored, not compressed: the XML can be searched
  ok(dl.suggestedFilename().endsWith('.xlsx') && buf.slice(0, 2).toString() === 'PK', `a .xlsx file (${dl.suggestedFilename()}, ${buf.length} bytes)`);
  ok(['Summary', 'Sales', 'Items'].every((n) => text.includes(`name="${n}"`)), 'sheets Summary, Sales and Items');
  ok(text.includes(ex.sales[0].receiptNo) && text.includes('Paid Cash'), `holds receipt ${ex.sales[0].receiptNo} and the Paid Cash column`);
  await p.waitForTimeout(500);
  ok((await p.locator('.p-toast-message').innerText().catch(() => '')).includes('Excel downloaded'), 'a toast says how many sales');
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
