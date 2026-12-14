// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the sidebar menu search. Typing filters the menu by page name, section or keyword; Enter opens the
// first match; Esc clears; "/" jumps to the box (not while typing in a text box); the box stays under the logo.
// Also the icons-only sidebar: the ☰ button, remembered after a reload, names as tooltips, phones keep the full menu.
// Needs: seed data, API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(W + '/login'); await p.fill('#email', 'admin@pos.local'); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(1000);
  const box = p.locator('[data-test=nav-search]');
  const items = async () => (await p.locator('.sidebar .nav-item').allInnerTexts()).map((x) => x.trim());
  const all = (await items()).length;
  ok(all > 20, `full menu to start (${all} pages)`);

  await box.fill('prod'); await p.waitForTimeout(150);
  ok((await items()).join() === 'Products,Bakery production', `"prod": ${(await items()).join(', ')}`);
  await box.fill('grab'); await p.waitForTimeout(150);
  ok((await items()).join() === 'Delivery partners', 'keyword "grab" finds Delivery partners');
  await box.fill('staff'); await p.waitForTimeout(150);
  ok((await items()).join() === 'Users', 'keyword "staff" finds Users');
  await box.fill('marketing'); await p.waitForTimeout(150);
  ok((await items()).length === 4, 'section name "marketing" lists its 4 pages');
  await box.fill('STOCK move'); await p.waitForTimeout(150);
  ok((await items()).join() === 'Transfers', 'two words, any capitals: "STOCK move" → Transfers');
  await box.fill('zzzz'); await p.waitForTimeout(150);
  ok(await p.locator('[data-test=nav-none]').isVisible() && (await items()).length === 0, 'no match: "No page matches"');
  if (OUT) await p.locator('.sidebar').screenshot({ path: OUT + 'ns-1-none.png' });

  await box.fill('zone'); await p.waitForTimeout(150);
  if (OUT) await p.locator('.sidebar').screenshot({ path: OUT + 'ns-2-zone.png' });
  await box.press('Enter'); await p.waitForTimeout(700);
  ok(new URL(p.url()).pathname === '/zones', 'Enter opens the first match (/zones)');
  ok(await box.inputValue() === '' && (await items()).length === all, 'and clears the search');

  await box.fill('coupon'); await box.press('Escape'); await p.waitForTimeout(150);
  ok(await box.inputValue() === '' && (await items()).length === all, 'Esc clears');

  await p.locator('main, .main').first().click({ position: { x: 600, y: 400 } }).catch(() => {});
  await p.keyboard.press('/'); await p.waitForTimeout(150);
  ok(await box.evaluate((e) => e === document.activeElement), '"/" jumps to the search box');
  await p.keyboard.type('rep'); await p.waitForTimeout(150);
  ok((await items()).some((x) => x === 'Reports'), 'typing right away filters ("rep" → Reports)');
  await box.press('Escape');

  await p.goto(W + '/products'); await p.waitForTimeout(900);
  const search = p.locator('.toolbar input').first();
  await search.click(); await p.keyboard.type('a/b'); await p.waitForTimeout(150);
  ok(await search.inputValue() === 'a/b' && await box.inputValue() === '', '"/" typed in a page\'s search box stays there');

  await p.locator('.sidebar').evaluate((e) => e.scrollTo(0, 99999)); await p.waitForTimeout(150);
  const y = (await p.locator('.nav-search').boundingBox()).y, logo = (await p.locator('.brand').boundingBox());
  ok(Math.abs(y - (logo.y + logo.height)) <= 2, `search box stays under the logo while the menu scrolls (bar at ${Math.round(y)}, logo ends at ${Math.round(logo.y + logo.height)})`);
  if (OUT) await p.locator('.sidebar').screenshot({ path: OUT + 'ns-3-scrolled.png' });

  // ── icons only: the ☰ button, remembered after a reload, names as tooltips, search icon opens the full sidebar
  const width = async () => Math.round((await p.locator('.sidebar').boundingBox()).width);
  ok(await width() === 236, 'sidebar starts with names (236px)');
  await p.locator('[data-test=menu-toggle]').click(); await p.waitForTimeout(400);
  ok(await width() === 68, 'the ☰ button switches to icons only (68px)');
  ok(await p.locator('.sidebar .nav-label').first().isHidden(), 'page names are hidden');
  ok(await p.locator('.sidebar .nav-item', { hasText: 'Products' }).getAttribute('aria-label') === 'Products', 'each icon keeps its page name for screen readers');
  await p.reload(); await p.waitForTimeout(1200);
  ok(await width() === 68, 'icons only is remembered after a reload');
  await p.locator('.sidebar a.nav-item[href="/zones"]').hover(); await p.waitForTimeout(500);
  ok(await p.locator('.p-tooltip', { hasText: 'Zones' }).isVisible(), 'hovering an icon shows its name');
  if (OUT) await p.screenshot({ path: OUT + 'ns-4-icons-only.png', clip: { x: 0, y: 0, width: 400, height: 720 } });
  await p.locator('.sidebar a.nav-item[href="/zones"]').click(); await p.waitForTimeout(700);
  ok(new URL(p.url()).pathname === '/zones' && await width() === 68, 'clicking an icon opens the page; still icons only');
  await p.locator('[data-test=nav-search-mini]').click(); await p.waitForTimeout(400);
  ok(await width() === 236 && await box.evaluate((e) => e === document.activeElement), 'the search icon opens the full sidebar with the search box ready');
  await p.locator('[data-test=menu-toggle]').click(); await p.waitForTimeout(300);
  await p.locator('main, .main').first().click({ position: { x: 600, y: 400 } }).catch(() => {});
  await p.keyboard.press('/'); await p.waitForTimeout(400);
  ok(await width() === 236 && await box.evaluate((e) => e === document.activeElement), '"/" in icons only also opens the full sidebar and the search');
  await box.press('Escape');

  // phones keep the full slide-in menu, even with icons only saved
  await p.locator('[data-test=menu-toggle]').click(); await p.waitForTimeout(300);
  await p.setViewportSize({ width: 700, height: 720 }); await p.waitForTimeout(400);
  ok((await p.locator('.sidebar').boundingBox()).x < -100, 'phone: the menu is hidden until ☰');
  await p.locator('[data-test=menu-toggle]').click(); await p.waitForTimeout(400);
  const ph = await p.locator('.sidebar').boundingBox();
  ok(ph.x === 0 && Math.round(ph.width) === 236 && await p.locator('.sidebar .nav-label').first().isVisible(), 'phone: ☰ slides in the full menu with names');
  await p.setViewportSize({ width: 1280, height: 720 }); await p.waitForTimeout(300);
  await p.evaluate(() => localStorage.removeItem('pos.sidebarMini'));

  ok(errors.length === 0, `no page errors ${JSON.stringify(errors)}`);
  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
