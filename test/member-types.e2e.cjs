// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: member types (STAFF, GSTAFF, ISI, GISI…).
//  - Member types page: the four types are listed; a new type is added and deleted
//  - Customers: a store manager sets a member's type in the edit form; the Type column and filter show it
//  - Customers: "Import member types" reads a CSV (phone/card + type) and reports what changed
//  - Promotions: the form has "For member types"; a STAFF-only promotion shows STAFF in the list
//  - POS: the STAFF promotion applies only after the STAFF member is added; the member shows a STAFF tag
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. Everything it makes is removed or switched off.
const { chromium } = require('playwright');
const fs = require('fs'); const os = require('os'); const path = require('path');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = async (vp = { width: 1280, height: 860 }) => {
    const p = await (await browser.newContext({ viewport: vp })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    return p;
  };
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  };
  const run = Date.now().toString(36).toUpperCase();
  const adm = await page();
  await login(adm, 'admin@pos.local');
  const tok = await adm.evaluate(() => localStorage.getItem('pos.accessToken'));
  const api = async (method, p, body) => { const r = await fetch(API + p, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); try { return await r.json(); } catch { return null; } };

  // Member types page
  await adm.goto(W + '/member-types'); await adm.waitForTimeout(900);
  const listed = await adm.locator('.p-datatable-tbody tr').allInnerTexts();
  ok(['STAFF', 'GSTAFF', 'ISI', 'GISI'].every((c) => listed.some((t) => t.includes(c))), 'the four member types are listed');
  const code = 'T' + run.slice(-6);
  await adm.locator('[data-test="mt-new"]').click();
  await adm.locator('[data-test="mt-code"]').fill(code); await adm.locator('[data-test="mt-name"]').fill('Test type');
  await adm.locator('[data-test="mt-save"]').click(); await adm.waitForTimeout(900);
  ok(await adm.locator('.p-datatable-tbody tr', { hasText: code }).count() === 1, `a new type ${code} is added`);
  if (OUT) await adm.screenshot({ path: OUT + 'member-types.png' });
  await adm.locator('.p-datatable-tbody tr', { hasText: code }).locator('button').click(); await adm.waitForTimeout(900);
  ok(await adm.locator('.p-datatable-tbody tr', { hasText: code }).count() === 0, 'an unused type is deleted');

  const types = await api('GET', '/customer-types');
  const STAFF = types.find((t) => t.code === 'STAFF'), ISI = types.find((t) => t.code === 'ISI');
  const phone = '096' + String(Date.now()).slice(-7);
  const m1 = await api('POST', '/customers', { name: 'E2E Staff ' + run, phone });
  const m2 = await api('POST', '/customers', { name: 'E2E Isi ' + run });

  // Customers: manager sets the type
  const mgr = await page();
  await login(mgr, 'manager.pp@pos.local');
  await mgr.goto(W + '/customers'); await mgr.waitForTimeout(900);
  await mgr.locator('.p-datatable-tbody tr', { hasText: m1.name }).click(); await mgr.waitForTimeout(800);
  await mgr.getByRole('button', { name: 'Edit' }).click(); await mgr.waitForTimeout(400);
  await mgr.locator('[data-test="cust-type"] .p-select').click();
  await mgr.locator('.p-select-option', { hasText: /^STAFF ·/ }).click();
  await mgr.locator('.p-dialog').getByRole('button', { name: 'Save' }).click(); await mgr.waitForTimeout(900);
  await mgr.keyboard.press('Escape'); await mgr.waitForTimeout(300);
  ok((await api('GET', `/customers/${m1.id}`)).type?.code === 'STAFF', 'the manager sets the member type to STAFF');
  ok((await mgr.locator('.p-datatable-tbody tr', { hasText: m1.name }).locator('[data-test="cust-type-cell"]').innerText()).trim() === 'STAFF', 'the Type column shows STAFF');
  await mgr.locator('[data-test="cust-type-filter"]').click();
  await mgr.locator('.p-select-option', { hasText: /^STAFF$/ }).click(); await mgr.waitForTimeout(900);
  const shown = await mgr.locator('.p-datatable-tbody tr').allInnerTexts();
  ok(shown.length > 0 && shown.every((t) => t.includes('STAFF')), `the type filter shows STAFF members only (${shown.length})`);

  // Import from a CSV
  const csv = path.join(os.tmpdir(), `member-types-${run}.csv`);
  fs.writeFileSync(csv, `Phone or card number,Type\n${m2.code},isi\n0000000,STAFF\n${phone},STAFF\n`);
  await mgr.locator('[data-test="cust-import"]').click(); await mgr.waitForTimeout(400);
  await mgr.locator('[data-test="cust-import-file"]').setInputFiles(csv); await mgr.waitForTimeout(600);
  ok((await mgr.locator('[data-test="cust-import-count"]').innerText()).includes('3 row'), 'the file is read: 3 rows (header skipped)');
  await mgr.locator('[data-test="cust-import-run"]').click(); await mgr.waitForTimeout(1200);
  const res = await mgr.locator('[data-test="cust-import-result"]').innerText();
  ok(/1\s*changed/.test(res) && /1 already set/.test(res) && /Not found: 0000000/.test(res), `import result: ${res.replace(/\s+/g, ' ')}`);
  ok((await api('GET', `/customers/${m2.id}`)).type?.code === 'ISI', 'the card-number member is now ISI');
  if (OUT) await mgr.screenshot({ path: OUT + 'member-types-import.png' });
  fs.unlinkSync(csv);

  // Promotion for STAFF
  const water = await api('GET', '/products/lookup?code=SKU-0001&storeId=' + (await api('GET', '/stores')).find((s) => s.code === 'PP01').id);
  const promo = await api('POST', '/promotions', { name: `E2E STAFF water ${run}`, type: 'PERCENT_OFF', value: 50, productIds: [water.id], customerTypeIds: [STAFF.id] });
  await adm.goto(W + '/promotions'); await adm.waitForTimeout(900);
  ok((await adm.locator('tr', { hasText: promo.name }).locator('[data-test="promo-types-cell"]').innerText()).trim() === 'STAFF', 'the promotion list shows "STAFF"');
  await adm.getByRole('button', { name: 'New promotion' }).click(); await adm.waitForTimeout(500);
  ok(await adm.locator('[data-test="promo-types"] .p-multiselect').isVisible(), 'the promotion form has "For member types"');
  await adm.keyboard.press('Escape');

  // POS
  const pos = await page({ width: 1366, height: 768 });
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  await pos.locator('.tile', { hasText: 'Mineral Water 500ml' }).first().click(); await pos.waitForTimeout(500);
  ok(await pos.locator('.promo', { hasText: promo.name }).count() === 0, 'no member: the STAFF promotion is not on the line');
  await pos.getByRole('button', { name: /Add member/ }).click(); await pos.waitForTimeout(400);
  await pos.locator('.p-dialog input').first().fill(phone); await pos.keyboard.press('Enter'); await pos.waitForTimeout(1200);
  ok((await pos.locator('[data-test="pos-member-type"]').innerText()).trim() === 'STAFF', 'the member shows a STAFF tag');
  ok(await pos.locator('.promo', { hasText: promo.name }).count() === 1, 'with the STAFF member the promotion applies');
  if (OUT) await pos.screenshot({ path: OUT + 'member-types-pos.png' });

  // clean up
  await api('DELETE', `/promotions/${promo.id}`);
  await api('PATCH', `/customers/${m1.id}`, { typeId: null, isActive: false });
  await api('PATCH', `/customers/${m2.id}`, { typeId: null, isActive: false });
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
