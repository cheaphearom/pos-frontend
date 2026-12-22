// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
// Browser test: delivery partners.
//  - admin: partners page, store group codes, DP-P (partner) prices on the product screen, bulk on DP-P
//  - POS: Delivery → partner → order number → partner prices (no promotions, no member) → "Paid by GRAB" → receipt with the order number
//  - POS: the same order number twice is refused, X report per partner, Find by order number, riders (kitchen screen
//    and till), sold out for delivery partners
//  - admin: sales list by partner, partners report (commission, net due)
//  - admin: settlement: commission % on the partner, balance per partner, record and delete a payout
// Needs: seed data (GRAB, FOODPANDA, NHAM24; PP01 in a group; cashier1), API on :3000, vite preview on :4173, Playwright.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/' : null;
const W = 'http://localhost:4173', API = 'http://localhost:3000/api/v1';
let fails = 0; const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (w = 1366, h = 860) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: OUT ? 2 : 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    return p;
  };
  const shot = (p, n) => (OUT ? p.screenshot({ path: OUT + n + '.png' }) : null);
  const login = async (p, email) => {
    await p.goto(W + '/login'); await p.fill('#email', email); await p.fill('#password', 'Password@123'); await p.click('button[type=submit]');
    await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForTimeout(800);
    return p.evaluate(() => localStorage.getItem('pos.accessToken'));
  };

  // ── Admin
  const adm = await newPage();
  const tok = await login(adm, 'admin@pos.local');
  const call = async (method, path, body) => {
    const t = await (await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).text();
    try { return JSON.parse(t); } catch { return t; } // DELETE answers with no body
  };
  const partners = await call('GET', '/delivery-partners');
  const grab = partners.find((p) => p.code === 'GRAB'), nham = partners.find((p) => p.code === 'NHAM24');
  const pp01 = (await call('GET', '/stores')).find((s) => s.code === 'PP01');
  const water = await call('GET', `/products/lookup?code=SKU-0001&storeId=${pp01.id}`);
  await call('PUT', '/products/partner-sold-out', { storeId: pp01.id, productId: water.id, soldOut: false }); // left over from an interrupted run
  // partner orders use DP-P: give the water a DP-P price (put back at the end)
  const dpp = (await call('GET', '/price-groups')).find((g) => g.kind === 'PARTNER');
  const dppPrice = async () => (await call('GET', `/store-groups/products/${water.id}`)).groups.find((g) => g.groupId === dpp.id)?.price ?? null;
  const dppStart = await dppPrice();
  await call('PUT', `/store-groups/products/${water.id}`, { groups: [{ groupId: dpp.id, price: Math.round((Number(water.price) + 0.3) * 100) / 100 }] });
  const cat0 = await call('GET', `/products/catalog?storeId=${pp01.id}`);
  const grabPrice = Number(cat0.products.find((p) => p.id === water.id).partnerPrice?.price);
  ok(grabPrice > 0 && grabPrice !== Number(water.price), `GRAB sells the water at the DP-P price ${grabPrice} (walk-in ${water.price})`);

  await adm.goto(W + '/delivery-partners'); await adm.waitForTimeout(900);
  ok(await adm.locator('[data-test=partner-card]').count() >= 3, 'Delivery partners page lists the partners');
  await shot(adm, 'dp-1-partners');

  await adm.goto(W + '/store-groups'); await adm.waitForTimeout(900);
  ok(await adm.locator('[data-test=group-code]').count() >= 2, 'store groups show their code');
  await shot(adm, 'dp-2-group-codes');

  // product screen: the DP-P row is the partner price
  await adm.goto(W + '/products'); await adm.waitForTimeout(800);
  await adm.locator('.toolbar input').first().fill('SKU-0001'); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: 'Mineral Water' }).first().locator('td').nth(2).click(); await adm.waitForTimeout(1400);
  await adm.locator('[data-test=sec-prices]').click(); await adm.waitForTimeout(800);
  const dRow = adm.locator('[data-test=group-price-row]', { hasText: 'DP-P' });
  ok(await dRow.count() === 1 && (await dRow.innerText()).includes('delivery partner orders'), 'price table has the DP-P row (delivery partner orders)');
  const nInput = dRow.locator('input').first();
  await nInput.fill('0.55'); await nInput.press('Tab');
  await adm.locator('[data-test=group-prices]').scrollIntoViewIfNeeded();
  await shot(adm, 'dp-3-product-partner-prices');
  await adm.locator('[data-test=sec-done]').click(); await adm.waitForTimeout(300);
  await adm.getByRole('button', { name: 'Save', exact: true }).click(); await adm.waitForTimeout(1300);
  ok(await dppPrice() === 0.55, 'DP-P price saved: 0.55');
  await call('PUT', `/store-groups/products/${water.id}`, { groups: [{ groupId: dpp.id, price: grabPrice }] });

  // bulk on DP-P: preview only
  await adm.goto(W + '/products'); await adm.waitForTimeout(800);
  await adm.locator('.toolbar input').first().fill('SKU-0001'); await adm.waitForTimeout(900);
  await adm.locator('.p-datatable-tbody tr', { hasText: 'Mineral Water' }).first().locator('.p-checkbox').click();
  await adm.locator('[data-test=bulk-open]').click(); await adm.waitForTimeout(800);
  await adm.locator('[data-test=bulk-scope] .p-togglebutton', { hasText: 'One price group' }).click(); await adm.waitForTimeout(300);
  await adm.locator('[data-test=bulk-group]').click(); await adm.locator('.p-select-option', { hasText: 'delivery partners' }).click();
  await adm.getByRole('button', { name: '+/- $' }).click();
  await adm.locator('[data-test=bulk-value] input').fill('0.05');
  await adm.locator('[data-test=bulk-preview]').click(); await adm.waitForTimeout(1000);
  const prev = await adm.locator('[data-test=bulk-table]').innerText();
  const up = '$' + (grabPrice + 0.05).toFixed(2);
  ok(prev.includes('$' + grabPrice.toFixed(2)) && prev.includes(up), `bulk preview on DP-P: ${grabPrice} → ${up}`);
  await shot(adm, 'dp-4-bulk-partner');
  await adm.keyboard.press('Escape');

  // ── POS: a GRAB order (with a 50% promotion on the water: walk-in only)
  const promo = await call('POST', '/promotions', { name: 'Partner e2e 50%', type: 'PERCENT_OFF', value: 50, productIds: [water.id], storeIds: [pp01.id] });
  const pos = await newPage();
  await login(pos, 'cashier1@pos.local');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  if (await pos.getByRole('button', { name: 'Open shift' }).count()) { await pos.getByRole('button', { name: 'Open shift' }).click(); await pos.locator('.p-dialog input').first().fill('50'); await pos.locator('.p-dialog button[type=submit]').click(); await pos.waitForTimeout(600); }
  await pos.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pos.cart:')) localStorage.removeItem(k); });
  await pos.reload(); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1500);
  const search = pos.locator('input[placeholder*="Scan"], .search input').first();
  await search.fill('Mineral'); await pos.waitForTimeout(500);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300);
  await pos.locator('.tile', { hasText: 'Mineral Water' }).first().click(); await pos.waitForTimeout(300);
  const lineText = async () => (await pos.locator('.cart-panel').innerText());
  ok((await lineText()).includes('$' + Number(water.price).toFixed(2)), `walk-in price in the cart (${water.price})`);
  ok(await pos.locator('.cart-panel .promo').count() > 0, 'walk-in cart: the 50% promotion applies');
  ok(await pos.locator('[data-test=ot-delivery]').count() === 1, 'the POS has a Delivery button');
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  ok(await pos.locator('[data-test=partner-dlg]').count() === 1, 'Delivery opens the partner window');
  await pos.locator('[data-test=partner-pick]', { hasText: 'GRAB' }).click();
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(300);
  ok(await pos.locator('[data-test=partner-dlg]').count() === 1, 'no order number: the window stays open');
  const orderNo = 'GF-' + String(Date.now()).slice(-5);
  await pos.locator('[data-test=partner-no]').fill(orderNo);
  await shot(pos, 'dp-5-pos-partner');
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(500);
  ok(await pos.locator('[data-test=partner-banner]').count() === 1 && (await pos.locator('[data-test=ot-delivery]').innerText()).includes(orderNo), `cart shows GRAB #${orderNo}`);
  ok((await lineText()).includes('$' + grabPrice.toFixed(2)), `the cart is priced at the GRAB price (${grabPrice})`);
  ok((await pos.locator('.tile', { hasText: 'Mineral Water' }).first().innerText()).includes('$' + grabPrice.toFixed(2)), 'product tiles show the GRAB price');
  ok(await pos.locator('.cart-panel .promo').count() === 0, 'GRAB cart: no promotion');
  ok(await pos.locator('[data-test=partner-no-member]').count() === 1, 'GRAB cart: "no member, points or promotions" instead of Add member');
  await pos.keyboard.press('F4'); await pos.waitForTimeout(400);
  ok(await pos.locator('.p-toast-message', { hasText: 'No member' }).count() > 0, 'F4 on a GRAB order: no member window, a message instead');
  await shot(pos, 'dp-6-pos-cart');

  // pay: Paid by GRAB
  await pos.getByRole('button', { name: /^Pay/ }).first().click(); await pos.waitForTimeout(600);
  ok(await pos.locator('[data-test=partner-pay]').count() === 1, 'payment opens on "Paid by GRAB"');
  await shot(pos, 'dp-7-pay-partner');
  await pos.locator('[data-test=partner-paid]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=complete-sale]').click(); await pos.waitForTimeout(1800);
  const rcpt = pos.locator('[data-test=receipt-partner]').first();
  ok(await rcpt.count() === 1 && (await rcpt.innerText()).includes(orderNo), 'the receipt shows Grab and the order number');
  await shot(pos, 'dp-8-receipt');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);
  ok(await pos.locator('[data-test=partner-banner]').count() === 0, 'the next sale is a walk-in sale again');

  // the same GRAB order number again: refused before anything is rung up
  const toast = async (t) => (await pos.locator('.p-toast-message', { hasText: t }).count()) > 0;
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=partner-pick]', { hasText: 'GRAB' }).click();
  await pos.locator('[data-test=partner-no]').fill(orderNo.toLowerCase());
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(900);
  ok(await toast('already rung up') && await pos.locator('[data-test=partner-banner]').count() === 0, 'the same GRAB order number again is refused');
  await shot(pos, 'dp-8b-duplicate');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);

  // X report: a line per partner
  await pos.getByRole('button', { name: 'X report' }).click(); await pos.waitForTimeout(1200);
  ok((await pos.locator('[data-test=reg-partner]').allInnerTexts()).some((t) => t.includes('GRAB')), 'X report: a GRAB line (orders, amount)');
  await shot(pos, 'dp-8c-x-report');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);

  // Find: by the partner's order number → the sale, to reprint or refund
  await pos.locator('[data-test=find-sale]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=find-text]').fill(orderNo);
  await pos.locator('[data-test=find-go]').click(); await pos.waitForTimeout(1800);
  ok(pos.url().includes('/sales') && (await pos.locator('.p-drawer, .p-dialog').first().innerText().catch(() => '')).includes(orderNo), `Find ${orderNo}: opens the sale`);
  await shot(pos, 'dp-8d-find');

  // riders: the kitchen screen and the till show the GRAB order; ready → waiting for the rider → picked up
  const saleId = (await call('GET', `/sales?partnerId=${grab.id}&search=${orderNo}`)).data[0]?.id;
  await pos.goto(W + '/kitchen'); await pos.waitForTimeout(1500);
  const kt = pos.locator('[data-test=kds-partner]', { hasText: orderNo });
  ok(await kt.count() === 1, 'kitchen screen: the GRAB order with its number');
  for (let i = 0; i < 2 && !(await kt.innerText()).includes('Waiting for the'); i++) { await kt.locator('[data-test=kds-go]').click(); await pos.waitForTimeout(900); }
  ok((await kt.innerText()).includes('Waiting for the') && (await kt.locator('[data-test=kds-go]').innerText()).includes('Rider picked up'), 'kitchen: "Ready for rider", then waiting for the rider');
  await shot(pos, 'dp-8e-kitchen');
  await pos.goto(W + '/pos'); await pos.waitForSelector('.tile'); await pos.waitForTimeout(1800);
  ok(await pos.locator('[data-test=riders]').count() === 1, 'the till shows Riders');
  await pos.locator('[data-test=riders]').click(); await pos.waitForTimeout(500);
  ok((await pos.locator('[data-test=riders-list]').innerText()).includes(orderNo), 'Riders lists the GRAB order, waiting for the rider');
  await shot(pos, 'dp-8f-riders');
  await pos.locator('[data-test=riders-list] .sold-row', { hasText: orderNo }).locator('[data-test=rider-picked]').click(); await pos.waitForTimeout(900);
  ok((await call('GET', `/sales/${saleId}`)).kitchenStatus === 'COMPLETED', 'Picked up at the till: done on the kitchen screen');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);

  // sold out for delivery partners: kept for walk-in customers
  await pos.locator('[data-test=partner-soldout]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=soldout-search]').fill('Mineral'); await pos.waitForTimeout(300);
  await pos.locator('[data-test=soldout-on]').first().click(); await pos.waitForTimeout(900);
  ok((await pos.locator('[data-test=soldout-list]').innerText()).includes('Mineral Water'), 'Mineral Water marked sold out for delivery partners');
  await shot(pos, 'dp-8g-soldout');
  await pos.keyboard.press('Escape'); await pos.waitForTimeout(300);
  await search.fill('Mineral'); await pos.waitForTimeout(400);
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=partner-pick]', { hasText: 'GRAB' }).click();
  await pos.locator('[data-test=partner-no]').fill(orderNo + 'B');
  await pos.locator('[data-test=partner-ok]').click(); await pos.waitForTimeout(900);
  const outTile = pos.locator('[data-test=tile-partner-out]', { hasText: 'Mineral Water' }).first();
  ok(await outTile.count() === 1 && (await outTile.innerText()).includes('Not for delivery'), 'GRAB order: the tile says "Not for delivery"');
  await outTile.click(); await pos.waitForTimeout(500);
  ok(await toast('sold out for delivery partners') && !(await lineText()).includes('Mineral Water'), 'it cannot be added to the GRAB order');
  await shot(pos, 'dp-8h-not-for-delivery');
  await pos.locator('[data-test=ot-delivery]').click(); await pos.waitForTimeout(400);
  await pos.getByRole('button', { name: 'Walk-in sale' }).click(); await pos.waitForTimeout(400);
  await pos.locator('[data-test=partner-soldout]').click(); await pos.waitForTimeout(300);
  await pos.locator('[data-test=soldout-list] .sold-row', { hasText: 'Mineral Water' }).locator('[data-test=soldout-off]').click(); await pos.waitForTimeout(900);
  ok((await call('GET', `/products/partner-sold-out?storeId=${pp01.id}`)).every((x) => x.id !== water.id), 'back on delivery orders');
  await pos.keyboard.press('Escape');

  // ── Admin: the sale, the sales list, the report
  const list = await call('GET', `/sales?partnerId=${grab.id}&limit=5`);
  const sale = list.data.find((s) => s.partnerOrderNo === orderNo);
  ok(!!sale && sale.orderType === 'DELIVERY', `sale saved as a GRAB delivery (${sale?.receiptNo})`);
  const full = sale ? await call('GET', `/sales/${sale.id}`) : null;
  ok(full?.payments?.[0]?.method === 'DELIVERY_PARTNER', 'payment: paid by partner (no cash in the drawer)');
  await adm.goto(W + '/sales'); await adm.waitForTimeout(900);
  await adm.locator('[data-test=partner-filter]').click(); await adm.locator('.p-select-option', { hasText: 'GRAB' }).click(); await adm.waitForTimeout(900);
  ok((await adm.locator('[data-test=sale-partner]').first().innerText()).includes(orderNo), 'sales list: GRAB filter shows the order number');
  await shot(adm, 'dp-9-sales-list');
  await adm.goto(W + '/reports'); await adm.waitForTimeout(2500);
  const rep = adm.locator('[data-test=partners-report]');
  ok(await rep.count() === 1 && (await rep.innerText()).includes('GRAB'), 'Reports: Delivery partners card with GRAB');
  ok(await rep.count() === 1 && (await rep.innerText()).includes('Net due') && (await rep.innerText()).includes('Commission'), 'partners report has Commission and Net due');
  if (await rep.count()) { await rep.scrollIntoViewIfNeeded(); await shot(adm, 'dp-10-report'); }

  // settlement: GRAB's commission, its balance, a payout recorded and deleted
  const balOf = async () => (await call('GET', '/delivery-partners/balances')).find((b) => b.partnerId === grab.id);
  const b0 = await balOf();
  await adm.goto(W + '/delivery-partners'); await adm.waitForTimeout(900);
  ok(await adm.locator('[data-test=partners-due]').count() === 1, 'partners page: total still owed by the partners');
  const gcard = adm.locator('[data-test=partner-card]', { hasText: 'GRAB' }).first();
  ok((await gcard.locator('[data-test=partner-balance]').innerText()).includes('Balance due'), 'GRAB card shows its balance due');
  await gcard.locator('[data-test=partner-edit]').click(); await adm.waitForTimeout(400);
  const comm = adm.locator('#p-comm');
  await comm.click(); await comm.press('Control+a'); await comm.pressSequentially('20'); await comm.press('Tab');
  await shot(adm, 'dp-11-commission');
  await adm.locator('[data-test=partner-save]').click(); await adm.waitForTimeout(1200);
  ok((await gcard.innerText()).includes('commission 20%') && (await balOf()).commissionPercent === 20, 'commission set to 20% from the edit window');
  // orders made before commissions existed (no % saved on them) follow the partner's current %
  const bc = await balOf();
  ok(Math.abs(bc.netDue - (bc.owed - bc.commission)) < 0.011 && Math.abs(bc.balance - (bc.netDue - bc.paid)) < 0.011, `GRAB balance: owes ${bc.owed} − commission ${bc.commission} − paid ${bc.paid} = ${bc.balance}`);
  await gcard.locator('[data-test=partner-payouts]').click(); await adm.waitForTimeout(800);
  ok(await adm.locator('[data-test=payout-summary]').count() === 1, 'payouts window shows owes / commission / paid / balance');
  const ref = 'E2E-' + Date.now().toString().slice(-6);
  const amt = adm.locator('#po-amount');
  await amt.click(); await amt.press('Control+a'); await amt.pressSequentially('1'); await amt.press('Tab');
  await adm.locator('[data-test=payout-ref]').fill(ref);
  await adm.locator('[data-test=payout-save]').click(); await adm.waitForTimeout(1200);
  const b1 = await balOf();
  ok((await adm.locator('[data-test=payout-list]').innerText()).includes(ref) && Math.abs(b1.paid - bc.paid - 1) < 0.001 && Math.abs(b1.balance - (bc.balance - 1)) < 0.001,
    `payout of $1.00 recorded (ref ${ref}): balance ${bc.balance} → ${b1.balance}`);
  await shot(adm, 'dp-12-payouts');
  await adm.locator('[data-test=payout-list] tr', { hasText: ref }).locator('[data-test=payout-delete]').click(); await adm.waitForTimeout(1200);
  ok(!(await adm.locator('.p-dialog').innerText()).includes(ref) && (await balOf()).paid === b0.paid, 'payout deleted: balance back');
  await adm.keyboard.press('Escape');
  const mob = await newPage(390, 844); await login(mob, 'admin@pos.local');
  await mob.goto(W + '/delivery-partners'); await mob.waitForTimeout(900);
  ok(await mob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'partners page fits a phone (no sideways scroll)');
  await shot(mob, 'dp-13-phone');

  // clean up: the promotion, void the test sale, NHAM24 back to the walk-in price
  await call('DELETE', `/promotions/${promo.id}`);
  await call('PUT', '/products/partner-sold-out', { storeId: pp01.id, productId: water.id, soldOut: false });
  await call('PATCH', `/delivery-partners/${grab.id}`, { commissionPercent: b0.commissionPercent });
  if (sale) await call('POST', `/sales/${sale.id}/void`, { reason: 'partner e2e test' });
  await call('PUT', `/store-groups/products/${water.id}`, { groups: [{ groupId: dpp.id, price: dppStart }] });

  ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();
