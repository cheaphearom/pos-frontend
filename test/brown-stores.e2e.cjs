// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: Stores page > Sync stores (BROWN store list).
//  - the popup asks for API URL, dev_kid, username, data_encryption and action; the POS server posts
//    { dev_kid, username, datas: { data_encryption, action } } to BROWN's Client_API address
//  - Preview lists each outlet as New / Changed / Same / Problem and saves nothing
//  - Sync creates the ticked outlets (bc_outlet_no = code, idoutlet = BROWN id, Zone N, status 3 = open)
//  - "Paste a response" works without the BROWN API; a renamed outlet then shows as Changed and is updated
//  - "Upload a file" reads a BROWN outlet CSV (gebes_outlet export, quoted multi-line fields) or a .json response
// Needs: seed data, API on :3000, vite preview on :4173, Playwright. A fake BROWN server runs on this machine's
// own address (not localhost, which the POS refuses). The stores it makes are switched off at the end.
const { chromium } = require('playwright');
const http = require('http'); const os = require('os');
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const ip = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
const run = Date.now().toString(36).toUpperCase().slice(-5);
const A = { id: '91' + Date.now(), code: 'E' + run + 'A' }, B = { id: '81' + Date.now(), code: 'E' + run + 'B' };
const outlet = (o, extra = {}) => ({ idoutlet: o.id, zone_id: '24', name: `BROWN E2E ${o.code}`, phone: '081 777 315', address: '#25 st. 57,   Sangkat BKK1,   _,   Cambodia', status: '3', bc_outlet_no: o.code, ...extra });
const answer = (items) => ({ code: '100', name: 'Success', greeting: 'sousdey_bong', description: 'C31', result: items });
let received = null;
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    received = { path: req.url, body: JSON.parse(b || '{}') };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(answer([outlet(A), outlet(B, { status: '2', zone_id: '0' }), outlet({ id: '71' + Date.now(), code: '' }, { name: 'BROWN no code' })])));
  });
});
(async () => {
  await new Promise((r) => fake.listen(3999, '0.0.0.0', r));
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const api = async (method, path, body) => (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

  await p.goto(W + '/stores'); await p.waitForTimeout(900);
  const before = (await api('GET', '/stores?includeInactive=true')).length;
  await p.locator('[data-test="sync-stores"]').click(); await p.waitForTimeout(500);
  const dlg = p.locator('.p-dialog');
  ok(await dlg.getByText('Sync stores from BROWN').isVisible(), 'the Sync stores popup opens');
  await dlg.locator('input[type=url]').fill(`http://${ip}:3999/Client_API/V7/brownpos_stores_sync/`);
  await p.locator('[data-test="bs-devkid"]').fill('520220510160112129');
  await p.locator('[data-test="bs-username"]').fill('Rahim');
  await p.locator('[data-test="bs-dataenc"]').fill('TEST-ENC==');
  await p.locator('[data-test="bs-preview"]').click(); await p.waitForTimeout(1500);
  ok(received && received.path === '/Client_API/V7/brownpos_stores_sync/' && JSON.stringify(received.body) === JSON.stringify({ dev_kid: '520220510160112129', username: 'Rahim', datas: { data_encryption: 'TEST-ENC==', action: 'C' } }),
    `the POS posts { dev_kid, username, datas: { data_encryption, action: C } } to BROWN (${JSON.stringify(received?.body)})`);
  ok(await p.locator('[data-test="bs-table"]').isVisible(), 'the preview table shows');
  ok((await api('GET', '/stores?includeInactive=true')).length === before, 'preview saved nothing');
  const rowA = p.locator(`[data-test="bs-row-${A.code}"]`);
  ok((await rowA.innerText()).includes('New') && (await rowA.innerText()).includes('Zone 24'), 'outlet A: New, Zone 24');
  await dlg.getByText(/^Problem 1$/).click(); await p.waitForTimeout(300);
  ok((await dlg.locator('.bs-table').innerText()).includes('No usable code'), 'the outlet with no code shows as a Problem');
  await dlg.getByText(/^To sync 2$/).click(); await p.waitForTimeout(300);
  ok((await p.locator('[data-test="bs-sync"]').innerText()).includes('Sync 2 stores'), 'the two new outlets are ticked');
  await p.screenshot({ path: '/tmp/claude-0/s/433948113859/scratchpad/bs-preview.png' });
  await p.locator('[data-test="bs-sync"]').click(); await p.waitForTimeout(2000);
  ok((await p.locator('[data-test="bs-result"]').innerText()).includes('2 new'), 'result: 2 new');
  const stores = await api('GET', '/stores?includeInactive=true');
  const sA = stores.find((s) => s.code === A.code), sB = stores.find((s) => s.code === B.code);
  ok(sA?.externalId === A.id && sA.zone === 'Zone 24' && sA.isActive && sA.address === '#25 st. 57, Sangkat BKK1, Cambodia', 'store A created: BROWN id, zone, open, clean address');
  ok(sB && !sB.isActive && !sB.zone, 'store B created closed (status 2), no zone (zone_id 0)');
  await p.keyboard.press('Escape'); await p.waitForTimeout(800);
  ok((await p.locator('.st-grid').innerText()).includes(`BROWN E2E ${A.code}`), 'the new store shows on the Stores page');

  // paste a response: A renamed
  await p.locator('[data-test="sync-stores"]').click(); await p.waitForTimeout(500);
  const back = p.locator('.p-dialog').getByRole('button', { name: 'Back' });
  if (await back.isVisible().catch(() => false)) { await back.click(); await p.waitForTimeout(300); }
  await p.locator('.p-dialog').getByText('Paste a response').click();
  await p.locator('[data-test="bs-paste"]').fill(JSON.stringify(answer([outlet(A, { name: 'BROWN E2E renamed' }), outlet(B, { status: '2', zone_id: '0' })])));
  await p.locator('[data-test="bs-preview"]').click(); await p.waitForTimeout(1200);
  const rowA2 = await p.locator(`[data-test="bs-row-${A.code}"]`).innerText();
  ok(rowA2.includes('Changed') && rowA2.includes('BROWN E2E renamed'), 'pasted list: A shows as Changed with the new name');
  ok((await p.locator('[data-test="bs-sync"]').innerText()).includes('Sync 1 stores'), 'only A is ticked (B is the same)');
  await p.locator('[data-test="bs-sync"]').click(); await p.waitForTimeout(1800);
  ok((await api('GET', '/stores?includeInactive=true')).find((s) => s.id === sA.id).name === 'BROWN E2E renamed', 'A renamed in the POS');

  // upload a BROWN outlet CSV (gebes_outlet export): quoted fields with commas, "" and line breaks; extra columns
  const C = { id: '61' + Date.now(), code: 'E' + run + 'C' };
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = '\uFEFFidoutlet,idcomapny,zone_id,name,picture,phone,address,other_info,status,bc_outlet_no\r\n'
    + [A.id, '420161422856602542', '24', q('BROWN E2E CSV renamed'), 'x.jpg', q('081 777 315'), q('#25 st. 57,   Sangkat BKK1,   _,   Cambodia'), q('<p>line one</p>\r\n<p>say "hi"</p>'), '3', A.code].join(',') + '\r\n'
    + [C.id, '420161422856602542', '27', q('BROWN E2E CSV new'), '', '', q('#20 Street Pastuer,\n Sangkat BKK1,\n Cambodia'), '', '3', C.code].join(',') + '\r\n';
  await p.keyboard.press('Escape'); await p.waitForTimeout(600);
  await p.locator('[data-test="sync-stores"]').click(); await p.waitForTimeout(500);
  const back2 = p.locator('.p-dialog').getByRole('button', { name: 'Back' });
  if (await back2.isVisible().catch(() => false)) { await back2.click(); await p.waitForTimeout(300); }
  await p.locator('.p-dialog').getByText('Upload a file').click();
  await p.setInputFiles('[data-test="bs-file-input"]', { name: 'gebes_outlet.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await p.waitForSelector('[data-test="bs-file"]');
  ok(/gebes_outlet\.csv.*2 outlets/.test(await p.locator('[data-test="bs-file"]').innerText()), 'the CSV file is read: 2 outlets (quoted line breaks kept inside their cell)');
  await p.locator('[data-test="bs-preview"]').click(); await p.waitForTimeout(1200);
  const rowA3 = await p.locator(`[data-test="bs-row-${A.code}"]`).innerText();
  const rowC = await p.locator(`[data-test="bs-row-${C.code}"]`).innerText();
  ok(rowA3.includes('Changed') && rowA3.includes('BROWN E2E CSV renamed'), 'CSV: A shows as Changed with the new name');
  ok(rowC.includes('New') && rowC.includes('Zone 27'), 'CSV: C shows as a new store in Zone 27');
  await p.locator('[data-test="bs-sync"]').click(); await p.waitForTimeout(1800);
  const all3 = await api('GET', '/stores?includeInactive=true');
  const sC = all3.find((s) => s.code === C.code);
  ok(all3.find((s) => s.id === sA.id).name === 'BROWN E2E CSV renamed' && sC?.externalId === C.id && sC.address === '#20 Street Pastuer, Sangkat BKK1, Cambodia', 'CSV sync: A renamed, C created with its BROWN id and clean address');
  await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  // a CSV without the outlet columns is refused in the browser
  await p.locator('[data-test="sync-stores"]').click(); await p.waitForTimeout(500);
  const back3 = p.locator('.p-dialog').getByRole('button', { name: 'Back' });
  if (await back3.isVisible().catch(() => false)) { await back3.click(); await p.waitForTimeout(300); }
  await p.locator('.p-dialog').getByText('Upload a file').click();
  await p.setInputFiles('[data-test="bs-file-input"]', { name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,name\n1,Latte\n') });
  await p.waitForTimeout(400);
  ok(/no idoutlet, bc_outlet_no column/.test(await p.locator('.p-dialog').innerText()), 'a CSV without idoutlet / bc_outlet_no is refused with a clear message');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);

  // phone width: popup fits
  await p.locator('[data-test="sync-stores"]').click(); await p.waitForTimeout(500);
  await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(400);
  const wide = await p.evaluate(() => document.querySelector('.p-dialog').getBoundingClientRect().width);
  ok(wide <= 390, `popup fits a phone (${Math.round(wide)}px)`);

  const sC2 = (await api('GET', '/stores?includeInactive=true')).find((s) => s.code === C.code);
  for (const s of [sA, sB, sC2]) if (s) await api('PATCH', `/stores/${s.id}`, { isActive: false });
  ok(!errors.length, `no page errors ${errors.join(' | ')}`);
  await browser.close(); fake.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
