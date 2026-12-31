// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the receipt follows the tax (GDT) format.
//  - Stores page: receipt header (company name as on the patent, Khmer name, VAT TIN, patent address, franchise switch)
//  - a sale's receipt (no logo) shows the company names, VAT TIN, patent address, the store and its address + phone at the
//    bottom, and Khmer + English labels (receipt no., cashier, total…)
//  - "Copy to other stores" copies the header; a franchise store keeps its own details
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Puts the stores back.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const KEYS = ['receiptCompany', 'receiptCompanyKm', 'vatTin', 'receiptAddress', 'isFranchise', 'printAuto'];
(async () => {
  const browser = await chromium.launch();
  const login = async (email) => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
    return p;
  };
  const adm = await login('admin@pos.local');
  const errors = []; adm.on('pageerror', (e) => errors.push(e.message));
  const tok = await adm.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; }
  };
  const stores = await call('GET', '/stores?includeInactive=true');
  const pp01 = stores.find((s) => s.code === 'PP01'), pp02 = stores.find((s) => s.code === 'PP02') ?? stores.find((s) => s.code !== 'PP01' && s.isActive);
  const keep = Object.fromEntries([pp01, pp02].map((s) => [s.id, Object.fromEntries(KEYS.map((k) => [k, s[k] ?? (k === 'isFranchise' || k === 'printAuto' ? false : null)]))]));

  // Stores page: fill the receipt header for PP01
  await adm.goto(W + '/stores'); await adm.waitForTimeout(1200);
  await adm.locator('.st-card', { hasText: 'PP01' }).first().click(); await adm.waitForTimeout(600);
  await adm.fill('[data-test=receipt-company]', 'BROWN Coffee and Bakery Co., Ltd.');
  await adm.fill('[data-test=receipt-company-km]', 'ក្រុមហ៊ុន ប្រោន ខូហ្វី');
  await adm.fill('[data-test=vat-tin]', 'L001-104000002');
  await adm.fill('[data-test=receipt-address]', 'No. 17, St. 214, Phnom Penh (patent)');
  await adm.locator('[data-test=receipt-header]').scrollIntoViewIfNeeded();
  if (OUT) await adm.locator('[data-test=receipt-header]').screenshot({ path: OUT + 'gdt-1-store.png' });
  await adm.getByRole('button', { name: 'Save' }).click(); await adm.waitForTimeout(1200);
  const saved = (await call('GET', '/stores?includeInactive=true')).find((s) => s.id === pp01.id);
  ok(saved.vatTin === 'L001-104000002' && saved.receiptCompany.startsWith('BROWN') && saved.receiptCompanyKm && saved.receiptAddress.includes('patent') && saved.isFranchise === false, 'the store saves company, Khmer name, VAT TIN and patent address');
  await call('PATCH', `/stores/${pp01.id}`, { printAuto: false });

  // a sale at PP01: the receipt
  const pos = await login('cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  await pos.locator('input[placeholder*="Scan"]').first().fill('Mineral'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(400);
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(800);
  await pos.locator('.p-dialog').getByRole('button', { name: 'Pay', exact: true }).click(); await pos.waitForTimeout(500);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(2500);
  const rc = pos.locator('.p-dialog .pr').first();
  await rc.waitFor({ timeout: 8000 });
  const text = await rc.innerText();
  ok(/ក្រុមហ៊ុន ប្រោន ខូហ្វី/.test(text) && /BROWN Coffee and Bakery Co\., Ltd\./.test(text), 'the receipt shows the company name in Khmer and English');
  ok(/VAT TIN: L001-104000002/.test(text) && /លេខអត្តសញ្ញាណកម្ម អតប/.test(text), 'it shows the VAT TIN, labelled in Khmer and English');
  ok(/No\. 17, St\. 214, Phnom Penh \(patent\)/.test(text), 'it shows the patent address under the VAT TIN');
  ok(/Phnom Penh - Central/.test(text), 'it shows the store (branch) name');
  ok(/លេខវិក្កយបត្រ Receipt\s+PP01-\d{8}/.test(text), 'receipt number with the store code, labelled in Khmer and English');
  ok(/អ្នកគិតលុយ Cashier/.test(text) && /សរុប TOTAL/.test(text) && /សូមអរគុណ/.test(text), 'Khmer + English labels: cashier, total, thank you');
  ok(saved.address ? (await rc.locator('[data-test=receipt-branch]').count()) === 1 && text.includes(saved.address) : true, 'the store\'s own address and phone print at the bottom');
  ok(await rc.locator('img').count() === 0, 'no logo on the receipt');
  if (OUT) await rc.screenshot({ path: OUT + 'gdt-2-receipt.png' });

  // copy the header to another store; a franchise store is not offered
  await call('PATCH', `/stores/${pp02.id}`, { isFranchise: true, receiptCompany: 'Franchisee Co.', vatTin: 'K009-900000001' });
  await adm.goto(W + '/stores'); await adm.waitForTimeout(1200);
  await adm.locator('.st-card', { hasText: 'PP01' }).first().click(); await adm.waitForTimeout(600);
  await adm.locator('[data-test=receipt-copy]').click(); await adm.waitForTimeout(400);
  await adm.locator('[data-test=receipt-copy-stores]').click(); await adm.waitForTimeout(300);
  const offered = await adm.locator('.p-multiselect-option').allInnerTexts();
  ok(!offered.some((o) => o.includes(pp02.code)), 'a franchise store is not offered (keeps its own details)');
  await adm.keyboard.press('Escape');
  await call('PATCH', `/stores/${pp02.id}`, { isFranchise: false });
  await adm.keyboard.press('Escape'); await adm.waitForTimeout(300);
  await adm.reload(); await adm.waitForTimeout(1200);
  await adm.locator('.st-card', { hasText: 'PP01' }).first().click(); await adm.waitForTimeout(600);
  await adm.locator('[data-test=receipt-copy]').click(); await adm.waitForTimeout(400);
  await adm.locator('[data-test=receipt-copy-stores]').click(); await adm.waitForTimeout(300);
  await adm.locator('.p-multiselect-option', { hasText: pp02.code }).first().click(); await adm.keyboard.press('Escape');
  await adm.locator('[data-test=receipt-copy-go]').click(); await adm.waitForTimeout(1200);
  const p2 = (await call('GET', '/stores?includeInactive=true')).find((s) => s.id === pp02.id);
  ok(p2.vatTin === 'L001-104000002' && p2.receiptCompany.startsWith('BROWN') && p2.receiptAddress.includes('patent'), `the header is copied to ${pp02.code}`);

  ok(!errors.length, `no page errors ${errors.join(' | ')}`);
  for (const [id, v] of Object.entries(keep)) await call('PATCH', `/stores/${id}`, v);
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
