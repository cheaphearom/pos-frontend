// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: connecting the LOK Print app from the Printers page, end to end.
//  - admin adds a printer for PP01 that points at a fake network printer on 127.0.0.1
//  - "Connect print app" shows a 6-digit code; the real LOK Print program is paired with it and started
//  - the page sees the app online and the printer reachable; Test print reaches the fake printer
//  - the print jobs list shows the test page as printed; Reprint prints it again; the app is unlinked at the end
// Needs: seed data, API on :3000, vite preview on :4173, Playwright, and LOKPRINT_BIN (a build of pos-backend/lok-print).
const { chromium } = require('playwright');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const BIN = process.env.LOKPRINT_BIN;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1', PORT = 19151;
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
if (!BIN) { console.log('Set LOKPRINT_BIN to a build of pos-backend/lok-print'); process.exit(2); }

// fake printer: counts slips (a connection with data), ignores reachability checks (empty connections)
let slips = 0;
const printer = net.createServer((s) => { let n = 0; s.on('data', (d) => { n += d.length; }); s.on('end', () => { if (n) slips++; }); s.on('error', () => {}); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lokprint-'));
let agent;
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 400)); } return false; };

(async () => {
  await new Promise((r) => printer.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const shot = (n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);

  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
  const tok = await p.evaluate(() => localStorage.getItem('pos.accessToken'));
  const call = async (method, url, body) => {
    const r = await fetch(API + url, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return r.status === 204 ? null : r.json();
  };
  const stores = await call('GET', '/stores');
  const pp01 = stores.find((s) => s.code === 'PP01');
  for (const pr of await call('GET', '/printers')) if (/^E2E /.test(pr.name)) await call('DELETE', '/printers/' + pr.id);
  for (const a of await call('GET', '/printers/agents?storeId=' + pp01.id)) if (/^E2E/.test(a.name)) await call('DELETE', '/printers/agents/' + a.id);
  const pr = await call('POST', '/printers', { storeId: pp01.id, name: 'E2E Counter', host: '127.0.0.1', port: PORT, receipts: true, paperWidth: 80 });
  ok(!!pr.id, 'test printer added to PP01');

  // the page opens on the user's current store: pick PP01 (again after each reload)
  const pickPP01 = async () => { await p.locator('[data-test=printer-store-filter]').click(); await p.getByRole('option', { name: /^PP01/ }).click(); await p.waitForTimeout(800); };
  await p.goto(W + '/printers'); await p.waitForTimeout(600);
  await pickPP01();
  const card = p.locator('[data-test=printer-group]').first();
  const row = card.locator('[data-test=printer-row]', { hasText: 'E2E Counter' });
  ok(await row.locator('[data-test=printer-status]').innerText().then((t) => /Not checked yet/.test(t)), 'new printer shows "Not checked yet"');

  // connect: the dialog shows a code
  await card.locator('[data-test=print-app-connect]').click();
  const codeEl = p.locator('[data-test=pair-code]');
  await codeEl.waitFor();
  const code = (await codeEl.innerText()).trim();
  ok(/^\d{6}$/.test(code), `connect dialog shows a 6-digit code (${code})`);
  ok(/Expires in \d+:\d\d/.test(await p.locator('[data-test=pair-left]').innerText()), 'dialog shows the expiry countdown');
  await p.waitForTimeout(700); await shot('pa-code');

  // pair the real program with that code, then run it
  const env = { ...process.env, LOKPRINT_DIR: dir };
  const out = execFileSync(BIN, ['pair', code, '--server', API, '--name', 'E2E-PC'], { env }).toString();
  ok(/Linked to PP01/.test(out), 'LOK Print pairs with the code');
  agent = spawn(BIN, ['run'], { env, stdio: 'ignore' });
  ok(await until(() => p.locator('[data-test=pair-linked]').isVisible()), 'dialog says the print app is connected');
  await shot('pa-linked');
  await p.getByRole('button', { name: 'Done' }).click();

  // online and reachable on the page (page refreshes every 15 s; reload to be quick)
  ok(await until(async () => { await p.reload(); await p.waitForTimeout(700); await pickPP01(); return /online/.test(await p.locator('[data-test=print-app-agent]', { hasText: 'E2E-PC' }).first().innerText().catch(() => '')); }), 'store card shows the app online');
  ok(await until(async () => { await p.reload(); await p.waitForTimeout(700); await pickPP01(); return /Reachable/.test(await p.locator('[data-test=printer-row]', { hasText: 'E2E Counter' }).locator('[data-test=printer-status]').innerText().catch(() => '')); }, 45000), 'printer shows "Reachable" after the app checks it');

  // test print reaches the fake printer
  const before = slips;
  await p.locator('[data-test=printer-row]', { hasText: 'E2E Counter' }).locator('[data-test=printer-test]').click();
  ok(await until(() => p.getByText('Test page printed').first().isVisible()), 'Test print reports "Test page printed"');
  ok(slips > before, `the fake printer received the test page (${slips - before} slip)`);
  await p.waitForTimeout(500); await shot('pa-online');

  // jobs list + reprint
  await p.locator('[data-test=printer-group]').first().locator('[data-test=printer-jobs]').click();
  await p.locator('[data-test=jobs-table]').waitFor();
  await p.waitForTimeout(600);
  ok(/printed/.test(await p.locator('[data-test=job-status]').first().innerText()), 'print jobs list shows the test page as printed');
  await shot('pa-jobs');
  const b2 = slips;
  await p.locator('[data-test=job-reprint]').first().click();
  ok(await until(() => slips > b2), 'Print again sends it to the printer again');
  await p.keyboard.press('Escape');

  // unlink
  await p.locator('[data-test=print-app-agent]', { hasText: 'E2E-PC' }).locator('[data-test=print-app-unlink]').click();
  await p.waitForTimeout(800);
  ok(!(await p.locator('[data-test=print-app-agent]', { hasText: 'E2E-PC' }).count()), 'Unlink removes the app from the store');

  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await call('DELETE', '/printers/' + pr.id);
  await browser.close();
  agent.kill(); printer.close(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); if (agent) agent.kill(); process.exit(1); });
