// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: the Reports page section filter, a drop-down (All sections, Sales, Products, Delivery partners, Staff & control, Stock & kitchen, Marketing).
// Needs: seed data, API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const GROUPS = {
  sales: ['net-sales', 'busy-hours', 'order-types', 'payment-methods', 'profit'],
  products: ['categories', 'options', 'top-products', 'slow-movers'],
  staff: ['control', 'cashiers'],
  stock: ['ingredients', 'production', 'stock-value'],
  marketing: ['wallet', 'coupons', 'vouchers', 'promotions', 'loyalty'],
};
const ALL = Object.values(GROUPS).flat();
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: OUT ? 2 : 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(W + '/login'); await page.fill('#email', 'admin@pos.local'); await page.fill('#password', 'Password@123'); await page.click('button[type=submit]');
  await page.waitForTimeout(1500); await page.goto(W + '/reports'); await page.waitForSelector('[data-test=busy-hours]'); await page.waitForTimeout(1200);
  const visible = async (t) => (await page.locator(`[data-test=${t}]`).count()) > 0;
  const shown = async () => { const out = []; for (const t of ALL) if (await visible(t)) out.push(t); return out; };
  const dd = page.locator('[data-test=report-section]');
  const pick = async (label) => { await dd.click(); await page.getByRole('option', { name: label, exact: true }).click(); await page.waitForTimeout(300); };
  ok(/All sections/.test(await dd.innerText()), 'drop-down shows "All sections"');
  await dd.click(); await page.waitForTimeout(200);
  ok((await page.locator('.p-select-option').allInnerTexts()).map((x) => x.trim()).join('|') === 'All sections|Sales|Products|Delivery partners|Staff & control|Stock & kitchen|Marketing', 'seven choices in order');
  if (OUT) await page.screenshot({ path: OUT + 'rt-dropdown.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  ok((await shown()).length === ALL.length, 'All sections: every section shows (' + (await shown()).length + ')');

  for (const [g, list] of Object.entries(GROUPS)) {
    const label = { sales: 'Sales', products: 'Products', staff: 'Staff & control', stock: 'Stock & kitchen', marketing: 'Marketing' }[g];
    await pick(label);
    const now = await shown();
    ok(list.every((t) => now.includes(t)) && now.every((t) => list.includes(t)), `${label}: only its sections (${now.join(', ')})`);
    ok(await visible('card-net'), `${label}: the total cards stay on top`);
    ok(page.url().endsWith('?tab=' + g), `${label}: the address keeps ?tab=${g}`);
    if (OUT) await page.screenshot({ path: OUT + `rt-${g}.png`, fullPage: true });
  }
  // a section whose partner on the page is hidden takes the full width
  await pick('Sales');
  const profitW = (await page.locator('[data-test=profit]').boundingBox()).width;
  const netW = (await page.locator('[data-test=net-sales]').boundingBox()).width;
  ok(Math.abs(profitW - netW) < 4, `Sales: Profit is full width when Cashiers is hidden (${Math.round(profitW)} = ${Math.round(netW)})`);
  // Delivery partners: the table, or a note when there are no partner orders
  await pick('Delivery partners');
  ok((await visible('partners-report')) || (await visible('partners-empty')), 'Delivery partners: the table or "no partner orders"');
  ok((await shown()).length === 0, 'Delivery partners: no other sections');
  // the tab survives a reload; All clears the address
  await page.goto(W + '/reports?tab=staff'); await page.waitForSelector('[data-test=control]'); await page.waitForTimeout(800);
  ok(!(await visible('busy-hours')) && (await visible('cashiers')) && /Staff & control/.test(await dd.innerText()), 'reload with ?tab=staff opens Staff & control');
  await pick('All sections');
  ok(!page.url().includes('tab='), 'All sections: no tab in the address');
  ok((await shown()).length === ALL.length, 'back to All: every section shows');

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
