<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Cashier checkout screen.
 * - Barcode scanners type the code + Enter into the search box ("3*code" = quantity 3).
 * - Works offline: products come from the local catalogue, prices are calculated on the
 *   device with the same rules as the server, and sales wait in a queue until online.
 */
import { localName } from '@/i18n';
import { categoryColor } from '@/utils/colors';
import LangSwitch from '@/components/LangSwitch.vue';
import TouchKeyboard from '@/components/TouchKeyboard.vue';
import NumPad from '@/components/NumPad.vue';
import KeyboardToggle from '@/components/KeyboardToggle.vue';
import { BIG_ZOOM, useBigMode } from '@/composables/useBigMode';
import { useTouchKeyboard } from '@/composables/useTouchKeyboard';
import QRCode from 'qrcode';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api/client';
import PosPayment, { type PayLine, type WalletCardInfo } from '@/components/pos/PosPayment.vue';
import { formatKhr, splitChange, usdToKhrUp, type ChangeMode } from '@shared/cash';
import PosOptions, { type ChosenOption, type OptionGroup } from '@/components/pos/PosOptions.vue';
import { groupsForProduct, partnerOptions } from '@/pos/options';
import { optionsText } from '@/utils/modifiers';
import PosReceipt from '@/components/pos/PosReceipt.vue';
import { printElement } from '@/utils/print';
import KitchenTicket from '@/components/pos/KitchenTicket.vue';
import { printSlips, networkPrinters, tillPrintApp, resetTillPrintApp, type Slip, type NetPrinter, type TillPrintApp } from '@/pos/printing';
import ManagerApproval from '@/components/ManagerApproval.vue';
import RegisterReport from '@/components/RegisterReport.vue';
import { useNotify } from '@/composables/useNotify';
import { useCatalog, type CatalogItem } from '@/pos/catalog';
import { isNetworkError, online } from '@/pos/network';
import { PricingError, priceCart, pointsValue } from '@/pos/pricing';
import { applyPromotions, promosForMember, type PromoRule } from '@shared/promotions';
import { couponForLines, type CouponRule } from '@shared/coupons';
import { enqueue, loadQueue, queue, removeFromQueue, reportNow, retryQueued, syncingQueue, syncQueue } from '@/pos/queue';
import { nextOfflineSeq, offlineReceiptNo, tillCode, tillId } from '@/pos/till';
import { AUTO_LOCK_MINUTES, forgetTill, setUpTill, tillSetup } from '@/pos/tillSetup';
import { uuid } from '@/pos/uuid';
import { findPartnerOrder, forgetPartnerOrder, localPartnerOrder, rememberPartnerOrder } from '@/pos/partnerOrders';
import { displayChannel, openDisplayWindow, slidesKey, type DisplayState, type PaymentProgress } from '@/pos/display';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import { cardShort, dateTime, humanize, money, orderTypeLabel, qty } from '@/utils/format';

const app = useApp();
const auth = useAuth();
const router = useRouter();
const notify = useNotify();

const store = computed(() => app.currentStore);
const cur = computed(() => store.value?.currency ?? 'USD');
const m = (v: number | string) => money(v, cur.value);
const catalog = useCatalog(app.currentStoreId!);

// ───────────── Cart (kept in localStorage so a reload does not lose it) ─────────────
interface Line { productId: string; categoryId?: string | null; name: string; nameKm?: string | null; sku: string; unit: string; price: string; taxable: boolean; trackStock: boolean; quantity: number; discount: number; modifiers?: ChosenOption[]; note?: string; /** the member pays for this line with points */ payWithPoints?: boolean }
interface Cart {
  clientRef: string;
  startedAt: string;
  lines: Line[];
  /** typeId / typeCode: the member type (STAFF, ISI…) when it is switched on; member-type promotions follow it */
  customer: { id: string; name: string; code: string; phone: string | null; points: number; typeId?: string | null; typeCode?: string | null; walletBalance?: number } | null;
  wallet?: WalletCardInfo | null;
  coupon?: (CouponRule & { code: string }) | null;
  voucher?: { code: string; balance: string } | null;
  orderType?: 'TAKEAWAY' | 'DINE_IN' | 'PICKUP';
  tableNo?: string;
  onlineOrderId?: string | null;
  redeemPoints: number;
  discount: number;
  discountPercent: number;
  note: string;
  /** Manager approval for a discount above the cashier limit */
  approval?: { id: string; manager: string; percent: number } | null;
  /** On hold: when and by whom (shown in the held list) */
  heldAt?: string | null;
  heldBy?: string | null;
  /** Delivery partner order (Grab, foodpanda...): priced with the partner's prices, paid by the partner */
  partner?: { id: string; code: string; name: string } | null;
  partnerOrderNo?: string;
  /** What the order tickets already printed on Pay showed (stores that print them before payment): printed again only when the order changes */
  kitchenSent?: string | null;
  kitchenSends?: number;
  /** Stores with the Send order button: what the kitchen already has, per line (product + options + note) → quantity */
  kitchenSentItems?: Record<string, { quantity: number; item: KItem }> | null;
}
type KItem = { productId: string; categoryId?: string | null; name: string; nameKm?: string | null; quantity: number; modifiers?: ChosenOption[]; note?: string };
const CART_KEY = `pos.cart:${app.currentStoreId}`;
const HELD_KEY = `pos.held:${app.currentStoreId}`;
const newCart = (): Cart => ({ clientRef: uuid(), startedAt: new Date().toISOString(), lines: [], customer: null, wallet: null, coupon: null, voucher: null, orderType: 'TAKEAWAY', tableNo: '', redeemPoints: 0, discount: 0, discountPercent: 0, note: '', onlineOrderId: null, approval: null, heldAt: null, heldBy: null, partner: null, partnerOrderNo: '', kitchenSent: null, kitchenSends: 0, kitchenSentItems: null });
// Every key of a cart is listed above with its empty value: Object.assign(cart, newCart()) only resets the keys it lists.
const readJson = <T,>(k: string, d: T): T => {
  try { return JSON.parse(localStorage.getItem(k) ?? '') ?? d; } catch { return d; }
};
const cart = reactive<Cart>(readJson(CART_KEY, newCart()));
const held = ref<Cart[]>(readJson(HELD_KEY, []));
watch(cart, (c) => localStorage.setItem(CART_KEY, JSON.stringify(c)), { deep: true });
/** The cart is the online order's only while it holds its items: emptied, it is a normal sale again. */
function unlinkOnline() {
  cart.onlineOrderId = null;
  if (cart.note?.startsWith('Online ·')) cart.note = '';
}
// emptied, an online order's cart starts afresh: its member, points, note and table do not carry over to the next sale
watch(() => cart.lines.length, (n) => { if (!n && cart.onlineOrderId) Object.assign(cart, newCart()); });
watch(held, (h) => localStorage.setItem(HELD_KEY, JSON.stringify(h)), { deep: true });

// ───────────── Drink options ─────────────
const optionGroups = ref<OptionGroup[]>(readJson('pos.modifiers', []));
const optProduct = ref<CatalogItem | null>(null);
const optDlg = ref(false);
const optGroupsFor = computed(() => groupsForProduct(optionGroups.value, optProduct.value?.modifierGroupIds, optProduct.value?.optionPrices));
function onOptionsChosen(e: { modifiers: ChosenOption[]; quantity: number; note: string }) {
  if (optProduct.value) pushLine(optProduct.value, e.quantity, e.modifiers, e.note);
  focusSearch();
}
const sameOptions = (a?: ChosenOption[], b?: ChosenOption[]) => (a ?? []).map((x) => x.id).join() === (b ?? []).map((x) => x.id).join();

// ───────────── Delivery partner orders (Grab, foodpanda...) ─────────────
/** The partners this store takes orders from: turned on, and the store sells on them */
const activePartners = computed(() => catalog.partners.value.filter((p) => p.isActive && p.available !== false));
/** The partner does not sell this product in this store's group */
const notOnPartner = (p: CatalogItem, partnerId = cart.partner?.id) => !!partnerId && !!p.partnerUnlisted?.includes(partnerId);
/**
 * The product as this cart sells it (the server's rule). Partner order: DP-P's price and size / option prices (the
 * same for every partner and store). A product without one, and every other sale (BROWN App and online orders too):
 * the store's walk-in price (its price group, ALL-P, normal price).
 */
function forPartner(p: CatalogItem, partnerId = cart.partner?.id): CatalogItem {
  const pp = partnerId ? p.partnerPrice : null;
  if (!pp) return p;
  return { ...p, price: pp.price ?? p.price, optionPrices: partnerOptions(p.optionPrices, pp.optionPrices) };
}
/** An option's price for the product (its own row, else the option's normal price; kept as it was when not offered) */
function optionPriceFor(item: CatalogItem, o: ChosenOption) {
  const rows = item.optionPrices ?? [];
  const own = rows.find((r) => r.optionId === o.id);
  if (own) return Number(own.price);
  const g = optionGroups.value.find((x) => x.options.some((y) => y.id === o.id));
  if (g?.type === 'MODIFIER') return 0;
  if (!g || rows.some((r) => r.groupId === g.id)) return Number(o.price);
  return Number(g.options.find((y) => y.id === o.id)!.priceDelta);
}
/** Prices every line again: after choosing or removing a partner, or changing dine-in / take-away */
function repriceCart() {
  for (const l of cart.lines) {
    const p = catalog.items.value.find((x) => x.id === l.productId);
    if (!p) continue;
    const item = forPartner(p);
    l.modifiers = (l.modifiers ?? []).map((o) => ({ ...o, price: optionPriceFor(item, o).toFixed(2) }));
    l.price = (Number(item.price) + l.modifiers.reduce((s, o) => s + Number(o.price), 0)).toFixed(2);
  }
}
const partnerDlg = ref(false);

// Sold out for delivery partners (kept for walk-in customers): any staff member switches it, for this store
const soldDlg = ref(false);
const soldSearch = ref('');
const soldBusy = ref<string | null>(null);
const partnerSoldOut = computed(() => catalog.items.value.filter((x) => x.partnerSoldOut && x.isActive));
const soldMatches = computed(() => {
  const q = soldSearch.value.trim().toLowerCase();
  if (!q) return [];
  return catalog.items.value.filter((x) => x.isActive && !x.partnerSoldOut && (x.name.toLowerCase().includes(q) || x.sku.toLowerCase().includes(q) || (x.nameKm ?? '').includes(q))).slice(0, 8);
});
async function setPartnerSoldOut(p: CatalogItem, soldOut: boolean) {
  soldBusy.value = p.id;
  try {
    await api.put('/products/partner-sold-out', { storeId: app.currentStoreId, productId: p.id, soldOut });
    await catalog.setPartnerSoldOut(p.id, soldOut);
    notify.success(soldOut ? `${p.name}: sold out for delivery partners` : `${p.name}: back on delivery orders`, soldOut ? 'Walk-in customers can still buy it.' : '');
    if (soldOut) soldSearch.value = '';
  } catch (e) { notify.error(e); } finally { soldBusy.value = null; }
}

// Riders: delivery partner orders on the kitchen screen. Ready = waiting for the rider; picked up = done.
const riderOrders = ref<any[]>([]);
const ridersDlg = ref(false);
const ridersWaiting = computed(() => riderOrders.value.filter((o) => o.kitchenStatus === 'READY').length);
let ridersTimer: ReturnType<typeof setInterval> | undefined;
async function loadRiders() {
  if (!online.value || !(store.value as any)?.hasKitchen || !activePartners.value.length) { riderOrders.value = []; return; }
  try {
    const r = await api.get<{ orders: any[] }>('/kitchen/orders', { storeId: app.currentStoreId });
    riderOrders.value = r.orders.filter((o) => o.partner && ['NEW', 'PREPARING', 'READY'].includes(o.kitchenStatus));
  } catch { /* the kitchen list is a help, not a must */ }
}
async function riderPickedUp(o: any) {
  try {
    await api.post(`/kitchen/orders/${o.id}/status`, { status: 'COMPLETED' });
    notify.success(`${o.partner.code} #${o.partnerOrderNo} picked up`);
    await loadRiders();
  } catch (e) { notify.error(e); }
}
const riderWait = (o: any) => Math.max(0, Math.floor((Date.now() - new Date(o.readyAt ?? o.createdAt).getTime()) / 60000));

// Find a sale: by receipt number or by the delivery partner's order number (a partner complaint gives theirs)
const findDlg = ref(false);
const findText = ref('');
const findRows = ref<any[] | null>(null);
const finding = ref(false);
function openFind() {
  findText.value = '';
  findRows.value = null;
  findDlg.value = true;
}
async function doFind() {
  const text = findText.value.trim();
  if (!text) return;
  finding.value = true;
  try {
    const page = await api.get<{ data: any[] }>('/sales', { storeId: app.currentStoreId, search: text, limit: 20 });
    findRows.value = page.data;
    if (page.data.length === 1) openFound(page.data[0]);
  } catch (e) { notify.error(e); } finally { finding.value = false; }
}
function openFound(s: any) {
  findDlg.value = false;
  router.push({ path: '/sales', query: { receipt: s.receiptNo } });
}
const partnerPick = ref<string | null>(null);
const partnerNo = ref('');
const partnerNoInput = ref<any>(null);
function openPartner() {
  if (!activePartners.value.length) return notify.error('No delivery partners: add them in the admin portal (Delivery partners)');
  if (cart.onlineOrderId) return notify.error('An online order cannot be a delivery partner order');
  partnerPick.value = cart.partner?.id ?? (activePartners.value.length === 1 ? activePartners.value[0].id : null);
  partnerNo.value = cart.partnerOrderNo ?? '';
  partnerDlg.value = true;
  nextTick(() => partnerNoInput.value?.$el?.focus?.());
}
const checkingPartnerNo = ref(false);
async function confirmPartner() {
  const p = activePartners.value.find((x) => x.id === partnerPick.value);
  if (!p) return notify.error('Choose the delivery partner');
  const no = partnerNo.value.trim();
  if (!no) return notify.error(`Type the ${p.code} order number`);
  const kept = cart.lines.filter((l) => catalog.items.value.find((x) => x.id === l.productId)?.partnerSoldOut).map((l) => l.name);
  if (kept.length) return notify.error(`Sold out for delivery partners: ${[...new Set(kept)].join(', ')}. Remove them from the cart first.`);
  const off = cart.lines.filter((l) => { const x = catalog.items.value.find((y) => y.id === l.productId); return x && notOnPartner(x, p.id); }).map((l) => l.name);
  if (off.length) return notify.error(`Not sold on ${p.code}: ${[...new Set(off)].join(', ')}. Remove them from the cart first.`);
  // the same partner order must not be rung up twice (offline too: this till's own sales are checked)
  if (!(cart.partner?.id === p.id && (cart.partnerOrderNo ?? '').trim().toLowerCase() === no.toLowerCase())) {
    checkingPartnerNo.value = true;
    const dup = await findPartnerOrder(p.id, no, app.currentStoreId ?? undefined).finally(() => (checkingPartnerNo.value = false));
    if (dup) return notify.error(`${p.code} order ${no} is already rung up (receipt ${dup}). Check the number in the ${p.name} app.`);
  }
  const changed = cart.partner?.id !== p.id;
  cart.partner = { id: p.id, code: p.code, name: p.name };
  cart.partnerOrderNo = no.slice(0, 40);
  if (cart.orderType === 'DINE_IN') cart.orderType = 'TAKEAWAY';
  cart.tableNo = '';
  // the partner sets the price: no promotions, coupons or member points on its orders
  if (cart.customer || cart.coupon || cart.redeemPoints) {
    cart.customer = null; cart.wallet = null; cart.coupon = null; cart.redeemPoints = 0;
    cart.lines.forEach((l) => (l.payWithPoints = false));
    notify.success(`${p.code} order`, 'Member, coupon and points removed: no promotions or points on delivery orders');
  }
  if (changed) repriceCart();
  partnerDlg.value = false;
}
/** Delivery partner orders take no member, points or coupon. True (with a message) when the cart is one. */
function partnerNoLoyalty() {
  if (!cart.partner) return false;
  notify.error(`No member, points or coupons on a ${cart.partner.code} order`);
  return true;
}
/** Back to a walk-in sale: walk-in prices again */
function clearPartner() {
  if (!cart.partner) return;
  cart.partner = null;
  cart.partnerOrderNo = '';
  repriceCart();
}

function addProduct(p0: CatalogItem, quantity = 1) {
  if (cart.partner && notOnPartner(p0)) return notify.error(`${p0.name} is not sold on ${cart.partner.code}`);
  if (cart.partner && p0.partnerSoldOut) return notify.error(`${p0.name} is sold out for delivery partners: kept for walk-in customers`);
  const p = forPartner(p0);
  if (p.modifierGroupIds?.length && optionGroups.value.length) {
    optProduct.value = p;
    optDlg.value = true;
    return;
  }
  pushLine(p, quantity);
}
function pushLine(p: CatalogItem, quantity: number, modifiers: ChosenOption[] = [], note = '') {
  const extra = modifiers.reduce((s, o) => s + Number(o.price), 0);
  const line = cart.lines.find((l) => l.productId === p.id && !l.discount && sameOptions(l.modifiers, modifiers) && (l.note ?? '') === note);
  if (line) line.quantity = round3(line.quantity + quantity);
  else cart.lines.push({
    productId: p.id, categoryId: p.categoryId, name: p.name, nameKm: (p as any).nameKm ?? null, sku: p.sku, unit: p.unit, price: (Number(p.price) + extra).toFixed(2),
    taxable: p.taxable, trackStock: p.trackStock, quantity, discount: 0, modifiers, note,
  });
  if (p.trackStock && Number(p.stock) - (line?.quantity ?? quantity) < 0) notify.error(`Low stock: ${p.name} shows ${qty(p.stock)} left`);
  selected.value = line ? cart.lines.indexOf(line) : cart.lines.length - 1;
}
const round3 = (n: number) => Math.round(n * 1000) / 1000;
function changeQty(i: number, d: number) {
  const l = cart.lines[i];
  l.quantity = round3(Math.max(0, l.quantity + d));
  if (l.quantity === 0) cart.lines.splice(i, 1);
}
function clearCart() {
  Object.assign(cart, newCart());
  search.value = '';
  focusSearch();
}

// ───────────── Promotions (same engine file as the server) ─────────────
const promoData = ref<{ timeZone: string; promotions: PromoRule[] }>(readJson(`pos.promos:${app.currentStoreId}`, { timeZone: 'UTC', promotions: [] }));
const now = ref(new Date());
const clock = setInterval(() => (now.value = new Date()), 30_000); // happy hours start and end while the screen is open
// Promotions do not apply to delivery partner orders (the partner sets the price); same rule as the server.
const promos = computed(() =>
  applyPromotions(
    cart.lines.map((l) => ({ productId: l.productId, categoryId: l.categoryId ?? null, price: l.price, quantity: l.quantity })),
    cart.partner ? [] : promosForMember(promoData.value.promotions, cart.customer?.typeId),
    app.currentStoreId!,
    now.value,
    promoData.value.timeZone,
  ),
);
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Total line discount = promotion + manual discount (never more than the line). */
const lineDiscount = (l: Line, i: number) => {
  const gross = r2(Number(l.price) * l.quantity);
  const promo = promos.value[i]?.discount ?? 0;
  return r2(promo + Math.min(l.discount || 0, r2(gross - promo)));
};

// ───────────── Totals (same maths as the server) ─────────────
const taxRate = computed(() => Number(store.value?.taxRate ?? 0));
/** Coupon on the lines after line discounts and promotions; a coupon for some products / categories counts only those (same file as the server). */
const coupon = computed(() => {
  if (!cart.coupon || !cart.lines.length) return { discount: 0, error: '' };
  const r = couponForLines(cart.coupon, cart.lines.map((l, i) => ({ productId: l.productId, categoryId: l.categoryId ?? null, net: r2(r2(Number(l.price) * l.quantity) - lineDiscount(l, i)) })));
  return { discount: r.discount, error: r.error ?? '' };
});
const priced = computed(() => {
  if (!cart.lines.length) return { totals: null, error: '' };
  try {
    return {
      totals: priceCart(cart.lines.map((l, i) => ({ price: l.price, quantity: l.quantity, discount: lineDiscount(l, i), taxable: l.taxable })), taxRate.value, {
        amount: r2((cart.discount || 0) + coupon.value.discount) || undefined,
        percent: cart.discountPercent || undefined,
      }),
      error: '',
    };
  } catch (e) {
    return { totals: null, error: e instanceof PricingError ? e.message : String(e) };
  }
});
const totals = computed(() => priced.value.totals);

// ───────────── Cashier controls: discount limit ─────────────
/** Manual discount as % of the sale after promotions (coupons and points do not count), like the server. */
const manualAmount = computed(() => {
  const t = totals.value;
  if (!t) return 0;
  const promo = cart.lines.reduce((s, _l, i) => s + (promos.value[i]?.discount ?? 0), 0);
  return Math.max(0, Math.round((Number(t.discountTotal) - promo - coupon.value.discount) * 100) / 100);
});
const manualPercent = computed(() => {
  const t = totals.value;
  if (!t) return 0;
  const promo = cart.lines.reduce((s, _l, i) => s + (promos.value[i]?.discount ?? 0), 0);
  const base = Number(t.subtotal) - promo;
  return base > 0 && manualAmount.value > 0.004 ? Math.round((manualAmount.value / base) * 10000) / 100 : 0;
});
const discountLimit = computed(() => Number((store.value as any)?.cashierMaxDiscountPercent ?? 100));
const needsDiscountPin = computed(() => auth.role === 'CASHIER' && manualPercent.value > discountLimit.value);
const approvalDlg = ref(false);
function onApproved(a: { approvalId: string; manager: string; percent?: number }) {
  cart.approval = { id: a.approvalId, manager: a.manager, percent: a.percent ?? manualPercent.value };
  notify.success(`Approved by ${a.manager}`, `Discount ${cart.approval.percent}%`);
  openPay();
}
const loyalty = ref<{ earnRate: number; pointValue: number }>(readJson('pos.loyalty', { earnRate: 1, pointValue: 0.01 }));
/** A line's loyalty points: its size's row, else the product's "every size" row (BROWN get_point / spend_point) */
function linePoints(l: Line): { earn: number; redeem: number } | null {
  const rows: { size: string; earn: number; redeem: number }[] = (catalog.items.value.find((x) => x.id === l.productId) as any)?.points ?? [];
  const size = l.modifiers?.find((o) => o.type === 'SIZE')?.option ?? '';
  return rows.find((r) => r.size === size) ?? rows.find((r) => r.size === '') ?? null;
}
/** Points the lines paid with points cost, and their value taken off the bill */
const itemPoints = computed(() => {
  let points = 0; let value = 0;
  cart.lines.forEach((l, i) => {
    if (!l.payWithPoints) return;
    points += (linePoints(l)?.redeem ?? 0) * l.quantity;
    value += Number(totals.value?.lines[i]?.total ?? 0);
  });
  return { points, value: r2(value) };
});
/** Can this line be paid with points? (a member, online, not a partner order, whole items, the product has redeem points) */
const canPayWithPoints = (l: Line) => !!cart.customer && online.value && !cart.partner && Number.isInteger(l.quantity) && !!linePoints(l)?.redeem;
/** Points left on the member after the lines already paid with points */
const pointsLeft = computed(() => (cart.customer ? cart.customer.points - itemPoints.value.points : 0));
function togglePayWithPoints(l: Line) {
  if (!l.payWithPoints && (linePoints(l)?.redeem ?? 0) * l.quantity > pointsLeft.value) {
    notify.warn('Not enough points', `${cart.customer?.name} has ${pointsLeft.value} points left`);
    return;
  }
  l.payWithPoints = !l.payWithPoints;
  cart.redeemPoints = Math.min(cart.redeemPoints, maxRedeem.value);
}
const pointsDiscount = computed(() => r2((cart.customer && cart.redeemPoints ? pointsValue(cart.redeemPoints, loyalty.value.pointValue) : 0) + (cart.customer ? itemPoints.value.value : 0)));
const amountDue = computed(() => Math.round(((totals.value?.total ?? 0) - pointsDiscount.value) * 100) / 100);
const maxRedeem = computed(() => {
  if (!cart.customer || !totals.value) return 0;
  return Math.max(0, Math.min(pointsLeft.value, Math.floor((totals.value.total - itemPoints.value.value) / loyalty.value.pointValue)));
});
const itemCount = computed(() => cart.lines.reduce((s, l) => s + (l.unit === 'pcs' ? l.quantity : 1), 0));

// ───────────── Product search / scanning ─────────────
const search = ref('');
const category = ref<string | null>(null);
/** Pictures that did not load (offline, broken link): those tiles show initials instead. */
const badImg = reactive(new Set<string>());
const categories = ref<{ id: string; name: string; nameKm?: string | null; parentId?: string | null; imageUrl?: string | null; activeImageUrl?: string | null }[]>(readJson('pos.categories', []));
/** Tab icons that did not load (offline, broken link): those tabs show the name only */
const badIcons = reactive(new Set<string>());
/** The tab's icon: the selected icon while it is chosen, else the normal one */
const tabIcon = (c: { imageUrl?: string | null; activeImageUrl?: string | null }, on: boolean) => {
  const url = (on && c.activeImageUrl) || c.imageUrl || null;
  return url && !badIcons.has(url) ? url : null;
};
/** A category under the chosen group (BROWN: group Beverages > category Hot Coffee) */
const subCategory = ref<string | null>(null);
const usedCats = computed(() => new Set(catalog.items.value.map((p) => p.categoryId).filter(Boolean)));
const childrenOf = (id: string) => categories.value.filter((k) => k.parentId === id);
/** First row: groups and stand-alone categories that have products */
const topCats = computed(() => categories.value.filter((c) => !c.parentId || !categories.value.some((x) => x.id === c.parentId))
  .filter((c) => usedCats.value.has(c.id) || childrenOf(c.id).some((k) => usedCats.value.has(k.id))));
/** Second row: the chosen group's categories */
const subCats = computed(() => (category.value ? childrenOf(category.value).filter((k) => usedCats.value.has(k.id)) : []));
const filterIds = computed(() => (subCategory.value ? [subCategory.value] : category.value ? [category.value, ...childrenOf(category.value).map((k) => k.id)] : null));
function pickCategory(id: string | null) {
  category.value = id && category.value !== id ? id : null;
  subCategory.value = null;
}
const searchEl = ref<HTMLInputElement | null>(null);
// on a partner order, the products the partner does not sell here are hidden
const results = computed(() => {
  const r = catalog.search(search.value, filterIds.value, cart.partner ? 120 : 60);
  return cart.partner ? r.filter((p) => !notOnPartner(p)).slice(0, 60) : r;
});

// ───────────── Sizes of one drink: one tile with a size picker ─────────────
const SIZE_ORDER: Record<string, number> = { small: 1, medium: 2, large: 3 };
const sizeRank = (p: CatalogItem) => SIZE_ORDER[(p.sizeName ?? '').toLowerCase()] ?? 9;
/** Every size sold here, by base code (hidden ones for this delivery partner left out) */
const sizesByBase = computed(() => {
  const map = new Map<string, CatalogItem[]>();
  for (const p of catalog.items.value) {
    if (!p.baseCode || !p.isActive || notOnPartner(p)) continue;
    const list = map.get(p.baseCode);
    if (list) list.push(p); else map.set(p.baseCode, [p]);
  }
  for (const list of map.values()) list.sort((a, b) => sizeRank(a) - sizeRank(b) || a.sku.localeCompare(b.sku));
  return map;
});
type Tile = { key: string; p: CatalogItem; sizes: CatalogItem[] };
/** The product tiles: the sizes of one drink become one tile, where the first of them is found */
const tiles = computed<Tile[]>(() => {
  const out: Tile[] = [];
  const seen = new Set<string>();
  for (const p of results.value) {
    const sizes = p.baseCode ? sizesByBase.value.get(p.baseCode) ?? [p] : [p];
    if (sizes.length < 2) { out.push({ key: p.id, p, sizes: [p] }); continue; }
    if (seen.has(p.baseCode!)) continue;
    seen.add(p.baseCode!);
    out.push({ key: 'base:' + p.baseCode, p: sizes[0], sizes });
  }
  return out;
});
const tilePrice = (p: CatalogItem) => Number(cart.partner ? forPartner(p).price : p.price);
/** The tile's name: the drink's name without its size (Khmer screen: the Khmer name) */
const tileName = (t: Tile) => localName({ name: t.p.baseName || t.p.name, nameKm: (t.p as any).nameKm });
function tilePriceText(t: Tile) {
  if (t.sizes.length < 2) return m(tilePrice(t.p));
  const prices = t.sizes.filter((s) => !(cart.partner && s.partnerSoldOut)).map(tilePrice);
  if (!prices.length) return 'Not for delivery';
  const lo = Math.min(...prices), hi = Math.max(...prices);
  return lo === hi ? m(lo) : `${m(lo)} – ${m(hi)}`;
}
const sizeDlg = ref(false);
const sizeTile = ref<Tile | null>(null);
function tapTile(t: Tile) {
  if (t.sizes.length < 2) { addProduct(t.p); focusSearch(); return; }
  sizeTile.value = t;
  sizeDlg.value = true;
}
function pickSize(p: CatalogItem) {
  sizeDlg.value = false;
  addProduct(p);
  focusSearch();
}
const selected = ref(-1);
const focusSearch = () => nextTick(() => searchEl.value?.focus());
// On-screen keyboard for tills without a keyboard: types into the search box
const touch = useTouchKeyboard();

// ───────────── Takeaway / Dine-in (café stores) ─────────────
const tableDlg = ref(false);
const tableText = ref('');
const tableInput = ref<HTMLInputElement | null>(null);
/** Which button opened the number pad: a dine-in table, or a takeaway number (both optional) */
const tableFor = ref<'DINE_IN' | 'TAKEAWAY'>('DINE_IN');
/** Takeaway and dine-in both ask for a number at once (tap again to change it; "No number" skips it). */
function setTakeaway() {
  tableFor.value = 'TAKEAWAY';
  tableText.value = cart.orderType === 'TAKEAWAY' ? cart.tableNo ?? '' : '';
  tableDlg.value = true;
  nextTick(() => tableInput.value?.focus());
}
function openTable() {
  tableFor.value = 'DINE_IN';
  tableText.value = cart.orderType === 'DINE_IN' ? cart.tableNo ?? '' : '';
  tableDlg.value = true;
  nextTick(() => tableInput.value?.focus());
}
function tableKey(k: string) {
  if (k === 'back') tableText.value = tableText.value.slice(0, -1);
  else if (k === 'clear') tableText.value = '';
  else if (tableText.value.length < 20) tableText.value += k;
  tableInput.value?.focus();
}
function confirmTable() {
  clearPartner();
  cart.orderType = tableFor.value;
  cart.tableNo = tableText.value.trim();
  tableDlg.value = false;
}
/** The on-screen keyboard shows only when the cashier taps the search box, not after every product tap or scroll. */
const kbOpen = ref(false);
// Big mode: the whole POS (and its pop-up windows) larger, still fitting the screen
const big = useBigMode();
function applyBig(on: boolean) {
  const el = document.documentElement;
  el.classList.toggle('pos-big', on);
  el.style.setProperty('--pos-zoom', on ? String(BIG_ZOOM) : '1');
}
watch(big, applyBig, { immediate: true });
onBeforeUnmount(() => applyBig(false));

// Full screen: hides the browser's tabs and address bar. Esc (or the button again) leaves it.
const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
const fullscreen = ref(!!document.fullscreenElement);
const onFullscreenChange = () => (fullscreen.value = !!document.fullscreenElement);
document.addEventListener('fullscreenchange', onFullscreenChange);
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange));
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    notify.warn('Full screen is not allowed here', 'Press F11 to use the whole screen.');
  }
}

function onSearchEnter() {
  const raw = search.value.trim();
  if (!raw) return payment.value || openPay();
  // "3*8850000001" → quantity 3
  const mult = /^(\d+(?:\.\d+)?)\*(.+)$/.exec(raw);
  const q = mult ? Number(mult[1]) : 1;
  const code = mult ? mult[2] : raw;
  const one = tiles.value.length === 1 ? tiles.value[0] : undefined;
  if (!catalog.findCode(code) && one && one.sizes.length > 1) { tapTile(one); search.value = ''; return; } // the size picker
  const hit = catalog.findCode(code) ?? one?.p;
  if (hit) {
    addProduct(hit, q);
    search.value = '';
  } else if (/^\d{12,19}$/.test(code)) {
    search.value = '';
    scanCode(code); // not a product: wallet card, voucher or coupon?
  } else scanCode(code);
}

/** Not a product: ask the server whether it is a wallet card, gift voucher or coupon. */
async function scanCode(code: string) {
  search.value = '';
  if (!online.value) return notify.error(`"${code}" is not a product. Wallet cards, vouchers and coupons need an internet connection.`);
  try {
    const r = await api.get('/codes/lookup', { code, storeId: app.currentStoreId, customerId: cart.customer?.id });
    if (r.kind === 'wallet') return useWalletCard(r.card);
    if (r.kind === 'member') {
      setCustomer(r.customer);
      const c = r.customer;
      const parts = [`${c.points} points`, ...(c.walletBalance != null ? [`wallet ${m(c.walletBalance)}`] : []), ...(c.type?.isActive ? [c.type.code] : [])];
      return notify.success(`Member ${c.name}`, parts.join(' · '));
    }
    if (r.kind === 'voucher') return useVoucher(r.voucher);
    if (r.kind === 'coupon') {
      if (partnerNoLoyalty()) return;
      cart.coupon = { ...r.coupon, value: r.coupon.value, minSpend: r.coupon.minSpend, maxDiscount: r.coupon.maxDiscount, productIds: r.coupon.productIds ?? [], categoryIds: r.coupon.categoryIds ?? [] };
      notify.success(`Coupon ${r.coupon.code}`, r.coupon.name);
    }
  } catch (e) {
    notify.error(e instanceof ApiError && e.status === 404 ? `Nothing found for "${code}"` : e);
  }
}

// ───────────── Gift vouchers ─────────────
const sellDlg = ref(false);
const sell = reactive({ voucher: null as any, method: 'CASH', reference: '', busy: false });
function useVoucher(v: any) {
  if (v.status === 'INACTIVE') {
    if (!shift.value) { shiftDlg.value = true; return; }
    Object.assign(sell, { voucher: v, method: 'CASH', reference: '', busy: false });
    sellDlg.value = true;
    return;
  }
  if (v.status !== 'ACTIVE') return notify.error(`Voucher ${v.code} is ${v.status.toLowerCase()}`);
  if (v.expired) return notify.error(`Voucher ${v.code} has expired`);
  cart.voucher = { code: v.code, balance: v.balance };
  notify.success(`Voucher ${v.code}`, `${m(v.balance)} to spend. Choose "Voucher" when paying.`);
}
async function doSell() {
  sell.busy = true;
  try {
    const v = await api.post(`/vouchers/${sell.voucher.code}/sell`, { storeId: app.currentStoreId, method: sell.method, reference: sell.reference || undefined });
    sellDlg.value = false;
    notify.success(`Voucher sold: ${m(v.value)}`, `${v.code} is now active`);
    focusSearch();
  } catch (e) { notify.error(e); } finally { sell.busy = false; }
}

// ───────────── Wallet cards ─────────────
function useWalletCard(card: any) {
  if (card.status === 'INACTIVE') return startActivate(card);
  if (card.status !== 'ACTIVE') return notify.error(`Wallet card ${cardShort(card.cardNumber)} is ${card.status.toLowerCase()}`);
  if (partnerNoLoyalty()) return; // the partner pays a delivery order
  attachWallet(card);
  notify.success(`Wallet ${cardShort(card.cardNumber)}`, `${card.customer?.name ?? ''} · balance ${m(card.balance)}`);
}
function attachWallet(card: any) {
  cart.wallet = { cardNumber: card.cardNumber, balance: card.balance, hasPin: card.hasPin, status: card.status, customer: card.customer };
  if (card.customer) cart.customer = { id: card.customer.id, name: card.customer.name, code: card.customer.code, phone: card.customer.phone, points: card.customer.points, ...memberType(card.customer) };
}

// Activate a new card at the till
const actDlg = ref(false);
const act = reactive({ card: null as any, serial: '', name: '', phone: '', pin: '', busy: false });
function startActivate(card: any) {
  Object.assign(act, { card, serial: '', name: '', phone: '', pin: '', busy: false });
  actDlg.value = true;
}
async function doActivate() {
  act.busy = true;
  try {
    const card = await api.post(`/wallet/cards/${act.card.id}/activate`, { serialNumber: act.serial, name: act.name, phone: act.phone || undefined, pin: act.pin || undefined });
    attachWallet(card);
    actDlg.value = false;
    notify.success('Card activated', `${card.customer?.name}. Top it up to use it.`);
    openTopup(card);
  } catch (e) { notify.error(e); } finally { act.busy = false; }
}

// Top up
const topDlg = ref(false);
const top = reactive({ code: '', card: null as any, amount: 10, method: 'CASH', reference: '', clientRef: '', busy: false });
function openTopup(card?: any) {
  if (!online.value) return notify.error('Top-ups need an internet connection');
  if (!shift.value) { shiftDlg.value = true; return; } // the cash goes into this shift's drawer
  Object.assign(top, { code: '', card: card ?? (cart.wallet ? { ...cart.wallet } : null), amount: 10, method: 'CASH', reference: '', clientRef: uuid(), busy: false });
  topField.value = 'amount'; topDlg.value = true;
}
async function findTopupCard() {
  try {
    const c = await api.get('/wallet/cards/lookup', { code: top.code.trim() });
    if (c.status === 'INACTIVE') { topDlg.value = false; return startActivate(c); }
    top.card = c;
  } catch (e) { notify.error(e); }
}
async function doTopup() {
  top.busy = true;
  try {
    const id = top.card.id ?? (await api.get('/wallet/cards/lookup', { code: top.card.cardNumber })).id;
    const r = await api.post(`/wallet/cards/${id}/topup`, { storeId: app.currentStoreId, amount: top.amount, method: top.method, reference: top.reference || undefined, clientRef: top.clientRef });
    if (cart.wallet && cart.wallet.cardNumber === r.card.cardNumber) cart.wallet.balance = r.card.balance;
    topDlg.value = false;
    notify.success(`Topped up ${m(top.amount)}`, `New balance ${m(r.card.balance)}`);
    focusSearch();
  } catch (e) { notify.error(e); } finally { top.busy = false; }
}

// ───────────── Customer & loyalty ─────────────
const custDlg = ref(false);
const custCode = ref('');
const custBusy = ref(false);
const newCust = reactive({ show: false, name: '', phone: '', card: '' });
/** A Cambodian phone number (0… 9-10 digits, or +855…), so a typed or tapped card number is not taken for a phone */
const looksLikePhone = (v: string) => /^(\+?855|0)\d{7,9}$/.test(v.replace(/[\s-]/g, ''));
async function findCustomer() {
  if (!custCode.value.trim()) return;
  custBusy.value = true;
  try {
    const c = await api.get('/customers/lookup', { code: custCode.value.trim() });
    setCustomer(c);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      newCust.show = true;
      const typed = custCode.value.trim();
      // a phone number goes in Phone; anything else (a tapped NFC card, a printed card number) is the member card
      newCust.phone = looksLikePhone(typed) ? typed : '';
      newCust.card = looksLikePhone(typed) ? '' : typed;
    } else notify.error(isNetworkError(e) ? 'Offline: member lookup needs internet' : e);
  } finally {
    custBusy.value = false;
  }
}
async function createCustomer() {
  try {
    setCustomer(await api.post('/customers', { name: newCust.name, phone: newCust.phone || undefined, code: newCust.card.trim() || undefined }));
    newCust.card = '';
  } catch (e) { notify.error(e); }
}
/** The member's type for member-type promotions (a switched-off type counts as none, like on the server) */
const memberType = (c: any) => (c?.type?.isActive ? { typeId: c.type.id as string, typeCode: c.type.code as string } : { typeId: null, typeCode: null });
function setCustomer(c: any) {
  if (partnerNoLoyalty()) return;
  if (brownLink.value) cancelBrownLink();
  cart.customer = { id: c.id, name: c.name, code: c.code, phone: c.phone, points: c.points, ...(c.walletBalance != null && { walletBalance: Number(c.walletBalance) }), ...memberType(c) };
  cart.redeemPoints = 0;
  custDlg.value = false;
  custCode.value = '';
  newCust.show = false;
  focusSearch();
}

// ───────────── BROWN App member: QR on the customer display ─────────────
// The cashier taps "BROWN App"; the customer display shows a one-time QR; the customer scans it in the BROWN app and
// BROWN's server sends who they are. The till asks every 2 seconds and puts the member on the sale.
const brownLink = ref<{ id: string; qr: string; expiresAt: string } | null>(null);
const brownLinkImg = ref('');
const brownLinkLeft = ref(0);
let brownLinkPoll: ReturnType<typeof setInterval> | undefined;
let brownLinkTick: ReturnType<typeof setInterval> | undefined;
function stopBrownLink() {
  clearInterval(brownLinkPoll);
  clearInterval(brownLinkTick);
  brownLink.value = null;
  brownLinkImg.value = '';
}
async function startBrownLink() {
  if (partnerNoLoyalty()) return;
  if (!online.value) return notify.error('The BROWN App member QR needs an internet connection.');
  stopBrownLink();
  try {
    const r = await api.post('/member-links', { storeId: app.currentStoreId });
    brownLink.value = { id: r.id, qr: r.qr, expiresAt: r.expiresAt };
    brownLinkImg.value = await QRCode.toDataURL(r.qr, { width: 260, margin: 1, errorCorrectionLevel: 'M' });
    const tick = () => {
      brownLinkLeft.value = brownLink.value ? Math.max(0, Math.round((new Date(brownLink.value.expiresAt).getTime() - Date.now()) / 1000)) : 0;
    };
    tick();
    brownLinkTick = setInterval(tick, 1000);
    brownLinkPoll = setInterval(checkBrownLink, 2000);
  } catch (e) { notify.error(e); }
}
async function checkBrownLink() {
  const link = brownLink.value;
  if (!link) return;
  try {
    const r = await api.get(`/member-links/${link.id}`);
    if (brownLink.value?.id !== link.id) return;
    if (r.status === 'LINKED' && r.customer) {
      stopBrownLink();
      setCustomer(r.customer);
      const c = r.customer;
      const parts = [`${c.points} points`, ...(c.walletBalance != null ? [`wallet ${m(c.walletBalance)}`] : []), ...(c.type?.isActive ? [c.type.code] : [])];
      notify.success(`BROWN member ${c.name}`, parts.join(' · '));
    } else if (r.status === 'EXPIRED' || r.status === 'CANCELLED') {
      stopBrownLink();
      if (r.status === 'EXPIRED') notify.warn('BROWN App QR expired', 'Nobody scanned it. Tap BROWN App again for a new one.');
    }
  } catch { /* try again on the next tick */ }
}
async function cancelBrownLink() {
  const link = brownLink.value;
  stopBrownLink();
  if (link) api.del(`/member-links/${link.id}`).catch(() => undefined);
}
onBeforeUnmount(cancelBrownLink);

// ───────────── Discounts, hold, note ─────────────
const discDlg = ref(false);
const disc = reactive({ type: 'amount' as 'amount' | 'percent', value: 0 });
function openDiscount() {
  disc.type = cart.discountPercent ? 'percent' : 'amount';
  disc.value = cart.discountPercent || cart.discount || 0;
  discDlg.value = true;
}
function applyDiscount() {
  cart.discount = disc.type === 'amount' ? disc.value : 0;
  cart.discountPercent = disc.type === 'percent' ? disc.value : 0;
  discDlg.value = false;
  focusSearch();
}
const lineDlg = ref(false);
const lineEdit = reactive({ index: -1, quantity: 1, discount: 0 });
function editLine(i: number) {
  const l = cart.lines[i];
  Object.assign(lineEdit, { index: i, quantity: l.quantity, discount: l.discount });
  lineDlg.value = true;
}
function saveLine() {
  const l = cart.lines[lineEdit.index];
  if (lineEdit.quantity <= 0) cart.lines.splice(lineEdit.index, 1);
  else Object.assign(l, { quantity: round3(lineEdit.quantity), discount: lineEdit.discount || 0 });
  lineDlg.value = false;
  focusSearch();
}

function hold() {
  if (!cart.lines.length) return;
  held.value.push({ ...JSON.parse(JSON.stringify(cart)), heldAt: new Date().toISOString(), heldBy: auth.user?.fullName ?? null });
  clearCart();
  notify.success('Sale on hold', 'Recall it from "Held"');
}
const heldDlg = ref(false);
/** Held list tabs: all, dine-in, takeaway, delivery partner, app pickup */
type HeldKind = 'DINE_IN' | 'TAKEAWAY' | 'PARTNER' | 'APP';
const heldTab = ref<'ALL' | HeldKind>('ALL');
/** Table / number type, used when moving a bill (partner and app bills count as takeaway) */
const heldType = (h: Cart): 'DINE_IN' | 'TAKEAWAY' => (h.orderType === 'DINE_IN' ? 'DINE_IN' : 'TAKEAWAY');
const heldKind = (h: Cart): HeldKind => (h.partner ? 'PARTNER' : h.orderType === 'PICKUP' ? 'APP' : heldType(h));
const heldIn = (h: Cart) => heldTab.value === 'ALL' || heldKind(h) === heldTab.value;
const heldCount = (k: HeldKind) => held.value.filter((h) => heldKind(h) === k).length;
const heldIcon: Record<HeldKind, string> = { DINE_IN: 'pi pi-users', TAKEAWAY: 'pi pi-shopping-bag', PARTNER: 'pi pi-car', APP: 'pi pi-globe' };
const heldTabs = computed(() => [
  { v: 'ALL', l: `All (${held.value.length})` },
  { v: 'DINE_IN', l: `Dine-in (${heldCount('DINE_IN')})` },
  { v: 'TAKEAWAY', l: `Takeaway (${heldCount('TAKEAWAY')})` },
  { v: 'PARTNER', l: `Delivery partner (${heldCount('PARTNER')})` },
  { v: 'APP', l: `App pickup (${heldCount('APP')})` },
]);
const heldLabel = (h: Cart) => (h.partner ? `${h.partner.code} #${h.partnerOrderNo}` : h.orderType === 'PICKUP' ? 'Pickup' : orderTypeLabel(h.orderType ?? 'TAKEAWAY', h.tableNo));
/** One held bill opened in full ("Detail") */
const heldDetail = ref<string | null>(null);
const heldIndex = (ref: string | null) => held.value.findIndex((h) => h.clientRef === ref);

// Transfer: move a held bill to another table / number, or merge it into another held bill
const transferDlg = ref(false);
const transfer = reactive({ ref: '' as string, type: 'DINE_IN' as 'DINE_IN' | 'TAKEAWAY', no: '' });
const transferFrom = computed(() => held.value.find((h) => h.clientRef === transfer.ref) ?? null);
/** A bill can be merged away only when it carries nothing but items (member, coupon, discount… stay with one bill). */
const mergeBlock = computed(() => {
  const h = transferFrom.value;
  if (!h) return '';
  if (h.onlineOrderId) return 'an online order';
  if (h.customer || h.wallet) return 'a member';
  if (h.coupon || h.voucher) return 'a coupon or voucher';
  if (h.discount || h.discountPercent || h.approval) return 'a sale discount';
  if (h.redeemPoints) return 'points';
  return '';
});
const mergeTargets = computed(() => heldView.value.filter((x) => x.h.clientRef !== transfer.ref));
function openTransfer(ref: string) {
  const h = held.value.find((x) => x.clientRef === ref);
  if (!h) return;
  Object.assign(transfer, { ref, type: heldType(h), no: h.tableNo ?? '' });
  transferDlg.value = true;
}
function moveHeld() {
  const h = transferFrom.value;
  if (!h) return;
  const no = transfer.no.trim();
  const before = heldLabel(h);
  h.orderType = h.orderType === 'PICKUP' && transfer.type === 'TAKEAWAY' ? 'PICKUP' : transfer.type;
  h.tableNo = no;
  transferDlg.value = false;
  notify.success('Bill moved', `${before} → ${heldLabel(h)}`);
}
function mergeHeld(targetRef: string) {
  const from = transferFrom.value;
  const to = held.value.find((x) => x.clientRef === targetRef);
  if (!from || !to || mergeBlock.value) return;
  if (!confirm(`Add the ${from.lines.length} line(s) of ${heldLabel(from)} to ${heldLabel(to)}? They become one bill.`)) return;
  to.lines.push(...JSON.parse(JSON.stringify(from.lines)));
  if (from.note) to.note = [to.note, from.note].filter(Boolean).join(' · ').slice(0, 500);
  held.value.splice(heldIndex(from.clientRef), 1);
  transferDlg.value = false;
  if (heldDetail.value === from.clientRef) heldDetail.value = null;
  notify.success('Bills merged', `Now one bill: ${heldLabel(to)}`);
}

// Void an unpaid held bill: reason + manager PIN, recorded on the server
const voidHeldDlg = ref(false);
const voidHeldApprDlg = ref(false);
const voidHeldRef = ref<string | null>(null);
const voidHeldReason = ref('');
const voidHeldItem = computed(() => heldView.value.find((x) => x.h.clientRef === voidHeldRef.value) ?? null);
const voidHeldTotal = computed(() => Math.round((voidHeldItem.value?.sum?.total ?? 0) * 100) / 100);
function openVoidHeld(ref: string) {
  if (!online.value) return notify.error('Voiding a held bill needs the internet, so it can be recorded. Try again when online.');
  voidHeldRef.value = ref;
  voidHeldReason.value = '';
  voidHeldDlg.value = true;
}
function askVoidHeldPin() {
  if (voidHeldReason.value.trim().length < 3) return notify.error('Write why this bill is voided');
  voidHeldDlg.value = false;
  voidHeldApprDlg.value = true;
}
async function doVoidHeld(approvalId: string) {
  const x = voidHeldItem.value;
  if (!x) return;
  try {
    await api.post('/tills/void-held', {
      storeId: app.currentStoreId, clientRef: x.h.clientRef, orderType: x.h.orderType ?? 'TAKEAWAY', tableNo: x.h.tableNo || undefined,
      items: Math.ceil(x.qty), total: voidHeldTotal.value, reason: voidHeldReason.value.trim(), approvalId,
    });
    const i = heldIndex(x.h.clientRef);
    if (i >= 0) held.value.splice(i, 1);
    if (heldDetail.value === x.h.clientRef) heldDetail.value = null;
    notify.success('Held bill voided', `${heldLabel(x.h)} · recorded with the manager's approval`);
  } catch (e) { notify.error(e); }
}

// Split the cart: some items into a new held bill, or pay in equal parts
const splitDlg = ref(false);
const splitMode = ref<'ITEMS' | 'EQUAL'>('ITEMS');
const splitMove = ref<number[]>([]);
const splitPeople = ref(2);
/** Equal split chosen: the payment window asks for N equal parts */
const payParts = ref<number | null>(null);
const SPLIT_MODES = [{ v: 'ITEMS', l: 'By items' }, { v: 'EQUAL', l: 'Equally' }];
/** Whole units move one at a time; a weighed amount (0.35 kg) moves as a whole. */
const splitStep = (l: Line) => (Number.isInteger(l.quantity) ? 1 : l.quantity);
function openSplit() {
  if (!cart.lines.length) return;
  if (cart.onlineOrderId) return notify.error('An online order cannot be split; it was ordered as one.');
  if (cart.partner) return notify.error(`A ${cart.partner.code} order is paid by the partner as one order: it cannot be split.`);
  splitMove.value = cart.lines.map(() => 0);
  splitMode.value = 'ITEMS';
  splitPeople.value = 2;
  splitDlg.value = true;
}
function splitAdd(i: number, d: number) {
  const l = cart.lines[i];
  splitMove.value[i] = round3(Math.min(l.quantity, Math.max(0, (splitMove.value[i] ?? 0) + d * splitStep(l))));
}
const splitMovedQty = computed(() => splitMove.value.reduce((a, b) => a + (b || 0), 0));
const splitAll = computed(() => cart.lines.every((l, i) => (splitMove.value[i] ?? 0) >= l.quantity));
function doSplitItems() {
  if (!splitMovedQty.value || splitAll.value) return;
  const moved: Line[] = [];
  cart.lines.forEach((l, i) => {
    const q = splitMove.value[i] ?? 0;
    if (!q) return;
    const share = l.discount ? Math.round((l.discount * q / l.quantity) * 100) / 100 : 0;
    moved.push({ ...JSON.parse(JSON.stringify(l)), quantity: q, discount: share });
    l.discount = Math.round(((l.discount || 0) - share) * 100) / 100;
    l.quantity = round3(l.quantity - q);
  });
  cart.lines = cart.lines.filter((l) => l.quantity > 0);
  const from = heldLabel(cart);
  held.value.push({
    ...newCart(), orderType: cart.orderType === 'PICKUP' ? 'TAKEAWAY' : cart.orderType, tableNo: cart.tableNo, lines: moved,
    note: `Split from ${from}`, heldAt: new Date().toISOString(), heldBy: auth.user?.fullName ?? null,
  });
  splitDlg.value = false;
  notify.success('Bill split', 'The items you chose are on hold as a new bill. Take payment for this one, then recall the other from "Held".');
  focusSearch();
}
function doSplitEqual() {
  if (splitPeople.value < 2) return;
  payParts.value = splitPeople.value;
  splitDlg.value = false;
  openPay();
}
/** Totals of a held cart, worked out like the cart itself (today's promotions, discounts, coupon, tax, points). */
function cartSummary(c: Cart) {
  try {
    const pr = applyPromotions(c.lines.map((l) => ({ productId: l.productId, categoryId: l.categoryId ?? null, price: l.price, quantity: l.quantity })), c.partner ? [] : promosForMember(promoData.value.promotions, c.customer?.typeId), app.currentStoreId!, now.value, promoData.value.timeZone);
    const ld = c.lines.map((l, i) => { const gross = r2(Number(l.price) * l.quantity); const promo = pr[i]?.discount ?? 0; return r2(promo + Math.min(l.discount || 0, r2(gross - promo))); });
    const couponOff = c.coupon ? couponForLines(c.coupon, c.lines.map((l, i) => ({ productId: l.productId, categoryId: l.categoryId ?? null, net: r2(r2(Number(l.price) * l.quantity) - ld[i]) }))).discount : 0;
    const t = priceCart(c.lines.map((l, i) => ({ price: l.price, quantity: l.quantity, discount: ld[i], taxable: l.taxable })), taxRate.value, { amount: r2((c.discount || 0) + couponOff) || undefined, percent: c.discountPercent || undefined });
    const itemValue = c.customer ? c.lines.reduce((v, l, i) => v + (l.payWithPoints ? Number(t.lines[i]?.total ?? 0) : 0), 0) : 0;
    const points = r2((c.customer && c.redeemPoints ? pointsValue(c.redeemPoints, loyalty.value.pointValue) : 0) + itemValue);
    return { subtotal: Number(t.subtotal), discount: Number(t.discountTotal), tax: Number(t.taxTotal), total: r2(Number(t.total) - points), points, lineDiscount: ld, promo: pr };
  } catch { return null; }
}
const heldView = computed(() => held.value.map((h, i) => ({ h, i, sum: cartSummary(h), qty: h.lines.reduce((n, l) => n + l.quantity, 0) })).reverse());
/** "just now", "12 min ago", "1 h 5 min ago" */
function ago(iso?: string | null) {
  if (!iso) return '';
  const min = Math.max(0, Math.round((now.value.getTime() - new Date(iso).getTime()) / 60_000));
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ${min % 60} min ago`;
}
const hhmm = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
function recall(i: number) {
  if (cart.lines.length) hold();
  Object.assign(cart, newCart(), held.value.splice(i, 1)[0]);
  heldDlg.value = false;
  heldDetail.value = null;
}
const recallRef = (ref: string) => { const i = heldIndex(ref); if (i >= 0) recall(i); };

// ───────────── Shift ─────────────
const shift = ref<any>(readJson(`pos.shift:${app.currentStoreId}`, null));
const shiftDlg = ref(false);
const openingCash = ref(0);
const openingKhr = ref(0);
/** Touch: which opening amount the number pad types into */
const shiftField = ref<'usd' | 'khr'>('usd');
const shiftPadValue = computed<number | null>({
  get: () => (shiftField.value === 'usd' ? openingCash.value : openingKhr.value),
  set: (v) => (shiftField.value === 'usd' ? (openingCash.value = v ?? 0) : (openingKhr.value = v ?? 0)),
});
/** A popup is open: keyboard shortcuts pause, and the big keyboard under the products hides (popups have their own pad). */
const anyDialogOpen = computed(() => partnerDlg.value || discardDlg.value || discardApprDlg.value || tableDlg.value || onlineDlg.value || optDlg.value || sizeDlg.value || payment.value || receiptDlg.value || custDlg.value || discDlg.value || lineDlg.value || shiftDlg.value || heldDlg.value || !!heldDetail.value || transferDlg.value || voidHeldDlg.value || voidHeldApprDlg.value || splitDlg.value || queueDlg.value || cashDlg.value || xDlg.value || cashApprDlg.value || approvalDlg.value || sellDlg.value || actDlg.value || topDlg.value || closeDlg.value);
// Line edit on a touchscreen: the pad fills the box chosen (quantity or discount)
const lineField = ref<'qty' | 'disc'>('qty');
const linePadValue = computed<number | null>({
  get: () => (lineField.value === 'qty' ? lineEdit.quantity : lineEdit.discount),
  set: (v) => (lineField.value === 'qty' ? (lineEdit.quantity = v ?? 0) : (lineEdit.discount = v ?? 0)),
});
// Member popup on a touchscreen: the keyboard types into the box chosen (phone / card search, or the new member's fields)
const custField = ref<'code' | 'name' | 'phone' | 'card'>('code');
const custKbValue = computed<string>({
  get: () => (custField.value === 'code' ? custCode.value : (newCust as any)[custField.value] ?? ''),
  set: (v) => { if (custField.value === 'code') custCode.value = v; else (newCust as any)[custField.value] = v; },
});
const noOsKeyboard = computed(() => (touch.value ? { pcInputText: { root: { inputmode: 'none' } } } : undefined));

// ───────────── Touch tills: on-screen keyboard for every text box in a popup ─────────────
// Boxes with their own keypad (member search, table number, amounts) are skipped; the box being typed in is highlighted.
const kbEl = ref<HTMLInputElement | null>(null);
const kbHost = ref<HTMLElement | null>(null);
const kbText = ref('');
const KB_TYPES = ['text', 'search', 'tel', 'email', 'url'];
function kbSync() { if (kbEl.value) kbText.value = kbEl.value.value; }
function kbClose() {
  kbEl.value?.classList.remove('pad-target');
  kbEl.value?.removeEventListener('input', kbSync);
  kbEl.value = null;
  kbHost.value = null;
}
function onFocusIn(e: FocusEvent) {
  const el = e.target;
  if (!touch.value || !(el instanceof HTMLInputElement)) return;
  const host = el.closest('.p-dialog-content') as HTMLElement | null;
  const own = el.closest('.p-inputnumber, [data-own-kb]') || (el.inputMode === 'none' && !el.dataset.dlgKb);
  if (!host || own || !KB_TYPES.includes(el.type)) { if (el !== kbEl.value) kbClose(); return; }
  if (el === kbEl.value) return;
  kbClose();
  el.dataset.dlgKb = '1';
  el.inputMode = 'none'; // no Windows / tablet keyboard on top of ours
  el.classList.add('pad-target');
  el.addEventListener('input', kbSync);
  kbEl.value = el;
  kbHost.value = host;
  kbText.value = el.value;
}
function kbWrite(v: string) {
  const el = kbEl.value;
  if (!el) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  kbText.value = el.value;
}
function kbEnter() {
  const el = kbEl.value;
  if (!el) return;
  if (el.form) el.form.requestSubmit();
  else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
// a popup closed, or the box went away: hide the keyboard
// (the watch that closes the keyboard with its popup is set up in onMounted: anyDialogOpen reads refs declared further down)
// Cash in/out and top-up: the number pad types the amount, the keyboard the text boxes
const cashField = ref<'amount' | 'text'>('amount');
const topField = ref<'amount' | 'text'>('amount');
function toCashReason() { cashField.value = 'text'; nextTick(() => document.getElementById('cash-reason')?.focus()); }
async function loadShift() {
  try {
    shift.value = await api.get('/shifts/current', { storeId: app.currentStoreId });
    localStorage.setItem(`pos.shift:${app.currentStoreId}`, JSON.stringify(shift.value));
  } catch (e) {
    if (!isNetworkError(e)) notify.error(e);
  }
}
async function openShift() {
  try {
    shift.value = await api.post('/shifts/open', { storeId: app.currentStoreId, openingCash: openingCash.value, openingKhr: khrRate.value ? openingKhr.value || 0 : undefined });
    localStorage.setItem(`pos.shift:${app.currentStoreId}`, JSON.stringify(shift.value));
    shiftDlg.value = false;
    notify.success('Shift opened');
    focusSearch();
  } catch (e) { notify.error(e); }
}

// ───────────── Pay & complete ─────────────
const payment = ref(false);
watch(payment, (v) => { if (!v) payParts.value = null; });
const paying = ref(false);
const receipt = ref<any>(null);
const receiptDlg = ref(false);

function openPay() {
  if (!cart.lines.length) return;
  if (cart.partner && !cart.partnerOrderNo?.trim()) return openPartner();
  if (priced.value.error) return notify.error(priced.value.error);
  if (coupon.value.error) return notify.error(coupon.value.error);
  if (needsDiscountPin.value && !(cart.approval && cart.approval.percent >= manualPercent.value)) {
    if (!online.value) return notify.error(`Discounts above ${discountLimit.value}% need a manager PIN and a connection`);
    approvalDlg.value = true;
    return;
  }
  if (online.value && !shift.value) {
    shiftDlg.value = true;
    return;
  }
  payment.value = true;
  sendOrderTickets();
}

// ───────────── Order tickets on Pay (stores that print them before payment) ─────────────
const ticketsOnPay = computed(() => !!(store.value as any)?.printKitchen && !!(store.value as any)?.printKitchenOnPay);
/** A short order code from the cart, on the order tickets and the receipt (the queue number comes with the sale) */
const orderCode = (ref: string) => ref.replace(/[^0-9a-f]/gi, '').slice(0, 4).toUpperCase();
const ticketSig = () => JSON.stringify([cart.orderType, cart.tableNo, cart.partner?.id ?? null, cart.partnerOrderNo ?? '', cart.note,
  cart.lines.map((l) => [l.productId, l.quantity, (l.modifiers ?? []).map((o) => o.id), l.note ?? ''])]);
/** Prints the kitchen / bar tickets of the cart before payment: once, and again (marked UPDATED) when the order changed */
async function sendOrderTickets() {
  if (!ticketsOnPay.value || !cart.lines.length) return;
  const sig = ticketSig();
  if (cart.kitchenSent === sig) return;
  const n = (cart.kitchenSends ?? 0) + 1;
  const order = {
    clientRef: `${cart.clientRef}-k${n}`,
    store: store.value, orderType: cart.orderType, tableNo: cart.tableNo, partner: cart.partner, partnerOrderNo: cart.partnerOrderNo,
    createdAt: new Date().toISOString(), cashier: { fullName: auth.user?.fullName }, note: cart.note,
    queueNo: `#${orderCode(cart.clientRef)}`, receiptNo: n > 1 ? 'UPDATED ORDER · not paid yet' : 'Not paid yet',
    items: cart.lines.map((l) => ({ productId: l.productId, categoryId: l.categoryId, name: l.name, nameKm: l.nameKm, quantity: l.quantity, modifiers: l.modifiers, note: l.note })),
  };
  cart.kitchenSent = sig;
  cart.kitchenSends = n;
  const tickets = kitchenTicketsFor(order);
  if (!tickets.length) return;
  await printSale(order, ['kitchen'], tickets);
}

// ───────────── Send order button (stores that send kitchen tickets with a button, only what changed) ─────────────
const ticketsOnSend = computed(() => !!(store.value as any)?.printKitchen && !!(store.value as any)?.printKitchenOnSend);
const kitchenKey = (l: { productId: string; modifiers?: ChosenOption[]; note?: string }) =>
  [l.productId, (l.modifiers ?? []).map((o) => o.id).sort().join(','), (l.note ?? '').trim()].join('|');
/** What the cart has now, per kitchen line */
function kitchenNow(): Record<string, { quantity: number; item: KItem }> {
  const now: Record<string, { quantity: number; item: KItem }> = {};
  for (const l of cart.lines) {
    const k = kitchenKey(l);
    const item: KItem = { productId: l.productId, categoryId: l.categoryId, name: l.name, nameKm: l.nameKm, quantity: 0, modifiers: l.modifiers, note: l.note };
    now[k] = { quantity: (now[k]?.quantity ?? 0) + Number(l.quantity), item: now[k]?.item ?? item };
  }
  return now;
}
/** Items not sent yet (added) and items sent but taken off (CANCEL lines) */
const kitchenDelta = computed(() => {
  const sent = cart.kitchenSentItems ?? {};
  const now = kitchenNow();
  const add: KItem[] = [], cancel: KItem[] = [];
  for (const [k, v] of Object.entries(now)) {
    const d = v.quantity - (sent[k]?.quantity ?? 0);
    if (d > 0) add.push({ ...v.item, quantity: d });
  }
  for (const [k, v] of Object.entries(sent)) {
    const d = v.quantity - (now[k]?.quantity ?? 0);
    if (d > 0) cancel.push({ ...v.item, quantity: d, name: `CANCEL ${v.item.name}`, nameKm: v.item.nameKm ? `CANCEL ${v.item.nameKm}` : v.item.nameKm });
  }
  return { add, cancel, count: add.reduce((n, i) => n + i.quantity, 0) + cancel.reduce((n, i) => n + i.quantity, 0) };
});
const sendingOrder = ref(false);
/** Prints what the kitchen does not have yet (and CANCEL lines for what was taken off). paid: printed at completion */
async function sendOrder(paid = false) {
  if (!ticketsOnSend.value) return;
  const d = kitchenDelta.value;
  if (!d.count) { if (!paid) notify.info('Nothing new to send', 'The kitchen already has this order'); return; }
  const first = !cart.kitchenSentItems;
  const n = (cart.kitchenSends ?? 0) + 1;
  const label = first ? (paid ? 'Paid' : 'Not paid yet') : `${d.cancel.length ? 'CHANGE' : 'ADD'} · ${paid ? 'paid' : 'not paid yet'}`;
  const order = {
    clientRef: `${cart.clientRef}-s${n}`,
    store: store.value, orderType: cart.orderType, tableNo: cart.tableNo, partner: cart.partner, partnerOrderNo: cart.partnerOrderNo,
    createdAt: new Date().toISOString(), cashier: { fullName: auth.user?.fullName }, note: first ? cart.note : '',
    queueNo: `#${orderCode(cart.clientRef)}`, receiptNo: label,
    items: [...d.cancel, ...d.add],
  };
  sendingOrder.value = true;
  try {
    const tickets = kitchenTicketsFor(order);
    if (tickets.length) await printSale(order, ['kitchen'], tickets);
    cart.kitchenSentItems = kitchenNow();
    cart.kitchenSends = n;
    if (!paid) notify.success(first ? 'Order sent to the kitchen' : 'Changes sent to the kitchen', `#${orderCode(cart.clientRef)}`);
  } catch (e) { notify.error(e); } finally { sendingOrder.value = false; }
}

async function complete(payments: PayLine[], changeIn: ChangeMode = 'MIXED') {
  paying.value = true;
  const body = {
    storeId: app.currentStoreId,
    clientRef: cart.clientRef,
    items: cart.lines.map((l) => ({
      productId: l.productId, quantity: l.quantity, discount: l.discount || undefined,
      modifiers: l.modifiers?.length ? l.modifiers.map((o) => o.id) : undefined, note: l.note || undefined,
      payWithPoints: (cart.customer && l.payWithPoints) || undefined,
    })),
    ...(store.value?.hasKitchen && { orderType: cart.orderType ?? 'TAKEAWAY', tableNo: (cart.orderType === 'DINE_IN' || cart.orderType === 'TAKEAWAY') && cart.tableNo ? cart.tableNo : undefined }),
    onlineOrderId: cart.onlineOrderId || undefined,
    ...(cart.partner && { partnerId: cart.partner.id, partnerOrderNo: cart.partnerOrderNo, orderType: 'DELIVERY', tableNo: undefined }),
    payments,
    customerId: cart.customer?.id,
    redeemPoints: cart.redeemPoints || undefined,
    couponCode: cart.coupon?.code,
    discount: cart.discount || undefined,
    discountPercent: cart.discountPercent || undefined,
    approvalId: needsDiscountPin.value ? cart.approval?.id : undefined,
    changeIn: khrRate.value ? changeIn : undefined,
    note: [cart.note, payParts.value ? `Split equally · ${payParts.value} people` : ''].filter(Boolean).join(' · ').slice(0, 500) || undefined,
  };
  try {
    let sale: any;
    if (online.value) {
      try {
        sale = await api.post('/sales', body);
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        sale = await saveOffline(body, payments); // connection dropped mid-sale
      }
    } else sale = await saveOffline(body, payments);

    cart.lines.forEach((l) => catalog.deduct(l.productId, l.quantity));
    // the short code on the order tickets printed on Pay, so the receipt can be matched to them
    if (sale && ticketsOnPay.value && cart.kitchenSent) sale.orderCode = orderCode(cart.clientRef);
    // Send order stores: what was never sent prints now, so the kitchen never misses it
    if (sale && ticketsOnSend.value) { await sendOrder(true); sale.orderCode = orderCode(cart.clientRef); }
    receipt.value = sale;
    if (cart.partner && sale?.receiptNo) rememberPartnerOrder(cart.partner.id, cart.partnerOrderNo ?? '', sale.receiptNo);
    showDone(sale);
    if ((store.value as any)?.printAuto) {
      slipsPrintedFor.value = saleKey(sale);
      printSale(sale, storeSlips.value);
    }
    payment.value = false;
    receiptDlg.value = true;
    Object.assign(cart, newCart());
  } catch (e) {
    if (e instanceof ApiError && e.status === 403 && /approval/i.test(e.message)) cart.approval = null; // expired or used: ask again
    if (e instanceof ApiError && cart.onlineOrderId && /online order was already paid or cancelled/i.test(e.message)) {
      unlinkOnline();
      notify.error('That online order was already paid or cancelled, so this sale is no longer linked to it. Press Complete sale again to finish it as a normal sale.');
      return;
    }
    notify.error(e);
  } finally {
    paying.value = false;
  }
}

/** Queue the sale and build a local receipt from the on-device calculation. */
async function saveOffline(body: any, payments: { method: string; amount: number }[]) {
  if (body.redeemPoints || body.items.some((i: any) => i.payWithPoints)) throw new Error('Points cannot be used while offline. Remove the points and try again.');
  if (body.couponCode) throw new Error('Coupons cannot be used while offline. Remove the coupon and try again.');
  if (body.onlineOrderId) throw new Error('Online orders need a connection.');
  if (body.partnerId && body.partnerOrderNo) {
    const dup = await localPartnerOrder(body.partnerId, body.partnerOrderNo);
    if (dup) throw new Error(`${cart.partner?.code ?? 'Partner'} order ${body.partnerOrderNo} is already rung up (${dup}). Check the number in the partner's app.`);
  }
  if (payments.some((p: any) => p.method === 'VOUCHER' || p.method === 'WALLET')) throw new Error('Vouchers and wallet cards need a connection.');
  const t = totals.value!;
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  // Numbered per till (OFF-7K2F-0001…), so a sale that never uploads shows up as a missing number.
  const till = await tillId();
  const seq = await nextOfflineSeq();
  const local = {
    offline: true,
    receiptNo: offlineReceiptNo(tillCode(till), seq),
    createdAt: new Date().toISOString(),
    store: store.value,
    cashier: { fullName: auth.user?.fullName },
    customer: cart.customer,
    items: cart.lines.map((l, i) => ({ productId: l.productId, categoryId: l.categoryId ?? null, name: l.name, nameKm: l.nameKm, quantity: l.quantity, unitPrice: l.price, discount: t.lines[i].discount, lineTotal: t.lines[i].total, promotion: promos.value[i]?.name ? { name: promos.value[i].name } : null, modifiers: l.modifiers, note: l.note })),
    orderType: cart.partner ? 'DELIVERY' : store.value?.hasKitchen ? cart.orderType : undefined, tableNo: cart.partner ? undefined : cart.tableNo,
    partner: cart.partner, partnerOrderNo: cart.partner ? cart.partnerOrderNo : undefined,
    subtotal: t.subtotal, discountTotal: t.discountTotal, taxTotal: t.taxTotal, total: t.total,
    pointsRedeemed: 0, pointsDiscount: 0, payments,
    changeDue: Math.round((paid - t.total) * 100) / 100,
    ...((c) => ({ changeUsd: c.usd, changeKhr: c.khr }))(splitChange(Math.round((paid - t.total) * 100) / 100, khrRate.value, body.changeIn)),
  };
  await enqueue({ clientRef: body.clientRef, body: { ...body, offlineCreatedAt: local.createdAt, tillId: till, offlineSeq: seq }, createdAt: local.createdAt, attempts: 0, receipt: local, tillId: till, seq });
  return local;
}

// ───────────── Printing: customer receipt, cashier copy, kitchen ticket ─────────────
/** The sale whose slips are drawn off-screen for printing */
const slipSale = ref<any>(null);
const slipCustomer = ref<HTMLElement | null>(null);
const slipCashier = ref<HTMLElement | null>(null);
const printing = ref(false);
type SlipKind = Slip['kind'];

// Kitchen tickets: one per kitchen station (only its categories), or one with every item when the store has no stations
type KTicket = { id: string | null; name: string | null; items: any[]; part?: string };
type Station = { id: string; name: string; categoryIds: string[] };
const stations = computed<Station[]>(() => ((store.value as any)?.kitchenStations ?? []).filter((st: Station) => st.name?.trim()));
const slipTickets = ref<KTicket[]>([]);
let slipKitchenEls: HTMLElement[] = [];
const setKitchenEl = (i: number) => (el: any) => { if (el) slipKitchenEls[i] = el as HTMLElement; };
/** The category and all categories under it. */
function withSubcategories(ids: string[]) {
  const all = new Set(ids);
  const todo = [...ids];
  while (todo.length) {
    const id = todo.pop();
    for (const c of categories.value) if (c.parentId === id && !all.has(c.id)) { all.add(c.id); todo.push(c.id); }
  }
  return all;
}
const productCategory = computed(() => new Map(catalog.items.value.map((p) => [p.id, p.categoryId ?? null])));
const productStation = computed(() => new Map(catalog.items.value.map((p) => [p.id, (p.kitchenStation ?? '').trim().toLowerCase()])));
/** The station that makes an item: the product's own station (by name), else the first station with its category */
function stationOf(i: any): string | null {
  const own = productStation.value.get(i.productId);
  if (own) { const st = stations.value.find((s) => s.name.trim().toLowerCase() === own); if (st) return st.id; }
  const c = i.categoryId ?? productCategory.value.get(i.productId) ?? null;
  if (!c) return null;
  return stations.value.find((s) => withSubcategories(s.categoryIds ?? []).has(c))?.id ?? null;
}
function kitchenTicketsFor(sale: any): KTicket[] {
  const items = sale?.items ?? [];
  if ((store.value as any)?.kitchenPerItem) return perItemTickets(items);
  if (!stations.value.length) return [{ id: null, name: null, items }];
  return stations.value
    .map((st) => ({ id: st.id, name: st.name, items: items.filter((i: any) => stationOf(i) === st.id) }))
    .filter((t) => t.items.length); // a station with nothing to make prints nothing; items in no station are not printed
}
/**
 * One slip per item (each cup), at its station's printer, numbered across the order: 2 Iced Latte + 1 Hot Latte →
 * Cold Drink prints 1/3 and 2/3, Hot Drink prints 3/3. Items in no station are not printed (and not counted).
 */
function perItemTickets(items: any[]): KTicket[] {
  const units: KTicket[] = [];
  for (const i of items) {
    const st = stations.value.length ? stations.value.find((s) => s.id === stationOf(i)) : null;
    if (stations.value.length && !st) continue;
    const q = Number(i.quantity);
    const n = Number.isInteger(q) && q >= 1 ? q : 1; // weighed items stay one slip with their quantity
    for (let k = 0; k < n; k++) units.push({ id: st?.id ?? null, name: st?.name ?? null, items: [n > 1 || q === 1 ? { ...i, quantity: 1 } : i] });
  }
  units.forEach((u, k) => { u.part = `${k + 1}/${units.length}`; });
  return units;
}
/** The slips this store prints after a sale */
const storeSlips = computed<SlipKind[]>(() => {
  const st: any = store.value ?? {};
  const k: SlipKind[] = [];
  if (st.printCustomer ?? true) k.push('customer');
  if (st.printCashierCopy) k.push('cashier');
  if (st.printKitchen && !st.printKitchenOnPay && !st.printKitchenOnSend) k.push('kitchen'); // printed on Pay / with Send order instead
  return k;
});
async function printSale(sale: any, kinds: SlipKind[], tickets?: KTicket[], again = false) {
  if (!sale || !kinds.length) return;
  printing.value = true;
  slipSale.value = sale;
  slipKitchenEls = [];
  slipTickets.value = kinds.includes('kitchen') ? tickets ?? kitchenTicketsFor(sale) : [];
  await nextTick();
  try {
    const slips: Slip[] = [];
    for (const kind of kinds) {
      if (kind === 'kitchen') slipTickets.value.forEach((t, i) => slipKitchenEls[i] && slips.push({ kind, station: t.id, el: slipKitchenEls[i] }));
      else {
        const el = kind === 'customer' ? slipCustomer.value : slipCashier.value;
        if (el) slips.push({ kind, el });
      }
    }
    const key = saleKey(sale);
    const r = await printSlips(slips, {
      storeId: sale.storeId ?? app.currentStoreId,
      // a reprint is a new job; the first print of a sale prints once even when sent twice
      key: key ? (again ? `${key}-${Date.now()}` : key) : undefined,
      cash: (sale.payments ?? []).some((x: any) => x.method === 'CASH'),
      title: sale.receiptNo ? `Receipt ${sale.receiptNo}` : undefined,
    });
    if (r.offline) notify.warn('LOK Print is offline', 'The slip is waiting: it prints when the store\'s print app is back online.');
  } catch (e) {
    notify.error(`Printing failed: ${e instanceof Error ? e.message : String(e)}. The sale is saved; press Print to try again.`);
  } finally {
    printing.value = false;
  }
}
/** The sale whose slips (kitchen tickets too) were already printed: Print again only reprints the customer receipt. */
const slipsPrintedFor = ref<string | null>(null);
const saleKey = (s: any) => String(s?.id ?? s?.clientRef ?? s?.receiptNo ?? '');
function printReceipt() {
  const key = saleKey(receipt.value);
  const first = slipsPrintedFor.value !== key;
  slipsPrintedFor.value = key;
  // first press (no automatic printing): the store's slips, kitchen tickets included; then only the customer receipt
  printSale(receipt.value, first && storeSlips.value.length ? storeSlips.value : ['customer'], undefined, !first);
}

function nextSale() {
  receiptDlg.value = false;
  focusSearch();
}

// ───────────── Online orders (order ahead / table QR) ─────────────
const onlineOrders = ref<any[]>([]);
const onlineDlg = ref(false);
const onlineBusy = ref('');
let onlineTimer: ReturnType<typeof setInterval> | undefined;
async function loadOnline() {
  if (!online.value || !(store.value as any)?.onlineOrdering) return;
  try { onlineOrders.value = await api.get('/online-orders', { storeId: app.currentStoreId }); } catch { /* keep the last list */ }
}
const ONLINE_STATUS: Record<string, { label: string; sev: string }> = {
  PAY_AT_COUNTER: { label: 'Pays at the counter', sev: 'info' }, PENDING_PAYMENT: { label: 'Waiting for KHQR', sev: 'warn' }, FAILED: { label: 'Problem', sev: 'danger' },
};
const PAY_BY: Record<string, string> = { COUNTER: 'pays at the counter', KHQR: 'pays by KHQR', WALLET: 'paid by wallet card' };
const onlineSorted = computed(() => [...onlineOrders.value].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)));
const onlineCount = (st: string) => onlineOrders.value.filter((o) => o.status === st).length;
async function confirmOnline(o: any) {
  onlineBusy.value = o.id;
  try {
    const r = await api.post(`/online-orders/${o.id}/confirm-payment`);
    if (r.status === 'PAID') notify.success('Payment confirmed', `${o.customerName}'s order went to the barista`);
    else notify.error(r.error ?? 'Could not create the sale');
    loadOnline();
  } catch (e) { notify.error(e); } finally { onlineBusy.value = ''; }
}
async function cancelOnline(o: any) {
  if (!confirm(`Cancel ${o.customerName}'s online order?`)) return;
  try { await api.post(`/online-orders/${o.id}/cancel`); loadOnline(); } catch (e) { notify.error(e); }
}
/** Pay-at-counter: put the online order into the cart, then take payment as usual. */
async function takeOnline(o: any) {
  if (cart.lines.length) hold();
  const full = await api.get(`/online-orders/${o.id}`);
  const missing: string[] = [];
  for (const l of full.lines) {
    const p = catalog.items.value.find((x) => x.id === l.productId);
    if (!p) { missing.push(l.name); continue; }
    pushLine(p, Number(l.quantity), (l.modifiers ?? []).map((m: any) => ({ id: m.id, group: m.group, option: m.option, price: m.price })), l.note ?? '');
  }
  if (missing.length) notify.error(`Not on this till's product list: ${missing.join(', ')}`);
  cart.onlineOrderId = o.id;
  cart.orderType = full.orderType === 'DINE_IN' ? 'DINE_IN' : 'PICKUP';
  cart.tableNo = full.tableNo ?? '';
  cart.note = `Online · ${full.customerName}${full.phone ? ' · ' + full.phone : ''}`;
  if (full.customerId) {
    // Ordered from the member app: same member, and the points they chose to use.
    try {
      setCustomer(await api.get(`/customers/${full.customerId}`));
      cart.redeemPoints = full.redeemPoints ?? 0;
    } catch { /* member removed */ }
  } else if (full.phone) {
    try { setCustomer(await api.get('/customers/lookup', { code: full.phone })); } catch { /* not a member */ }
  }
  if (full.couponCode) await scanCode(full.couponCode);
  onlineDlg.value = false;
  notify.success(`${full.customerName}'s order is in the cart`, 'Take payment as usual');
}
const waitingOnline = computed(() => onlineOrders.value.length);

// ───────────── Customer display (second screen) ─────────────
const display = displayChannel(app.currentStoreId!);
const displayConnected = ref(false);
const payProgress = ref<PaymentProgress | null>(null);
const doneInfo = ref<DisplayState['done']>(null);
let doneTimer: ReturnType<typeof setTimeout> | undefined;

function showDone(sale: any) {
  const paid = (sale.payments ?? []).reduce((s: number, p: any) => s + Number(p.amount), 0);
  doneInfo.value = {
    total: Number(sale.amountDue ?? sale.total), paid, change: Number(sale.changeDue ?? 0), changeUsd: Number(sale.changeUsd ?? sale.changeDue ?? 0), changeKhr: Number(sale.changeKhr ?? 0),
    receiptNo: sale.receiptNo, queueNo: sale.queueNo ?? null, pointsEarned: sale.pointsEarned ?? 0, offline: !!sale.offline,
  };
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => (doneInfo.value = null), 20_000); // back to the welcome screen
}

/** Each category gets its own colour on the product tiles, so cashiers find items by colour. */
const catColor = (categoryId?: string | null) => categoryColor(categories.value, categoryId);
const initials = (name: string) => name.split(/\s+/).filter((w) => /^[\p{L}]/u.test(w)).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase() || '•';

/** Riel per dollar for this store (null = no riel cash) */
const khrRate = computed<number | null>(() => (store.value as any)?.khrRate ?? null);

// ───────────── Cash in / out and X report ─────────────
const cashDlg = ref(false);
const cashForm = reactive({ type: 'PAY_OUT' as 'PAY_IN' | 'PAY_OUT', currency: 'USD' as 'USD' | 'KHR', amount: 0, reason: '', busy: false });
const cashApprDlg = ref(false);
const cashUsdValue = computed(() => (cashForm.currency === 'KHR' && khrRate.value ? Math.round((cashForm.amount / khrRate.value) * 100) / 100 : cashForm.amount));
function openCash(type: 'PAY_IN' | 'PAY_OUT') {
  if (!shift.value) { shiftDlg.value = true; return; }
  Object.assign(cashForm, { type, currency: 'USD', amount: 0, reason: '', busy: false });
  cashField.value = 'amount'; cashDlg.value = true;
}
function saveCash() {
  if (!cashForm.amount || cashForm.reason.trim().length < 3) return notify.error('Enter the amount and the reason');
  const needPin = cashForm.type === 'PAY_OUT' && auth.role === 'CASHIER' && (store.value as any)?.cashOutNeedsApproval !== false;
  if (needPin) { cashApprDlg.value = true; return; }
  doSaveCash();
}
async function doSaveCash(approvalId?: string) {
  cashForm.busy = true;
  try {
    await api.post(`/shifts/${shift.value.id}/cash`, { type: cashForm.type, currency: cashForm.currency, amount: cashForm.amount, reason: cashForm.reason.trim(), approvalId });
    notify.success(cashForm.type === 'PAY_IN' ? 'Cash in recorded' : 'Cash out recorded', `${cashForm.currency === 'KHR' ? formatKhr(cashForm.amount) : m(cashForm.amount)} · ${cashForm.reason}`);
    cashDlg.value = false;
  } catch (e) { notify.error(e); } finally { cashForm.busy = false; }
}
// This till's own cashier printer: found by itself from the LOK Print app on this PC (set on the Printers page, not here)
const receiptPrinters = ref<NetPrinter[]>([]);
const tillApp = ref<TillPrintApp | null>(null);
async function loadReceiptPrinters() {
  const id = app.currentStoreId;
  resetTillPrintApp();
  receiptPrinters.value = id ? (await networkPrinters(id)).filter((p) => p.receipts) : [];
  tillApp.value = id && receiptPrinters.value.length > 1 ? await tillPrintApp(id) : null;
}
watch(() => app.currentStoreId, () => { loadReceiptPrinters().catch(() => undefined); }, { immediate: true });
/** The cashier printer this till's receipts go to, and whether it was found (false = the store's first, with a warning) */
const tillPrinter = computed(() => {
  const own = tillApp.value?.receiptPrinter;
  if (own && receiptPrinters.value.some((p) => p.id === own.id)) return { name: own.name, found: true };
  return { name: receiptPrinters.value[0]?.name ?? '-', found: false };
});
const tillPrinterTip = computed(() => tillPrinter.value.found
  ? `Receipts and the cash drawer of this till print on ${tillPrinter.value.name} (set for ${tillApp.value?.name} on the Printers page)`
  : tillApp.value
    ? `No cashier printer is set for ${tillApp.value.name}: receipts print on ${tillPrinter.value.name}. A manager sets it on the Printers page.`
    : `This till can't find the LOK Print app on this PC, so receipts print on ${tillPrinter.value.name}. Check LOK Print is running on this PC, or call support.`);
const xDlg = ref(false);
const xReport = ref<any>(null);
async function openX() {
  if (!shift.value) return notify.error('No open shift');
  try { xReport.value = await api.get(`/shifts/${shift.value.id}/x-report`); xDlg.value = true; } catch (e) { notify.error(e); }
}
function printX() {
  printElement(document.querySelector('.reg-report'));
}

// ── Close the shift from the POS (cashiers do not use the Shifts page). The cashier counts the drawer: the boxes
// start empty, so the count is not copied from what the system expects.
const closeDlg = ref(false);
const closeForm = reactive({ cash: null as number | null, khr: null as number | null, note: '', busy: false });
const closed = ref<any>(null);
const closeHasKhr = computed(() => !!khrRate.value || Number(shift.value?.openingKhr ?? 0) > 0);
const canCloseShift = computed(() => !!shift.value && (shift.value.userId === auth.user?.id || auth.isManager));
const closeField = ref<'usd' | 'khr'>('usd');
const closePadValue = computed<number | null>({
  get: () => (closeField.value === 'usd' ? closeForm.cash : closeForm.khr),
  set: (v) => (closeField.value === 'usd' ? (closeForm.cash = v) : (closeForm.khr = v)),
});
function startCloseShift() {
  if (!online.value) return notify.error('Closing the shift needs the internet, so the count is saved. Try again when online.');
  if (queue.value.length) return notify.error(`${queue.value.length} offline sale(s) are still uploading. Wait until they are sent, then close the shift.`);
  Object.assign(closeForm, { cash: null, khr: null, note: '', busy: false });
  closeField.value = 'usd';
  closed.value = null;
  xDlg.value = false;
  closeDlg.value = true;
}
async function doCloseShift() {
  if (closeForm.cash === null || (closeHasKhr.value && closeForm.khr === null)) return notify.error('Count the drawer and enter what is in it (0 if empty)');
  closeForm.busy = true;
  try {
    closed.value = await api.post(`/shifts/${shift.value.id}/close`, { closingCash: closeForm.cash, closingKhr: closeHasKhr.value ? closeForm.khr ?? 0 : undefined, note: closeForm.note.trim() || undefined });
    xReport.value = await api.get(`/shifts/${closed.value.id ?? shift.value.id}/x-report`).catch(() => null);
    notify.success('Shift closed');
  } catch (e) { notify.error(e); } finally { closeForm.busy = false; }
}
/** After closing: no shift on this till until a new one is opened. */
function finishClose() {
  closeDlg.value = false;
  shift.value = null;
  localStorage.removeItem(`pos.shift:${app.currentStoreId}`);
  closed.value = null;
  focusSearch();
}

/** The discount split for the customer display: promotions, line discounts, the sale discount (the coupon is shown on its own). */
const discountParts = computed(() => {
  const t = totals.value;
  if (!t) return { promotions: 0, lineDiscounts: 0, saleDiscount: 0 };
  const promotions = r2(cart.lines.reduce((s, _l, i) => s + (promos.value[i]?.discount ?? 0), 0));
  const lineDiscounts = r2(cart.lines.reduce((s, l, i) => s + lineDiscount(l, i), 0) - promotions);
  const saleDiscount = Math.max(0, r2(t.discountTotal - promotions - lineDiscounts - coupon.value.discount));
  return { promotions, lineDiscounts, saleDiscount };
});
const displayState = computed<DisplayState>(() => {
  const t = totals.value;
  const base = {
    store: { name: store.value?.name ?? '', currency: cur.value, khrRate: khrRate.value, taxPercent: Math.round(taxRate.value * 10000) / 100 },
    cashier: auth.user?.fullName,
    customer: cart.customer ? { name: cart.customer.name, points: cart.customer.points } : null,
    lines: cart.lines.map((l, i) => ({
      name: localName(l), options: l.modifiers?.length ? optionsText(l.modifiers) : null, quantity: l.quantity, unit: l.unit, price: Number(l.price),
      total: t?.lines[i]?.total ?? 0, promo: promos.value[i]?.discount ? `${promos.value[i].name} −${m(promos.value[i].discount)}` : null,
    })),
    totals: { subtotal: t?.subtotal ?? 0, discount: t?.discountTotal ?? 0, tax: t?.taxTotal ?? 0, points: pointsDiscount.value, total: amountDue.value, items: itemCount.value, ...discountParts.value },
    coupon: cart.coupon && coupon.value.discount ? { code: cart.coupon.code, name: cart.coupon.name, amount: coupon.value.discount } : null,
    voucher: cart.voucher ? { code: cart.voucher.code, balance: Number(cart.voucher.balance) } : null,
    memberLink: brownLink.value ? { qr: brownLink.value.qr, expiresAt: brownLink.value.expiresAt } : null,
  };
  if (doneInfo.value && !cart.lines.length) return { ...base, mode: 'done', done: doneInfo.value };
  if (payment.value && payProgress.value) return { ...base, mode: 'pay', payment: payProgress.value };
  return { ...base, mode: cart.lines.length ? 'cart' : 'idle' };
});

watch(displayState, (state) => display.send({ type: 'state', state }), { deep: true });
watch(() => cart.lines.length, (n) => n && (doneInfo.value = null));
let displaySeen = 0;
display.onMessage((msg) => {
  if (msg.type === 'hello' || msg.type === 'ping') {
    if (msg.type === 'hello' || !displayConnected.value) display.send({ type: 'state', state: displayState.value });
    displayConnected.value = true;
    displaySeen = Date.now();
  } else if (msg.type === 'bye') displayConnected.value = false;
});
// No heartbeat for 10 s = the display window was closed or crashed.
const displayWatch = setInterval(() => {
  if (displayConnected.value && Date.now() - displaySeen > 10_000) displayConnected.value = false;
}, 2000);
display.send({ type: 'hello' }); // ask an already-open display to say hello back

let displayWin: Window | null = null;
/** Display off: open it (or wake a display left on standby). Display on: turn it off. */
async function toggleDisplay() {
  if (displayConnected.value) return closeDisplay();
  // A display window still open on standby (closed from here before) wakes up and says hello.
  const before = displaySeen;
  display.send({ type: 'wake' });
  await new Promise((r) => setTimeout(r, 400));
  if (displaySeen > before) return;
  displayWin = await openDisplayWindow(app.currentStoreId!);
  if (!displayWin) notify.error('The browser blocked the window. Allow pop-ups for this site and try again.');
}
function closeDisplay() {
  display.send({ type: 'close' });
  try { displayWin?.close(); } catch { /* not ours */ }
  displayWin = null;
  displayConnected.value = false;
}

// ───────────── Offline queue panel ─────────────
const queueDlg = ref(false);
const failedCount = computed(() => queue.value.filter((q) => q.error).length);
async function syncNow() {
  const r = await syncQueue();
  if (r.sent) notify.success(`${r.sent} offline sale(s) uploaded`);
  if (r.failed) notify.error(`${r.failed} sale(s) were rejected. Open the queue to see why.`);
}
// Deleting a waiting offline sale needs a manager PIN and the internet, and is recorded on the server.
const discardDlg = ref(false);
const discardItem = ref<any>(null);
const discardReason = ref('');
function discardQueued(ref: string) {
  if (!online.value) return notify.error('Deleting an offline sale needs the internet, so it can be recorded. Try again when online.');
  discardItem.value = queue.value.find((q) => q.clientRef === ref) ?? null;
  discardReason.value = '';
  if (discardItem.value) discardDlg.value = true;
}
const discardApprDlg = ref(false);
function askDiscardPin() {
  if (discardReason.value.trim().length < 3) return notify.error('Write why this sale is deleted');
  discardDlg.value = false;
  discardApprDlg.value = true;
}
async function doDiscard(approvalId: string) {
  const q = discardItem.value;
  if (!q) return;
  try {
    await api.post('/tills/discard', {
      tillId: q.tillId ?? (await tillId()), storeId: q.body.storeId, clientRef: q.clientRef, receiptNo: q.receipt.receiptNo,
      offlineSeq: q.seq, total: Math.round(Number(q.receipt.total) * 100) / 100, reason: discardReason.value.trim(), approvalId,
    });
    await removeFromQueue(q.clientRef);
    forgetPartnerOrder(q.receipt.receiptNo);
    reportNow();
    notify.success('Offline sale deleted', `${q.receipt.receiptNo} · recorded with the manager's approval`);
  } catch (e) { notify.error(e); }
}

// ───────────── Startup & keyboard ─────────────
let syncTimer: ReturnType<typeof setInterval> | undefined;
async function refreshData() {
  if (!online.value) return;
  await Promise.allSettled([
    catalog.sync(),
    loadShift(),
    loadCategories(),
    loadLoyalty(),
    loadPromos(),
    loadSlides(),
    loadOptions(),
    syncNow(),
  ]);
}

/** Categories, drink options and loyalty rules: kept on this computer so the POS works offline. */
async function loadCategories() {
  const c = await api.get('/categories');
  categories.value = c;
  localStorage.setItem('pos.categories', JSON.stringify(c));
}
async function loadOptions() {
  const g = await api.get('/modifiers');
  optionGroups.value = g.filter((x: any) => x.isActive);
  localStorage.setItem('pos.modifiers', JSON.stringify(optionGroups.value));
}
async function loadLoyalty() {
  const r = await api.get('/customers/loyalty-rules');
  loyalty.value = r;
  localStorage.setItem('pos.loyalty', JSON.stringify(r));
}

/** Pictures for the customer display, kept on this computer so the display shows them offline too. */
async function loadSlides() {
  const r = await api.get('/display-slides/active', { storeId: app.currentStoreId });
  localStorage.setItem(slidesKey(app.currentStoreId!), JSON.stringify(r));
}

async function loadPromos() {
  const r = await api.get('/promotions/active', { storeId: app.currentStoreId });
  promoData.value = { timeZone: r.timeZone, promotions: r.promotions };
  localStorage.setItem(`pos.promos:${app.currentStoreId}`, JSON.stringify(promoData.value));
}

function onKey(e: KeyboardEvent) {
  const dialogOpen = anyDialogOpen.value;
  if (e.key === 'F9' || (e.key === 'Enter' && e.ctrlKey)) { e.preventDefault(); if (!dialogOpen) openPay(); }
  else if (e.key === 'F2') { e.preventDefault(); focusSearch(); }
  else if (e.key === 'F4' && !dialogOpen) { e.preventDefault(); if (!partnerNoLoyalty()) custDlg.value = true; }
  else if (e.key === 'Enter' && receiptDlg.value) { e.preventDefault(); nextSale(); }
  else if (!dialogOpen && document.activeElement === document.body && e.key.length === 1) focusSearch(); // scanner typing anywhere
}

watch(online, (v) => v && refreshData());
onMounted(async () => {
  await loadQueue();
  reportNow(); // this till's offline numbers, for the managers' check
  const hadLocal = await catalog.loadLocal();
  focusSearch();
  if (online.value) {
    if (!hadLocal) notify.success('Downloading products…');
    await refreshData();
  }
  loadOnline();
  onlineTimer = setInterval(loadOnline, 10_000);
  loadRiders();
  ridersTimer = setInterval(loadRiders, 20_000);
  // Every 5 minutes: what managers may change during the day (no refresh needed on the tills)
  syncTimer = setInterval(() => {
    if (!online.value) return;
    catalog.sync().catch(() => undefined);
    loadPromos().catch(() => undefined);
    loadSlides().catch(() => undefined);
    loadCategories().catch(() => undefined);
    loadOptions().catch(() => undefined);
    loadLoyalty().catch(() => undefined);
  }, 5 * 60_000);
  window.addEventListener('keydown', onKey);
  document.addEventListener('focusin', onFocusIn);
  watch([() => anyDialogOpen.value, touch], () => nextTick(() => { if (!touch.value || !kbEl.value?.isConnected || !kbHost.value?.isConnected) kbClose(); }));
});
onBeforeUnmount(() => {
  clearInterval(onlineTimer);
  clearInterval(ridersTimer);
  display.close();
  clearInterval(displayWatch);
  clearTimeout(doneTimer);
  clearInterval(syncTimer);
  clearInterval(clock);
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('focusin', onFocusIn);
  kbClose();
});

async function logout() {
  if (queue.value.length && !confirm(`${queue.value.length} offline sale(s) are not uploaded yet. They stay on this device. Log out anyway?`)) return;
  await auth.logout();
  router.push('/login');
}

// PIN sign-in: a set-up till locks back to the PIN screen (Lock button, or after a few idle minutes).
/** This device is a till for the store on screen */
const isTill = computed(() => !!tillSetup.value && tillSetup.value.store.id === app.currentStoreId);
async function lock(auto = false) {
  // an open sale is put on hold under this cashier's name; the next cashier starts with an empty cart
  if (cart.lines.length) hold();
  await auth.logout();
  router.push('/login');
  if (auto) notify.info('Till locked', `No activity for ${AUTO_LOCK_MINUTES} minutes`);
}
let idleTimer: ReturnType<typeof setTimeout> | undefined;
function armIdle() {
  clearTimeout(idleTimer);
  if (!isTill.value) return;
  idleTimer = setTimeout(() => {
    // never lock in the middle of a payment: wait for the next idle period
    if (payment.value || paying.value) return armIdle();
    lock(true);
  }, AUTO_LOCK_MINUTES * 60_000);
}
const IDLE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
onMounted(() => { IDLE_EVENTS.forEach((e) => window.addEventListener(e, armIdle, { passive: true })); armIdle(); });
onBeforeUnmount(() => { clearTimeout(idleTimer); IDLE_EVENTS.forEach((e) => window.removeEventListener(e, armIdle)); });
watch(isTill, armIdle);

// A manager sets this device up as a till for the store (then cashiers sign in with name + PIN)
const tillDlg = ref(false);
const tillForm = reactive({ name: '', busy: false });
function openTill() {
  tillForm.name = isTill.value ? tillSetup.value!.name : "Counter 1";
  tillDlg.value = true;
}
async function saveTill() {
  if (!app.currentStoreId || !tillForm.name.trim()) return;
  tillForm.busy = true;
  try {
    const s = await setUpTill(app.currentStoreId, tillForm.name.trim());
    tillDlg.value = false;
    notify.success('Till set up', `"${s.name}" for ${s.store.code}: cashiers now sign in here with their name and PIN`);
  } catch (e) { notify.error(e); } finally { tillForm.busy = false; }
}
async function removeTill() {
  if (!tillSetup.value || !confirm(`Stop using this device as till "${tillSetup.value.name}"? It goes back to email sign-in.`)) return;
  tillForm.busy = true;
  try {
    await api.post(`/tills/${tillSetup.value.tillId}/remove`).catch((e) => { if (!(e instanceof ApiError && e.status === 404)) throw e; });
    forgetTill();
    tillDlg.value = false;
    notify.success('Till removed', 'This device uses email sign-in again');
  } catch (e) { notify.error(e); } finally { tillForm.busy = false; }
}

// A cashier changes their own till PIN
const pinDlg = ref(false);
const pinForm = reactive({ current: '', next: '', again: '', busy: false });
const digits4 = (v: string) => v.replace(/\D/g, '').slice(0, 4);
async function savePin() {
  if (!/^\d{4}$/.test(pinForm.next)) return notify.error('The new PIN must be 4 digits');
  if (pinForm.next !== pinForm.again) return notify.error('The two new PINs do not match');
  pinForm.busy = true;
  try {
    await api.post('/auth/change-pin', { ...(pinForm.current && { currentPin: pinForm.current }), newPin: pinForm.next });
    if (auth.user) auth.user.hasPin = true;
    pinDlg.value = false;
    notify.success('PIN changed', 'Use the new PIN next time you sign in on a till');
  } catch (e) { notify.error(e); } finally { pinForm.busy = false; }
}
function openPin() { Object.assign(pinForm, { current: '', next: '', again: '', busy: false }); pinDlg.value = true; }
</script>

<template>
  <div class="pos-screen">
    <!-- Top bar -->
    <header class="bar">
      <RouterLink v-if="auth.isManager" to="/" class="back" v-tooltip.bottom="'Back to admin'" aria-label="Back to admin"><i class="pi pi-arrow-left" /></RouterLink>
      <span class="logo" aria-hidden="true"><img src="/favicon.svg" alt="" /></span>
      <div class="title">
        <b>{{ store?.name }}</b>
        <button type="button" class="who who-btn" v-tooltip.bottom="'Change my till PIN'" data-test="my-pin" @click="openPin"><i class="pi pi-user" /> {{ auth.user?.fullName }}</button>
      </div>
      <Select v-if="app.stores.length > 1" v-model="app.currentStoreId" :options="app.stores" option-label="code" option-value="id" size="small" :disabled="cart.lines.length > 0" />
      <span class="net" :class="online ? 'on' : 'off'" role="status"><i class="dot" />{{ online ? 'Online' : 'OFFLINE' }}</span>
      <div class="spacer" />
      <div class="tools">
      <Button v-if="(store as any)?.onlineOrdering" :label="`Online${waitingOnline ? ' (' + waitingOnline + ')' : ''}`" icon="pi pi-globe" size="small" :severity="waitingOnline ? 'warn' : 'secondary'" :outlined="!!waitingOnline" :text="!waitingOnline" @click="loadOnline(); onlineDlg = true" />
      <Button icon="pi pi-wallet" label="Top up" size="small" text :disabled="!online" v-tooltip.bottom="'Top up a wallet card'" @click="openTopup()" />
      <Button v-if="shift" icon="pi pi-arrow-right-arrow-left" label="Cash in/out" size="small" text :disabled="!online" v-tooltip.bottom="'Money put in or taken out of the drawer'" @click="openCash('PAY_OUT')" />
      <Button v-if="shift" icon="pi pi-file" label="X report" size="small" text :disabled="!online" v-tooltip.bottom="'Print the shift so far'" @click="openX" />
      <Button v-if="riderOrders.length" :label="ridersWaiting ? `Riders waiting (${ridersWaiting})` : `Delivery orders (${riderOrders.length})`" icon="pi pi-car" size="small" :severity="ridersWaiting ? 'success' : 'secondary'" :outlined="!!ridersWaiting" :text="!ridersWaiting"
        v-tooltip.bottom="'Delivery partner orders: ready ones are waiting for the rider'" data-test="riders" @click="loadRiders(); ridersDlg = true" />
      <Button v-if="activePartners.length" icon="pi pi-ban" :label="partnerSoldOut.length ? `Delivery sold out (${partnerSoldOut.length})` : 'Delivery sold out'" size="small" text :disabled="!online"
        v-tooltip.bottom="'Products not offered on delivery partner orders in this store (kept for walk-in customers)'" data-test="partner-soldout" @click="soldSearch = ''; soldDlg = true" />
      <Tag v-if="receiptPrinters.length > 1" :severity="tillPrinter.found ? 'secondary' : 'warn'" :icon="tillPrinter.found ? 'pi pi-print' : 'pi pi-exclamation-triangle'"
        :value="tillPrinter.found ? tillPrinter.name : `Till printer not set · printing on ${tillPrinter.name}`" v-tooltip.bottom="tillPrinterTip" data-test="till-printer"
        style="cursor: help" @click="loadReceiptPrinters()" />
      <Button icon="pi pi-search" label="Find" size="small" text :disabled="!online" v-tooltip.bottom="'Find a sale by receipt number or delivery order number: reprint or refund'" data-test="find-sale" @click="openFind" />
      <Button v-if="!auth.isManager" icon="pi pi-receipt" label="Sales" size="small" text v-tooltip.bottom="'Your sales: reprint, refund or void (manager PIN)'" @click="router.push('/sales')" />
      <Button :icon="displayConnected ? 'pi pi-desktop' : 'pi pi-external-link'" :label="displayConnected ? 'Display on' : 'Customer display'" size="small" :severity="displayConnected ? 'success' : 'secondary'" text
        :aria-pressed="displayConnected" v-tooltip.bottom="displayConnected ? 'Turn the customer screen off' : 'Open the customer-facing screen'" data-test="display-toggle" @click="toggleDisplay" />
      </div>
      <Button v-if="queue.length" :label="`${queue.length} to upload`" :icon="syncingQueue ? 'pi pi-spin pi-sync' : 'pi pi-cloud-upload'" size="small" :severity="failedCount ? 'danger' : 'warn'" outlined @click="queueDlg = true" />
      <Button v-if="shift" class="shift-chip" :label="(big ? '' : 'Shift since ') + new Date(shift.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })" icon="pi pi-clock" size="small" severity="secondary" outlined v-tooltip.bottom="auth.isManager ? 'Shift summary in the admin' : 'Your shift so far (X report)'" @click="auth.isManager ? router.push(`/shifts?open=${shift.id}`) : openX()" />
      <Button v-else label="Open shift" icon="pi pi-play" size="small" @click="shiftDlg = true" :disabled="!online" />
      <Button :icon="big ? 'pi pi-search-minus' : 'pi pi-search-plus'" :label="big ? 'Normal' : 'Big'" size="small" :severity="big ? undefined : 'secondary'" :outlined="!big"
        :aria-pressed="big" v-tooltip.bottom="big ? 'Back to the normal size' : 'Make everything bigger'" @click="big = !big" />
      <Button v-if="canFullscreen" :icon="fullscreen ? 'pi pi-window-minimize' : 'pi pi-window-maximize'" text rounded :severity="fullscreen ? undefined : 'secondary'"
        :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'" :aria-pressed="fullscreen" v-tooltip.bottom="fullscreen ? 'Exit full screen (Esc)' : 'Full screen'" data-test="pos-fullscreen" @click="toggleFullscreen" />
      <LangSwitch />
      <Button v-if="auth.isManager" :icon="isTill ? 'pi pi-desktop' : 'pi pi-th-large'" :label="isTill ? tillSetup!.name : 'Set up as till'" size="small" text severity="secondary"
        v-tooltip.bottom="isTill ? 'This device is a till: cashiers sign in with name + PIN' : 'Use this device as a till for this store: cashiers sign in with their name and PIN'" data-test="till-setup" @click="openTill" />
      <Button v-if="isTill" icon="pi pi-lock" label="Lock" size="small" severity="secondary" outlined v-tooltip.bottom="'Back to the PIN screen for the next cashier (an open sale goes on hold)'" data-test="till-lock" @click="lock()" />
      <Button v-else icon="pi pi-sign-out" text rounded severity="secondary" aria-label="Log out" v-tooltip.bottom="'Log out'" @click="logout" />
    </header>

    <div class="body">
      <!-- Products -->
      <section class="catalog-panel">
        <div class="search">
          <i class="pi pi-search" />
          <input ref="searchEl" v-model="search" class="search-input" placeholder="Scan barcode or search… (F2)   e.g. 3*8850000001 for 3 pcs"
            autocomplete="off" :inputmode="touch ? 'none' : undefined" @keydown.enter.prevent="onSearchEnter" @keydown.esc="search = ''" @click="kbOpen = true" />
          <button v-if="search" type="button" class="search-btn" aria-label="Clear search" @mousedown.prevent @click="search = ''"><i class="pi pi-times" /></button>
          <KeyboardToggle @changed="(on) => { kbOpen = on; focusSearch(); }" />
          <span v-if="catalog.syncing.value" class="pi pi-spin pi-sync muted" v-tooltip="'Updating products'" />
        </div>
        <div class="cats">
          <button class="chip" :class="{ on: !category }" @click="pickCategory(null)">All</button>
          <button v-for="c in topCats" :key="c.id" class="chip" :class="{ on: category === c.id }" @click="pickCategory(c.id)"><img v-if="tabIcon(c, category === c.id)" class="chip-ic" :src="tabIcon(c, category === c.id)!" alt="" @error="badIcons.add(tabIcon(c, category === c.id)!)" />{{ localName(c) }}</button>
        </div>
        <div v-if="subCats.length" class="cats sub">
          <button class="chip" :class="{ on: !subCategory }" @click="subCategory = null">All {{ localName(categories.find((c) => c.id === category)!) }}</button>
          <button v-for="c in subCats" :key="c.id" class="chip" :class="{ on: subCategory === c.id }" @click="subCategory = subCategory === c.id ? null : c.id"><img v-if="tabIcon(c, subCategory === c.id)" class="chip-ic" :src="tabIcon(c, subCategory === c.id)!" alt="" @error="badIcons.add(tabIcon(c, subCategory === c.id)!)" />{{ localName(c) }}</button>
        </div>
        <div class="tiles" @scroll.passive="kbOpen = false" @touchmove.passive="kbOpen = false">
          <button v-for="t in tiles" :key="t.key" class="tile" :class="{ out: t.sizes.every((s) => s.trackStock && Number(s.stock) <= 0), pout: cart.partner && t.sizes.every((s) => s.partnerSoldOut) }" :data-test="cart.partner && t.sizes.every((s) => s.partnerSoldOut) ? 'tile-partner-out' : t.sizes.length > 1 ? 'tile-sizes' : undefined" :style="{ '--cat': catColor(t.p.categoryId) }" @click="tapTile(t)">
            <img v-if="t.p.imageUrl && !badImg.has(t.p.imageUrl)" :src="t.p.imageUrl" alt="" class="tile-img" loading="lazy" @error="badImg.add(t.p.imageUrl!)" />
            <span v-else class="tile-ini" aria-hidden="true" :data-ini="initials(tileName(t))" />
            <span class="name">{{ tileName(t) }}<i v-if="t.p.modifierGroupIds?.length" class="pi pi-sliders-h opt-mark" v-tooltip="'Has options'" /></span>
            <span v-if="t.sizes.length > 1" class="sizes" data-test="tile-size-count">{{ t.sizes.map((s) => (s.sizeName ?? s.sku).charAt(0)).join(' · ') }}</span>
            <span v-else-if="t.p.baseName && t.p.sizeName" class="sizes" data-test="tile-size">{{ t.p.sizeName }}</span>
            <span v-if="cart.partner && t.sizes.every((s) => s.partnerSoldOut)" class="price">Not for delivery</span>
            <span v-else class="price">{{ tilePriceText(t) }}</span>
            <span class="meta">
              <span class="mono">{{ t.sizes.length > 1 ? t.p.baseCode : t.p.sku }}</span>
              <span v-if="t.sizes.length === 1 && t.p.trackStock" class="stock" :class="{ neg: Number(t.p.stock) <= 0, low: Number(t.p.stock) > 0 && Number(t.p.stock) <= 5 }">{{ qty(t.p.stock) }} {{ t.p.unit }}</span>
            </span>
          </button>
          <div v-if="!results.length && catalog.items.value.length && search.trim()" class="empty">
            <span class="muted">No product matches <b class="mono">{{ search.trim() }}</b>.</span>
            <span class="muted small">A gift voucher, wallet card, coupon or member card? Press <b>Enter</b> or:</span>
            <Button label="Look up this code" icon="pi pi-search" size="small" @click="onSearchEnter" />
          </div>
          <div v-else-if="!results.length" class="empty muted">
            {{ catalog.items.value.length ? 'No matching products' : online ? 'Loading products…' : 'No products saved on this device yet. Connect to the internet once to download them.' }}
          </div>
        </div>
        <TouchKeyboard v-if="touch && kbOpen && !anyDialogOpen" v-model="search" enter-label="Add" class="pos-kb" @enter="search.trim() && onSearchEnter()" @close="kbOpen = false" />
      </section>

      <!-- Cart -->
      <section class="cart-panel">
        <div v-if="store?.hasKitchen || activePartners.length || cart.partner" class="otype" :class="{ three: store?.hasKitchen && (activePartners.length || cart.partner) }">
          <div v-if="cart.orderType === 'PICKUP'" class="ot-pickup"><i class="pi pi-globe" /> Pickup · online order</div>
          <template v-else>
            <button v-if="store?.hasKitchen" type="button" class="ot-btn" :class="{ on: !cart.partner && cart.orderType !== 'DINE_IN' }" :aria-pressed="!cart.partner && cart.orderType !== 'DINE_IN'" data-test="ot-takeaway" @click="setTakeaway">
              <i class="pi pi-shopping-bag" /><span>Takeaway</span>
              <b v-if="!cart.partner && cart.orderType === 'TAKEAWAY' && cart.tableNo" class="ot-table">#{{ cart.tableNo }}</b>
            </button>
            <button v-if="store?.hasKitchen" type="button" class="ot-btn" :class="{ on: !cart.partner && cart.orderType === 'DINE_IN' }" :aria-pressed="!cart.partner && cart.orderType === 'DINE_IN'" data-test="ot-dinein" @click="openTable">
              <i class="pi pi-users" /><span>Dine-in</span>
              <b v-if="!cart.partner && cart.orderType === 'DINE_IN' && cart.tableNo" class="ot-table">Table {{ cart.tableNo }}</b>
              <i v-else-if="!cart.partner && cart.orderType === 'DINE_IN'" class="pi pi-pencil ot-edit" aria-hidden="true" />
            </button>
            <button v-else type="button" class="ot-btn" :class="{ on: !cart.partner }" :aria-pressed="!cart.partner" data-test="ot-walkin" @click="clearPartner">
              <i class="pi pi-shopping-bag" /><span>Walk-in</span>
            </button>
            <button v-if="activePartners.length || cart.partner" type="button" class="ot-btn" :class="{ on: !!cart.partner, partner: !!cart.partner }" :aria-pressed="!!cart.partner" data-test="ot-delivery" @click="openPartner">
              <i class="pi pi-car" /><span>{{ cart.partner ? cart.partner.code : 'Delivery' }}</span>
              <b v-if="cart.partner" class="ot-table">#{{ cart.partnerOrderNo }}</b>
            </button>
          </template>
        </div>
        <div v-if="cart.partner" class="partner-link" data-test="partner-banner">
          <i class="pi pi-car" />
          <span><b>{{ cart.partner.name }}</b> order <b class="mono">#{{ cart.partnerOrderNo }}</b> · {{ cart.partner.code }} prices · paid by {{ cart.partner.code }}
            <span v-if="!cart.customer" class="partner-note muted" data-test="partner-no-member">No member, points or promotions on {{ cart.partner.code }} orders</span></span>
          <Button icon="pi pi-times" text rounded size="small" aria-label="Not a partner order" title="Not a partner order: walk-in prices" data-test="partner-clear" @click="clearPartner" />
        </div>
        <div v-if="!cart.partner || cart.customer" class="cust">
          <template v-if="cart.customer">
            <i class="pi pi-user" />
            <div style="flex: 1; min-width: 0">
              <b>{{ cart.customer.name }}</b> <Tag v-if="cart.customer.typeCode" :value="cart.customer.typeCode" severity="info" class="cust-type" data-test="pos-member-type" />
              <div class="small muted">{{ cart.customer.code }} · {{ cart.customer.points }} points<span v-if="cart.customer.walletBalance != null" data-test="pos-member-wallet"> · wallet {{ m(cart.customer.walletBalance) }}</span></div>
              <div v-if="cart.wallet" class="small wallet-line"><i class="pi pi-wallet" /> {{ cardShort(cart.wallet.cardNumber) }} · {{ m(cart.wallet.balance) }}</div>
            </div>
            <Button icon="pi pi-times" text rounded size="small" aria-label="Remove customer" @click="cart.customer = null; cart.wallet = null; cart.redeemPoints = 0; cart.lines.forEach((l) => (l.payWithPoints = false))" />
          </template>
          <div v-else-if="brownLink" class="brown-link" data-test="pos-brown-waiting">
            <img v-if="!displayConnected && brownLinkImg" :src="brownLinkImg" alt="BROWN App member QR" class="brown-link-qr" data-test="pos-brown-qr" />
            <div style="flex: 1; min-width: 0">
              <b><i class="pi pi-mobile" /> Waiting for BROWN App scan</b>
              <div class="small muted">{{ displayConnected ? 'QR on the customer display' : 'Customer scans this QR' }} · {{ Math.floor(brownLinkLeft / 60) }}:{{ String(brownLinkLeft % 60).padStart(2, '0') }}</div>
            </div>
            <Button label="Cancel" text size="small" severity="secondary" data-test="pos-brown-cancel" @click="cancelBrownLink" />
          </div>
          <div v-else class="row" style="gap: 2px; flex-wrap: wrap">
            <Button label="Add member (F4)" icon="pi pi-user-plus" text size="small" @click="custDlg = true" />
            <Button label="BROWN App" icon="pi pi-qrcode" text size="small" title="Show a QR on the customer display for the BROWN App" data-test="pos-brown-link" @click="startBrownLink" />
          </div>
        </div>
        <div v-if="cart.onlineOrderId" class="online-link">
          <i class="pi pi-globe" />
          <span>Paying an <b>online order</b>{{ cart.note?.startsWith('Online ·') ? ' · ' + cart.note.slice(9) : '' }}</span>
          <Button icon="pi pi-times" text rounded size="small" aria-label="Not an online order: unlink" title="Not an online order: unlink" @click="unlinkOnline" />
        </div>

        <div class="lines">
          <div v-for="(l, i) in cart.lines" :key="i" class="line" :class="{ sel: selected === i }" @click="selected = i">
            <div class="ln-main" @dblclick="editLine(i)">
              <div class="ln-name">{{ localName(l) }}</div>
              <div v-if="l.modifiers?.length" class="small ln-opts">{{ optionsText(l.modifiers) }}</div>
              <div v-if="l.note" class="small ln-note"><i class="pi pi-comment" /> {{ l.note }}</div>
              <div class="small muted">{{ m(l.price) }} / {{ l.unit }}<span v-if="l.discount" class="neg"> · −{{ m(l.discount) }}</span></div>
              <div v-if="promos[i]?.discount" class="promo small"><i class="pi pi-tag" /> {{ promos[i].name }} −{{ m(promos[i].discount) }}</div>
              <button v-if="l.payWithPoints && cart.customer" class="pts-btn on small" data-test="pay-points" @click.stop="togglePayWithPoints(l)"><i class="pi pi-star-fill" /> Paid with {{ (linePoints(l)?.redeem ?? 0) * l.quantity }} points · undo</button>
              <button v-else-if="canPayWithPoints(l)" class="pts-btn small" data-test="pay-points" @click.stop="togglePayWithPoints(l)"><i class="pi pi-star" /> Pay with {{ (linePoints(l)?.redeem ?? 0) * l.quantity }} points</button>
            </div>
            <div class="qty">
              <button aria-label="Less" @click.stop="changeQty(i, -1)"><i class="pi pi-minus" /></button>
              <span class="num" @click.stop="editLine(i)">{{ qty(l.quantity) }}</span>
              <button aria-label="More" @click.stop="changeQty(i, 1)"><i class="pi pi-plus" /></button>
            </div>
            <div class="ln-total num">{{ totals ? m(totals.lines[i]?.total ?? 0) : '' }}</div>
            <button class="ln-edit" aria-label="Edit line" @click.stop="editLine(i)"><i class="pi pi-ellipsis-v" /></button>
          </div>
          <div v-if="!cart.lines.length" class="empty muted cart-empty"><span class="empty-ic"><i class="pi pi-shopping-cart" /></span><div>Scan or tap a product to start</div></div>
        </div>

        <div class="sum">
          <Message v-if="priced.error" severity="error" :closable="false" size="small">{{ priced.error }}</Message>
          <div class="r"><span>Subtotal <span class="muted small">({{ qty(itemCount) }} items)</span></span><span class="num">{{ m(totals?.subtotal ?? 0) }}</span></div>
          <div v-if="totals?.discountTotal" class="r"><span>Discount<span v-if="needsDiscountPin" class="small" :class="cart.approval && cart.approval.percent >= manualPercent ? 'muted' : 'neg'"> · {{ cart.approval && cart.approval.percent >= manualPercent ? `approved by ${cart.approval.manager}` : 'needs manager PIN' }}</span></span><span class="num neg">−{{ m(totals.discountTotal) }}</span></div>
          <div v-if="cart.coupon" class="r coupon-row">
            <span><i class="pi pi-ticket" /> {{ cart.coupon.name }} <span class="mono small">{{ cart.coupon.code }}</span>
              <Button icon="pi pi-times" text rounded size="small" severity="secondary" aria-label="Remove coupon" @click="cart.coupon = null" /></span>
            <span v-if="coupon.error" class="neg small">{{ coupon.error }}</span>
            <span v-else class="num neg">−{{ m(coupon.discount) }}</span>
          </div>
          <div v-if="cart.voucher" class="r coupon-row">
            <span><i class="pi pi-gift" /> Voucher <span class="mono small">{{ cart.voucher.code }}</span> · {{ m(cart.voucher.balance) }}
              <Button icon="pi pi-times" text rounded size="small" severity="secondary" aria-label="Remove voucher" @click="cart.voucher = null" /></span>
            <span class="small muted">pay with "Voucher"</span>
          </div>
          <div class="r"><span>Tax {{ (taxRate * 100).toFixed(2).replace(/\.?0+$/, '') }}%</span><span class="num">{{ m(totals?.taxTotal ?? 0) }}</span></div>
          <div v-if="cart.customer && maxRedeem > 0 && online" class="r redeem">
            <span>Use points <span class="muted small">(max {{ maxRedeem }})</span></span>
            <InputNumber v-model="cart.redeemPoints" :min="0" :max="maxRedeem" size="small" :input-style="{ width: '90px', textAlign: 'right' }" />
          </div>
          <div v-if="pointsDiscount" class="r"><span>Points<span v-if="itemPoints.points && cart.customer" class="muted small"> ({{ itemPoints.points + (cart.redeemPoints || 0) }} used)</span></span><span class="num neg">−{{ m(pointsDiscount) }}</span></div>
          <div class="r total"><span>Total</span><span class="num">{{ m(amountDue) }}</span></div>
          <div v-if="khrRate && amountDue > 0" class="r khr-total" data-test="khr-total"><span class="small muted">in riel ({{ khrRate.toLocaleString() }})</span><span class="num">{{ formatKhr(usdToKhrUp(amountDue, khrRate)) }}</span></div>

          <div class="actions">
            <Button icon="pi pi-percentage" label="Discount" severity="secondary" outlined :disabled="!cart.lines.length" @click="openDiscount" />
            <Button v-if="ticketsOnSend" icon="pi pi-send" :label="kitchenDelta.count && cart.kitchenSentItems ? `Send changes (${kitchenDelta.count})` : 'Send order'"
              :severity="kitchenDelta.count ? 'contrast' : 'secondary'" :outlined="!kitchenDelta.count" :loading="sendingOrder" :disabled="!cart.lines.length && !kitchenDelta.count"
              v-tooltip.top="'Print the kitchen and drink tickets now (only what is new or changed)'" data-test="send-order" @click="sendOrder()" />
            <Button icon="pi pi-pause" label="Hold" severity="secondary" outlined :disabled="!cart.lines.length" @click="hold" />
            <Button icon="pi pi-inbox" :label="`Held (${held.length})`" severity="secondary" outlined :disabled="!held.length" @click="heldDlg = true" />
            <Button icon="pi pi-clone" label="Split" severity="secondary" outlined :disabled="!cart.lines.length" data-test="split-btn" @click="openSplit" />
            <Button icon="pi pi-trash" label="Clear" severity="danger" outlined :disabled="!cart.lines.length" @click="clearCart" />
          </div>
          <Button class="pay-btn" :label="`Pay ${m(amountDue)}`" icon="pi pi-wallet" size="large" :disabled="!cart.lines.length || !!priced.error" @click="openPay">
          </Button>
          <div class="keys small muted c" aria-label="F9 pay · F2 search · F4 member"><span><kbd>F9</kbd> pay</span><span><kbd>F2</kbd> search</span><span><kbd>F4</kbd> member</span></div>
        </div>
      </section>
    </div>

    <!-- On-screen keyboard inside the popup whose text box is being typed in (touch tills) -->
    <Teleport v-if="touch && kbHost" :to="kbHost">
      <TouchKeyboard :model-value="kbText" :max-length="kbEl && kbEl.maxLength > 0 ? kbEl.maxLength : 200" enter-label="OK" class="dlg-kb" data-test="dlg-kb"
        @update:model-value="kbWrite" @enter="kbEnter" @close="kbClose" />
    </Teleport>

    <Dialog v-model:visible="sizeDlg" :header="sizeTile ? tileName(sizeTile) : 'Size'" modal :style="{ width: '440px' }" :breakpoints="{ '480px': '96vw' }" @hide="focusSearch">
      <div v-if="sizeTile" class="size-pick" data-test="size-picker">
        <button v-for="s in sizeTile.sizes" :key="s.id" class="size-btn" :disabled="!!(cart.partner && s.partnerSoldOut)" :class="{ out: s.trackStock && Number(s.stock) <= 0 }" :data-test="'size-' + (s.sizeName ?? s.sku).toLowerCase()" @click="pickSize(s)">
          <span class="size-name">{{ s.sizeName ?? s.sku }}</span>
          <span class="size-price">{{ cart.partner && s.partnerSoldOut ? 'Not for delivery' : m(tilePrice(s)) }}</span>
          <span class="mono muted small">{{ s.sku }}<template v-if="s.trackStock"> · {{ qty(s.stock) }} {{ s.unit }}</template></span>
        </button>
      </div>
    </Dialog>
    <PosOptions v-model:visible="optDlg" :product="optProduct" :groups="optGroupsFor" :currency="cur" @add="onOptionsChosen" />
    <Dialog v-model:visible="tillDlg" header="Use this device as a till" modal :style="{ width: '440px' }" :breakpoints="{ '560px': '95vw' }" data-test="till-dlg">
      <form class="stack" @submit.prevent="saveTill">
        <div class="small muted">Cashiers of <b>{{ store?.code }} {{ store?.name }}</b> will sign in here by tapping their name and typing their 4-digit PIN. No email needed. Set PINs on the Users page.</div>
        <div class="field"><label for="till-name">Till name *</label><InputText id="till-name" v-model="tillForm.name" maxlength="80" placeholder="e.g. Counter 1" required data-test="till-name" /></div>
        <div class="small muted">The till locks back to the PIN screen with <b>Lock</b>, or after {{ AUTO_LOCK_MINUTES }} minutes without use. Remove lost devices on the Tills page.</div>
        <div class="row" style="justify-content: space-between">
          <Button v-if="isTill" label="Stop using as till" icon="pi pi-trash" severity="danger" text :loading="tillForm.busy" @click="removeTill" />
          <span v-else />
          <Button type="submit" :label="isTill ? 'Save' : 'Set up'" icon="pi pi-check" :loading="tillForm.busy" data-test="till-save" />
        </div>
      </form>
    </Dialog>
    <Dialog v-model:visible="pinDlg" header="My till PIN" modal :style="{ width: '380px' }" :breakpoints="{ '480px': '95vw' }" data-test="pin-dlg">
      <form class="stack" @submit.prevent="savePin">
        <div class="small muted">Your 4-digit PIN for signing in on tills (tap your name, type the PIN).</div>
        <div v-if="auth.user?.hasPin" class="field"><label>Current PIN</label><InputText v-model="pinForm.current" type="password" inputmode="numeric" maxlength="4" autocomplete="off" required @input="pinForm.current = digits4(pinForm.current)" /></div>
        <div class="field"><label>New PIN</label><InputText v-model="pinForm.next" type="password" inputmode="numeric" maxlength="4" autocomplete="off" required data-test="pin-new" @input="pinForm.next = digits4(pinForm.next)" /></div>
        <div class="field"><label>New PIN again</label><InputText v-model="pinForm.again" type="password" inputmode="numeric" maxlength="4" autocomplete="off" required data-test="pin-again" @input="pinForm.again = digits4(pinForm.again)" /></div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save PIN" icon="pi pi-check" :loading="pinForm.busy" data-test="pin-save" /></div>
      </form>
    </Dialog>
    <PosPayment v-model:visible="payment" :parts="payParts" :amount-due="amountDue" :currency="cur" :busy="paying" :store-id="app.currentStoreId!" :khqr-enabled="!!(store as any)?.khqrAccountId" :wallet-card="cart.wallet" :voucher="cart.voucher" :khr-rate="khrRate" :partner="cart.partner" @pay="complete" @progress="payProgress = $event" />

    <!-- Receipt after sale -->
    <Dialog v-model:visible="receiptDlg" header="Sale complete" modal :style="{ width: '420px' }" :breakpoints="{ '480px': '100vw' }" @hide="focusSearch">
      <div v-if="receipt">
        <div v-if="Number(receipt.changeDue)" class="change-big" data-test="change-big">Change <b>{{ Number(receipt.changeKhr) ? [Number(receipt.changeUsd) ? m(receipt.changeUsd) : '', formatKhr(Number(receipt.changeKhr))].filter(Boolean).join(' + ') : m(receipt.changeDue) }}</b></div>
        <Message v-if="receipt.offline" severity="warn" :closable="false" size="small">Offline: saved on this device and will upload automatically.</Message>
        <div class="receipt-box"><PosReceipt :sale="receipt" :currency="cur" /></div>
        <div class="row mt">
          <Button label="Print" icon="pi pi-print" severity="secondary" class="w-full" :loading="printing" @click="printReceipt" />
          <Button label="New sale (Enter)" icon="pi pi-plus" class="w-full" autofocus @click="nextSale" />
        </div>
      </div>
    </Dialog>
    <div id="print-receipt"><PosReceipt v-if="receipt" :sale="receipt" :currency="cur" /></div>
    <!-- slips drawn off-screen, then printed (pictures of them go to QZ Tray) -->
    <div v-if="slipSale" class="slips-offscreen" aria-hidden="true">
      <div ref="slipCustomer" class="slip"><PosReceipt :sale="slipSale" :currency="cur" /></div>
      <div ref="slipCashier" class="slip"><PosReceipt :sale="slipSale" :currency="cur" copy-label="CASHIER COPY" /></div>
      <div v-for="(t, i) in slipTickets" :key="i" :ref="setKitchenEl(i)" class="slip"><KitchenTicket :sale="{ ...slipSale, items: t.items }" :station="t.name" :part="t.part" /></div>
    </div>

    <!-- Member -->
    <Dialog v-model:visible="custDlg" header="Loyalty member" modal :style="{ width: touch ? '760px' : '420px' }" :breakpoints="{ '800px': '98vw' }" @show="newCust.show = false; custField = 'code'">
      <form class="form" @submit.prevent="newCust.show ? createCustomer() : findCustomer()">
        <template v-if="!newCust.show">
          <div class="field"><label>Phone number or member card</label><InputText v-model="custCode" autofocus :inputmode="touch ? 'none' : undefined"
            :class="{ 'kb-target': touch }" @focus="custField = 'code'" /></div>
          <Button v-if="!touch" type="submit" label="Find" icon="pi pi-search" :loading="custBusy" />
        </template>
        <template v-else>
          <Message severity="info" :closable="false" size="small">No member found. Register a new one:</Message>
          <div class="field"><label>Name *</label><InputText v-model="newCust.name" required autofocus :inputmode="touch ? 'none' : undefined"
            :class="{ 'kb-target': touch && custField === 'name' }" @focus="custField = 'name'" /></div>
          <div class="field"><label>Phone</label><InputText v-model="newCust.phone" :inputmode="touch ? 'none' : undefined"
            :class="{ 'kb-target': touch && custField === 'phone' }" @focus="custField = 'phone'" /></div>
          <div class="field"><label for="new-card">Member card</label><InputText id="new-card" v-model="newCust.card" maxlength="30" placeholder="Tap the card on the reader, or leave empty" @keydown.enter.prevent
            :class="{ 'kb-target': touch && custField === 'card' }" @focus="custField = 'card'" /><span class="hint">Empty = a card number is made for the member.</span></div>
          <div class="row" style="justify-content: flex-end">
            <Button label="Back" text severity="secondary" @click="newCust.show = false" />
            <Button v-if="!touch" type="submit" label="Register member" icon="pi pi-user-plus" />
          </div>
        </template>
        <TouchKeyboard v-if="touch" v-model="custKbValue" :enter-label="newCust.show ? 'Register' : 'Find'" data-test="cust-kb"
          @enter="newCust.show ? createCustomer() : findCustomer()" @close="custDlg = false" />
      </form>
    </Dialog>

    <!-- Sale discount -->
    <Dialog v-model:visible="cashDlg" header="Cash in / out of the drawer" modal :style="{ width: '420px' }">
      <form class="form" @submit.prevent="saveCash">
        <SelectButton v-model="cashForm.type" :options="[{ l: 'Cash out', v: 'PAY_OUT' }, { l: 'Cash in', v: 'PAY_IN' }]" option-label="l" option-value="v" :allow-empty="false" />
        <SelectButton v-if="khrRate" v-model="cashForm.currency" :options="[{ l: 'Dollars', v: 'USD' }, { l: 'Riel', v: 'KHR' }]" option-label="l" option-value="v" :allow-empty="false" />
        <div class="field"><label>Amount</label>
          <InputNumber v-if="cashForm.currency === 'KHR'" v-model="cashForm.amount" :min="0" :step="100" prefix="៛" fluid autofocus
            :pt="noOsKeyboard" :class="{ 'pad-target': touch && cashField === 'amount' }" @focus="cashField = 'amount'" @click="cashField = 'amount'" />
          <InputNumber v-else v-model="cashForm.amount" :min="0" :min-fraction-digits="2" :max-fraction-digits="2" fluid autofocus
            :pt="noOsKeyboard" :class="{ 'pad-target': touch && cashField === 'amount' }" @focus="cashField = 'amount'" @click="cashField = 'amount'" />
        </div>
        <NumPad v-if="touch && cashField === 'amount'" v-model="cashForm.amount" :decimals="cashForm.currency === 'KHR' ? 0 : 2" enter-label="Next" data-test="cash-pad"
          @enter="toCashReason" />
        <div class="field"><label for="cash-reason">Reason *</label><InputText id="cash-reason" @focus="cashField = 'text'" v-model="cashForm.reason" maxlength="200" :placeholder="cashForm.type === 'PAY_OUT' ? 'Ice delivery, bank drop…' : 'Extra float, change from the bank…'" /></div>
        <small v-if="cashForm.type === 'PAY_OUT' && auth.role === 'CASHIER' && (store as any)?.cashOutNeedsApproval !== false" class="muted">Cash out needs a manager PIN.</small>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="cashDlg = false" />
          <Button type="submit" :label="cashForm.type === 'PAY_OUT' ? 'Take out' : 'Put in'" icon="pi pi-check" :loading="cashForm.busy" />
        </div>
      </form>
    </Dialog>
    <ManagerApproval v-model:visible="cashApprDlg" :store-id="app.currentStoreId" action="CASH_OUT" :amount="cashUsdValue" :reason="cashForm.reason"
      :message="`Cash out ${cashForm.currency === 'KHR' ? formatKhr(cashForm.amount) : m(cashForm.amount)}: ${cashForm.reason}`" @approved="(a) => doSaveCash(a.approvalId)" />

    <Dialog v-model:visible="xDlg" header="X report" modal :style="{ width: '440px' }" :breakpoints="{ '480px': '96vw' }">
      <RegisterReport v-if="xReport" :report="xReport" />
      <div class="row mt no-print" style="justify-content: flex-end">
        <Button v-if="canCloseShift" label="Close shift" icon="pi pi-stop" severity="danger" outlined data-test="close-shift" @click="startCloseShift" />
        <Button label="Print" icon="pi pi-print" @click="printX" />
      </div>
    </Dialog>
    <Dialog v-model:visible="closeDlg" :header="closed ? 'Shift closed' : 'Close shift'" modal :closable="!closed" :style="{ width: touch ? '440px' : '400px' }" :breakpoints="{ '480px': '96vw' }" @hide="closed && finishClose()">
      <form v-if="!closed" class="form" @submit.prevent="doCloseShift">
        <p class="small muted" style="margin: 0">Count the money in the drawer and enter it. After closing, nothing more can be sold on this shift.</p>
        <div class="field"><label>{{ closeHasKhr ? 'Dollars counted in the drawer' : 'Cash counted in the drawer' }}</label>
          <InputNumber v-model="closeForm.cash" :min="0" :min-fraction-digits="2" :max-fraction-digits="2" placeholder="0.00" fluid autofocus data-test="close-usd"
            :pt="noOsKeyboard" :class="{ 'pad-target': touch && closeField === 'usd' }" @focus="closeField = 'usd'" @click="closeField = 'usd'" /></div>
        <div v-if="closeHasKhr" class="field"><label>Riel counted</label>
          <InputNumber v-model="closeForm.khr" :min="0" :step="100" prefix="៛" placeholder="៛0" fluid data-test="close-khr"
            :pt="noOsKeyboard" :class="{ 'pad-target': touch && closeField === 'khr' }" @focus="closeField = 'khr'" @click="closeField = 'khr'" /></div>
        <div class="field"><label>Note</label><InputText v-model="closeForm.note" maxlength="200" placeholder="Optional" /></div>
        <NumPad v-if="touch" v-model="closePadValue" :decimals="closeField === 'usd' ? 2 : 0" enter-label="Close" @enter="doCloseShift" />
        <div v-if="!touch" class="row" style="justify-content: flex-end"><Button type="submit" label="Close shift" icon="pi pi-stop" severity="danger" :loading="closeForm.busy" data-test="close-confirm" /></div>
      </form>
      <div v-else class="form close-result" data-test="close-result">
        <Message :severity="Number(closed.difference) === 0 ? 'success' : 'warn'" :closable="false">
          Expected {{ m(closed.expectedCash) }}, counted {{ m(closed.closingCash) }}.
          {{ Number(closed.difference) === 0 ? 'The drawer balances.' : `Difference: ${m(closed.difference)}` }}
        </Message>
        <Message v-if="closed.differenceKhr !== null && closed.differenceKhr !== undefined" :severity="closed.differenceKhr === 0 ? 'success' : 'warn'" :closable="false">
          Riel: expected {{ formatKhr(closed.expectedKhr) }}, counted {{ formatKhr(closed.closingKhr) }}.
          {{ closed.differenceKhr === 0 ? 'Balances.' : `Difference: ${formatKhr(closed.differenceKhr)}` }}
        </Message>
        <div v-if="xReport" class="no-print close-report"><RegisterReport :report="xReport" /></div>
        <div class="row" style="justify-content: flex-end">
          <Button v-if="xReport" label="Print" icon="pi pi-print" severity="secondary" @click="printX" />
          <Button label="Done" icon="pi pi-check" data-test="close-done" @click="finishClose" />
        </div>
      </div>
    </Dialog>
    <Dialog v-model:visible="discardDlg" header="Delete offline sale" modal :style="{ width: '420px' }" :breakpoints="{ '480px': '96vw' }">
      <form v-if="discardItem" class="form" @submit.prevent="askDiscardPin">
        <Message severity="warn" :closable="false" size="small">
          {{ discardItem.receipt.receiptNo }} · {{ m(discardItem.receipt.total) }} will not be recorded as a sale. A manager must approve, and the deletion is recorded.
        </Message>
        <div class="field"><label for="discard-reason">Why?</label>
          <InputText id="discard-reason" v-model="discardReason" maxlength="200" autofocus placeholder="e.g. customer did not pay, test sale" /></div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="discardDlg = false" />
          <Button type="submit" label="Manager PIN" icon="pi pi-lock" severity="danger" />
        </div>
      </form>
    </Dialog>
    <ManagerApproval v-model:visible="discardApprDlg" :store-id="discardItem?.body.storeId ?? app.currentStoreId" action="DISCARD_OFFLINE"
      :amount="discardItem ? Math.round(Number(discardItem.receipt.total) * 100) / 100 || undefined : undefined" :reason="discardReason"
      :message="`Delete offline sale ${discardItem?.receipt.receiptNo} (${m(discardItem?.receipt.total ?? 0)}): ${discardReason}`" @approved="(a) => doDiscard(a.approvalId)" />
    <ManagerApproval v-model:visible="approvalDlg" :store-id="app.currentStoreId" action="DISCOUNT" :percent="manualPercent"
      :message="`Discount of ${manualPercent}% (${m(manualAmount)}) is above the cashier limit of ${discountLimit}%.`" @approved="onApproved" />
    <Dialog v-model:visible="discDlg" header="Discount on whole sale" modal :style="{ width: '380px' }">
      <form class="form" @submit.prevent="applyDiscount">
        <SelectButton v-model="disc.type" :options="[{ l: 'Amount', v: 'amount' }, { l: 'Percent', v: 'percent' }]" option-label="l" option-value="v" :allow-empty="false" />
        <InputNumber v-model="disc.value" :min="0" :max="disc.type === 'percent' ? 100 : undefined" :max-fraction-digits="2" :suffix="disc.type === 'percent' ? ' %' : ''" fluid autofocus
          :pt="noOsKeyboard" :class="{ 'pad-target': touch }" />
        <NumPad v-if="touch" v-model="disc.value" :decimals="2" :max="disc.type === 'percent' ? 100 : undefined" enter-label="Apply" data-test="disc-pad" @enter="applyDiscount" />
        <small v-if="auth.role === 'CASHIER' && discountLimit < 100" class="muted">Up to {{ discountLimit }}% without a manager. More needs a manager PIN when paying.</small>
        <div class="row" style="justify-content: flex-end">
          <Button label="Remove" text severity="secondary" @click="disc.value = 0; applyDiscount()" />
          <Button v-if="!touch" type="submit" label="Apply" />
        </div>
      </form>
    </Dialog>

    <!-- Line edit -->
    <Dialog v-model:visible="lineDlg" :header="cart.lines[lineEdit.index]?.name" modal :style="{ width: '380px' }" @show="lineField = 'qty'">
      <form class="form" @submit.prevent="saveLine">
        <div class="field"><label>Quantity ({{ cart.lines[lineEdit.index]?.unit }})</label><InputNumber v-model="lineEdit.quantity" :min="0" :max-fraction-digits="3" fluid autofocus
          :pt="noOsKeyboard" :class="{ 'pad-target': touch && lineField === 'qty' }" @focus="lineField = 'qty'" @click="lineField = 'qty'" /></div>
        <div class="field"><label>Discount on this line (amount)</label><InputNumber v-model="lineEdit.discount" :min="0" :min-fraction-digits="2" :max-fraction-digits="2" fluid
          :pt="noOsKeyboard" :class="{ 'pad-target': touch && lineField === 'disc' }" @focus="lineField = 'disc'" @click="lineField = 'disc'" /></div>
        <NumPad v-if="touch" v-model="linePadValue" :decimals="lineField === 'qty' ? 3 : 2" enter-label="Save" data-test="line-pad" @enter="saveLine" />
        <div class="row" style="justify-content: flex-end">
          <Button label="Remove item" text severity="danger" @click="lineEdit.quantity = 0; saveLine()" />
          <Button v-if="!touch" type="submit" label="Save" />
        </div>
      </form>
    </Dialog>

    <!-- Held sales -->
    <Dialog v-model:visible="soldDlg" header="Sold out for delivery partners" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }" @hide="focusSearch">
      <p class="small muted" style="margin-top: 0">These products are not offered on Grab / foodpanda… orders in this store. Walk-in customers can still buy them.
        Remember to also switch them off in the partner's app.</p>
      <div v-if="partnerSoldOut.length" class="sold-list" data-test="soldout-list">
        <div v-for="p in partnerSoldOut" :key="p.id" class="sold-row">
          <span><b>{{ localName(p as any) }}</b> <span class="mono small muted">{{ p.sku }}</span></span>
          <Button label="Back on" icon="pi pi-replay" size="small" outlined :loading="soldBusy === p.id" data-test="soldout-off" @click="setPartnerSoldOut(p, false)" />
        </div>
      </div>
      <div v-else class="small muted">Nothing sold out for delivery partners.</div>
      <label for="sold-search" class="small muted mt" style="display: block">Add a product</label>
      <InputText id="sold-search" v-model="soldSearch" autocomplete="off" placeholder="Name or SKU" class="w-full" data-test="soldout-search" />
      <div v-if="soldMatches.length" class="sold-list mt">
        <div v-for="p in soldMatches" :key="p.id" class="sold-row">
          <span>{{ localName(p as any) }} <span class="mono small muted">{{ p.sku }}</span></span>
          <Button label="Sold out" icon="pi pi-ban" size="small" severity="danger" outlined :loading="soldBusy === p.id" data-test="soldout-on" @click="setPartnerSoldOut(p, true)" />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:visible="ridersDlg" header="Riders" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }" @hide="focusSearch">
      <div v-if="!riderOrders.length" class="small muted">No delivery partner orders waiting.</div>
      <div v-else class="sold-list" data-test="riders-list">
        <div v-for="o in riderOrders" :key="o.id" class="sold-row">
          <span>
            <b>{{ o.partner.code }} #{{ o.partnerOrderNo }}</b> <span class="small muted">{{ o.receiptNo }}</span>
            <div class="small" :class="o.kitchenStatus === 'READY' ? 'rider-ready' : 'muted'">
              {{ o.kitchenStatus === 'READY' ? `Ready: waiting for the rider · ${riderWait(o)} min` : o.kitchenStatus === 'PREPARING' ? 'Being made' : 'New: not started' }}
            </div>
          </span>
          <Button v-if="o.kitchenStatus === 'READY'" label="Picked up" icon="pi pi-check" size="small" data-test="rider-picked" @click="riderPickedUp(o)" />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:visible="findDlg" header="Find a sale" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }" @hide="focusSearch">
      <form class="find-form" data-test="find-dlg" @submit.prevent="doFind">
        <label for="find-text" class="small muted">Receipt number, or the order number from the partner's app (Grab, foodpanda…)</label>
        <div class="row">
          <InputText id="find-text" v-model="findText" maxlength="60" autocomplete="off" autofocus placeholder="e.g. PP01-00000123 or GF-1234" class="grow" data-test="find-text" />
          <Button type="submit" icon="pi pi-search" label="Find" :loading="finding" data-test="find-go" />
        </div>
      </form>
      <div v-if="findRows && !findRows.length" class="small muted mt" data-test="find-none">No sale in this store with that number.</div>
      <div v-else-if="findRows" class="find-list mt">
        <button v-for="s in findRows" :key="s.id" type="button" class="find-row" data-test="find-row" @click="openFound(s)">
          <span><b class="mono">{{ s.receiptNo }}</b><span v-if="s.partner" class="small"> · {{ s.partner.code }} #{{ s.partnerOrderNo }}</span>
            <Tag v-if="s.status !== 'COMPLETED'" :value="s.status" severity="secondary" class="ml" /></span>
          <span class="small muted">{{ new Date(s.createdAt).toLocaleString() }}</span>
          <b>{{ m(s.amountDue ?? s.total) }}</b>
        </button>
      </div>
    </Dialog>

    <Dialog v-model:visible="partnerDlg" header="Delivery partner order" modal :style="{ width: '480px' }" :breakpoints="{ '520px': '96vw' }" @hide="focusSearch">
      <form class="partner-form" data-test="partner-dlg" @submit.prevent="confirmPartner">
        <span class="small muted">Partner</span>
        <div class="partner-picks">
          <button v-for="p in activePartners" :key="p.id" type="button" class="partner-pick" :class="{ on: partnerPick === p.id }" :aria-pressed="partnerPick === p.id" data-test="partner-pick" @click="partnerPick = p.id; partnerNoInput?.$el?.focus?.()">
            <b>{{ p.code }}</b><span>{{ p.name }}</span>
          </button>
        </div>
        <label for="partner-no" class="small muted">Order number from the partner's app *</label>
        <InputText id="partner-no" ref="partnerNoInput" v-model="partnerNo" maxlength="40" autocomplete="off" class="partner-no" placeholder="e.g. GF-1234" data-test="partner-no" />
        <span class="small muted">The cart is priced with the partner's prices. Payment: paid by the partner.</span>
        <div class="row table-actions">
          <Button v-if="cart.partner" label="Walk-in sale" severity="secondary" outlined @click="clearPartner(); partnerDlg = false" />
          <Button type="submit" :label="partnerPick && partnerNo.trim() ? `OK · ${activePartners.find((x) => x.id === partnerPick)?.code} #${partnerNo.trim()}` : 'OK'" icon="pi pi-check" class="table-ok" :loading="checkingPartnerNo" data-test="partner-ok" />
        </div>
      </form>
    </Dialog>

    <Dialog v-model:visible="tableDlg" :header="tableFor === 'DINE_IN' ? 'Dine-in · table number' : 'Takeaway · number'" modal :style="{ width: '400px' }" :breakpoints="{ '440px': '96vw' }" @hide="focusSearch">
      <form class="table-pad" @submit.prevent="confirmTable">
        <label for="table-no" class="small muted">{{ tableFor === 'DINE_IN' ? 'Table number' : 'Takeaway number (tag or buzzer)' }}</label>
        <input id="table-no" ref="tableInput" v-model="tableText" class="table-input" maxlength="20" autocomplete="off"
          :inputmode="touch ? 'none' : 'numeric'" placeholder="–" aria-describedby="table-hint" />
        <span id="table-hint" class="small muted">Tap the numbers, or type with the keyboard.</span>
        <div class="tkeys">
          <button v-for="k in ['1', '2', '3', '4', '5', '6', '7', '8', '9']" :key="k" type="button" class="tkey" @click="tableKey(k)">{{ k }}</button>
          <button type="button" class="tkey muted-key" aria-label="Delete last digit" @click="tableKey('back')"><i class="pi pi-delete-left" /></button>
          <button type="button" class="tkey" @click="tableKey('0')">0</button>
          <button type="button" class="tkey muted-key" aria-label="Clear" @click="tableKey('clear')">C</button>
        </div>
        <div class="row table-actions">
          <Button :label="tableFor === 'DINE_IN' ? 'No table' : 'No number'" severity="secondary" outlined @click="tableText = ''; confirmTable()" />
          <Button type="submit" :label="tableText.trim() ? `OK · ${tableFor === 'DINE_IN' ? 'Table ' : '#'}${tableText.trim()}` : 'OK'" icon="pi pi-check" class="table-ok" />
        </div>
      </form>
    </Dialog>

    <Dialog v-model:visible="heldDlg" :header="`Held bills (${held.length})`" modal class="list-dlg" :style="{ width: '860px' }" :breakpoints="{ '900px': '96vw' }">
      <div v-if="!held.length" class="muted c" style="padding: 24px">No held bills. Use Hold to park a sale and serve the next customer.</div>
      <template v-else>
        <SelectButton v-model="heldTab" :options="heldTabs" option-label="l" option-value="v" :allow-empty="false" class="held-tabs" data-test="held-tabs" />
        <p v-if="cart.lines.length" class="small muted" style="margin: 8px 0 0">Recall puts the sale now in the cart on hold first.</p>
        <div class="hlist held-scroll" data-test="held-list">
          <div v-for="{ h, i, sum, qty: n } in heldView.filter((x) => heldIn(x.h))" :key="h.clientRef" class="hrow" data-test="held-card">
            <span class="lpill" :class="heldKind(h).toLowerCase()" :data-kind="heldKind(h)"><i :class="heldIcon[heldKind(h)]" /> {{ heldLabel(h) }}</span>
            <div class="hwho">
              <b>{{ h.customer ? h.customer.name : 'Walk-in' }}</b>
              <span class="small muted">{{ qty(n) }} item(s) · {{ hhmm(h.heldAt ?? h.startedAt) }} · {{ ago(h.heldAt ?? h.startedAt) }}</span>
            </div>
            <b class="htot num">{{ sum ? m(sum.total) : '—' }}</b>
            <div class="hact">
              <Button label="Detail" icon="pi pi-list" text size="small" severity="secondary" @click="heldDetail = h.clientRef" />
              <Button label="Recall" icon="pi pi-replay" size="small" @click="recall(i)" />
            </div>
          </div>
          <div v-if="!heldView.some((x) => heldIn(x.h))" class="muted c small" style="padding: 16px">No held bills of this type.</div>
        </div>
      </template>
    </Dialog>

    <Dialog :visible="!!heldDetail" header="Held bill" modal class="list-dlg" :style="{ width: '760px' }" :breakpoints="{ '800px': '96vw' }" @update:visible="(v) => { if (!v) heldDetail = null; }">
      <div v-for="{ h, i, sum, qty: n } in heldView.filter((x) => x.h.clientRef === heldDetail)" :key="h.clientRef" class="lcard" data-test="held-detail">
        <div class="lhead">
          <div class="lwho">
            <b class="lname">{{ h.customer ? h.customer.name : 'Walk-in customer' }}</b>
            <span v-if="h.customer?.phone" class="muted small">{{ h.customer.phone }}</span>
            <Tag v-if="h.customer" :value="`${h.customer.points} pts`" severity="secondary" />
          </div>
          <div class="ltags">
            <span class="lpill" :class="heldKind(h).toLowerCase()"><i :class="heldIcon[heldKind(h)]" />
              {{ heldLabel(h) }}</span>
            <Tag v-if="h.onlineOrderId" value="Online order" severity="info" />
          </div>
          <div class="small muted lmeta">
            Held {{ hhmm(h.heldAt ?? h.startedAt) }} · {{ ago(h.heldAt ?? h.startedAt) }}<span v-if="h.heldBy"> · by {{ h.heldBy }}</span> · {{ h.lines.length }} line(s), {{ qty(n) }} item(s)
          </div>
        </div>
        <table class="litems">
          <tr v-for="(l, j) in h.lines" :key="j">
            <td class="lq">{{ qty(l.quantity) }} ×</td>
            <td>
              <b>{{ localName(l) }}</b><span v-if="l.nameKm && localName(l) !== l.nameKm" class="muted small"> · {{ l.nameKm }}</span>
              <div v-if="l.modifiers?.length" class="small muted">{{ optionsText(l.modifiers, true) }}</div>
              <div v-if="l.note" class="small lnote-i">Note: {{ l.note }}</div>
              <div v-if="sum?.promo[j]?.name" class="small good">★ {{ sum.promo[j].name }}</div>
            </td>
            <td class="lr muted small">{{ m(l.price) }}</td>
            <td class="lr"><span v-if="sum && sum.lineDiscount[j]" class="small neg">−{{ m(sum.lineDiscount[j]) }} </span>{{ m(Number(l.price) * l.quantity - (sum?.lineDiscount[j] ?? 0)) }}</td>
          </tr>
        </table>
        <div v-if="h.note" class="lnote"><i class="pi pi-comment" /> {{ h.note }}</div>
        <div class="lchips">
          <Tag v-if="h.coupon" :value="`Coupon ${h.coupon.code}`" severity="secondary" />
          <Tag v-if="h.voucher" :value="`Voucher ${h.voucher.code}`" severity="secondary" />
          <Tag v-if="h.wallet" value="Wallet card" severity="secondary" />
          <Tag v-if="h.redeemPoints" :value="`${h.redeemPoints} points used`" severity="secondary" />
          <Tag v-if="h.discount || h.discountPercent" :value="`Sale discount ${h.discountPercent ? h.discountPercent + '%' : m(h.discount)}`" severity="secondary" />
          <Tag v-if="h.approval" :value="`Approved by ${h.approval.manager}`" severity="success" />
        </div>
        <div class="lfoot">
          <div v-if="sum" class="small muted ltot">
            Subtotal {{ m(sum.subtotal) }}<span v-if="sum.discount"> · Discount −{{ m(sum.discount) }}</span><span v-if="sum.points"> · Points −{{ m(sum.points) }}</span> · Tax {{ m(sum.tax) }}
          </div>
          <div class="lbig">Total <b>{{ sum ? m(sum.total) : '—' }}</b></div>
          <div class="row lact">
            <Button label="Void" icon="pi pi-ban" text severity="danger" @click="openVoidHeld(h.clientRef)" />
            <Button label="Transfer" icon="pi pi-arrow-right-arrow-left" severity="secondary" outlined @click="openTransfer(h.clientRef)" />
            <Button label="Recall" icon="pi pi-replay" @click="recall(i)" />
          </div>
        </div>
      </div>
    </Dialog>

    <!-- Transfer a held bill -->
    <Dialog v-model:visible="transferDlg" header="Transfer bill" modal :style="{ width: '480px' }" :breakpoints="{ '520px': '96vw' }">
      <div v-if="transferFrom" class="form">
        <p class="small muted" style="margin: 0">From <b>{{ heldLabel(transferFrom) }}</b> · {{ transferFrom.lines.length }} line(s)</p>
        <h4 class="tr-h">Move to another table or number</h4>
        <form class="row" style="gap: 8px; align-items: flex-end; flex-wrap: wrap" @submit.prevent="moveHeld">
          <SelectButton v-model="transfer.type" :options="[{ v: 'DINE_IN', l: 'Dine-in' }, { v: 'TAKEAWAY', l: 'Takeaway' }]" option-label="l" option-value="v" :allow-empty="false" />
          <div class="field" style="flex: 1; min-width: 110px"><label for="tr-no">{{ transfer.type === 'DINE_IN' ? 'Table' : 'Number' }}</label>
            <InputText id="tr-no" v-model="transfer.no" maxlength="20" inputmode="numeric" autocomplete="off" placeholder="–" data-test="transfer-no" /></div>
          <Button type="submit" label="Move" icon="pi pi-arrow-right" data-test="transfer-move" />
        </form>
        <h4 class="tr-h">Or merge into another held bill</h4>
        <Message v-if="mergeBlock" severity="info" :closable="false" size="small">This bill has {{ mergeBlock }}, so it cannot be merged. Merge the other bill into this one instead.</Message>
        <div v-else-if="!mergeTargets.length" class="small muted">No other held bills.</div>
        <div v-else class="hlist">
          <button v-for="x in mergeTargets" :key="x.h.clientRef" type="button" class="hrow hpick" data-test="merge-target" @click="mergeHeld(x.h.clientRef)">
            <span class="lpill" :class="heldKind(x.h).toLowerCase()">{{ heldLabel(x.h) }}</span>
            <span class="hwho small muted">{{ x.h.customer ? x.h.customer.name : 'Walk-in' }} · {{ qty(x.qty) }} item(s)</span>
            <b class="htot num">{{ x.sum ? m(x.sum.total) : '—' }}</b>
          </button>
        </div>
      </div>
    </Dialog>

    <!-- Void a held bill -->
    <Dialog v-model:visible="voidHeldDlg" header="Void held bill" modal :style="{ width: '420px' }" :breakpoints="{ '480px': '96vw' }">
      <form v-if="voidHeldItem" class="form" @submit.prevent="askVoidHeldPin">
        <Message severity="warn" :closable="false" size="small">
          {{ heldLabel(voidHeldItem.h) }} · {{ qty(voidHeldItem.qty) }} item(s) · {{ m(voidHeldTotal) }} will be removed. A manager must approve, and the void is recorded.
        </Message>
        <div class="field"><label for="void-held-reason">Why?</label>
          <InputText id="void-held-reason" v-model="voidHeldReason" maxlength="200" autofocus placeholder="e.g. customer left, wrong order" /></div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="voidHeldDlg = false" />
          <Button type="submit" label="Manager PIN" icon="pi pi-lock" severity="danger" />
        </div>
      </form>
    </Dialog>
    <ManagerApproval v-model:visible="voidHeldApprDlg" :store-id="app.currentStoreId" action="VOID_HELD" :amount="voidHeldTotal || undefined" :reason="voidHeldReason"
      :message="`Void held bill ${voidHeldItem ? heldLabel(voidHeldItem.h) : ''} (${m(voidHeldTotal)}): ${voidHeldReason}`" @approved="(a) => doVoidHeld(a.approvalId)" />

    <!-- Split the bill -->
    <Dialog v-model:visible="splitDlg" header="Split bill" modal :style="{ width: '560px' }" :breakpoints="{ '600px': '96vw' }">
      <div class="form">
        <SelectButton v-model="splitMode" :options="SPLIT_MODES" option-label="l" option-value="v" :allow-empty="false" data-test="split-mode" />
        <template v-if="splitMode === 'ITEMS'">
          <p class="small muted" style="margin: 0">Choose what moves to a <b>new bill</b>. The new bill goes on hold; pay this one first, then recall the other.</p>
          <div class="hlist">
            <div v-for="(l, i) in cart.lines" :key="i" class="hrow split-row">
              <div class="hwho"><b>{{ localName(l) }}</b><span v-if="l.modifiers?.length" class="small muted">{{ optionsText(l.modifiers, true) }}</span>
                <span class="small muted">{{ qty(l.quantity) }} on this bill</span></div>
              <div class="split-step">
                <Button icon="pi pi-minus" text rounded size="small" :disabled="!splitMove[i]" aria-label="Less" @click="splitAdd(i, -1)" />
                <b class="num" data-test="split-qty">{{ qty(splitMove[i] ?? 0) }}</b>
                <Button icon="pi pi-plus" text rounded size="small" :disabled="(splitMove[i] ?? 0) >= l.quantity" aria-label="More" data-test="split-more" @click="splitAdd(i, 1)" />
              </div>
            </div>
          </div>
          <small v-if="splitAll" class="neg">Leave at least one item on this bill.</small>
          <small v-if="cart.customer || cart.coupon || cart.discount || cart.discountPercent || cart.redeemPoints" class="muted">Member, coupon, points and sale discount stay on this bill.</small>
          <div class="row" style="justify-content: flex-end">
            <Button label="Cancel" text severity="secondary" @click="splitDlg = false" />
            <Button :label="`Move ${qty(splitMovedQty)} item(s) to a new bill`" icon="pi pi-clone" :disabled="!splitMovedQty || splitAll" data-test="split-items" @click="doSplitItems" />
          </div>
        </template>
        <template v-else>
          <p class="small muted" style="margin: 0">Each person pays an equal part of {{ m(amountDue) }}, with any method. One receipt lists every payment.</p>
          <div class="row split-eq">
            <Button icon="pi pi-minus" severity="secondary" outlined :disabled="splitPeople <= 2" aria-label="Fewer people" @click="splitPeople--" />
            <div class="c"><b class="num big-n" data-test="split-people">{{ splitPeople }}</b><div class="small muted">people</div></div>
            <Button icon="pi pi-plus" severity="secondary" outlined :disabled="splitPeople >= 20" aria-label="More people" @click="splitPeople++" />
            <div class="c" style="margin-left: auto"><b class="num">{{ m(Math.floor(amountDue * 100 / splitPeople) / 100) }}</b><div class="small muted">each (about)</div></div>
          </div>
          <div class="row" style="justify-content: flex-end">
            <Button label="Cancel" text severity="secondary" @click="splitDlg = false" />
            <Button :label="`Pay in ${splitPeople} parts`" icon="pi pi-wallet" data-test="split-equal" @click="doSplitEqual" />
          </div>
        </template>
      </div>
    </Dialog>

    <!-- Shift -->
    <Dialog v-model:visible="shiftDlg" header="Open your shift" modal :style="{ width: '380px' }">
      <form class="form" @submit.prevent="openShift">
        <div class="row" style="justify-content: space-between; gap: 10px">
          <p class="muted" style="margin: 0">Count the cash in the drawer before you start selling.</p>
          <KeyboardToggle label="Keypad" />
        </div>
        <div class="field"><label>{{ khrRate ? 'Opening cash (dollars)' : 'Opening cash' }}</label><InputNumber v-model="openingCash" :min="0" :min-fraction-digits="2" fluid autofocus
          :pt="noOsKeyboard" :class="{ 'pad-target': touch && shiftField === 'usd' }" @focus="shiftField = 'usd'" @click="shiftField = 'usd'" /></div>
        <div v-if="khrRate" class="field"><label>Opening riel</label><InputNumber v-model="openingKhr" :min="0" :step="100" prefix="៛" fluid
          :pt="noOsKeyboard" :class="{ 'pad-target': touch && shiftField === 'khr' }" @focus="shiftField = 'khr'" @click="shiftField = 'khr'" /></div>
        <NumPad v-if="touch" v-model="shiftPadValue" :decimals="shiftField === 'usd' ? 2 : 0" enter-label="Open" @enter="openShift" />
        <Button v-if="!touch" type="submit" label="Open shift" icon="pi pi-play" />
      </form>
    </Dialog>

    <!-- Online orders -->
    <Dialog v-model:visible="onlineDlg" :header="`Online orders (${onlineOrders.length})`" modal class="list-dlg" :style="{ width: '960px' }" :breakpoints="{ '1000px': '96vw' }">
      <div v-if="!onlineOrders.length" class="muted c" style="padding: 24px">No online orders waiting. Paid KHQR orders go straight to the barista screen.</div>
      <div v-else class="list-sum small">
        <span><b>{{ onlineCount('PAY_AT_COUNTER') }}</b> pay at the counter</span>
        <span><b>{{ onlineCount('PENDING_PAYMENT') }}</b> waiting for KHQR</span>
        <span v-if="onlineCount('FAILED')" class="neg"><b>{{ onlineCount('FAILED') }}</b> with a problem</span>
        <span class="muted">Oldest first</span>
      </div>
      <div v-for="o in onlineSorted" :key="o.id" class="lcard" :class="{ bad: o.status === 'FAILED' }" data-test="online-card">
        <div class="lhead">
          <div class="lwho">
            <b class="lname">{{ o.customerName }}</b>
            <span v-if="o.phone" class="muted small"><i class="pi pi-phone" style="font-size: 11px" /> {{ o.phone }}</span>
            <Tag v-if="o.member" value="Member" severity="info" />
          </div>
          <div class="ltags">
            <span class="lpill" :class="o.orderType === 'DINE_IN' ? 'dine' : 'take'"><i :class="o.orderType === 'DINE_IN' ? 'pi pi-users' : 'pi pi-shopping-bag'" />
              {{ o.orderType === 'DINE_IN' ? `Dine-in${o.tableNo ? ' · Table ' + o.tableNo : ''}` : 'Pickup' }}</span>
            <Tag :value="ONLINE_STATUS[o.status]?.label ?? o.status" :severity="ONLINE_STATUS[o.status]?.sev ?? 'secondary'" />
          </div>
          <div class="small muted lmeta">
            Ordered {{ hhmm(o.createdAt) }} · {{ ago(o.createdAt) }} · {{ PAY_BY[o.payMethod] ?? o.payMethod }}
            <span v-if="o.status === 'PENDING_PAYMENT' && o.expiresAt"> · KHQR expires {{ hhmm(o.expiresAt) }}</span>
          </div>
        </div>
        <table class="litems">
          <tr v-for="(l, j) in o.lines" :key="j">
            <td class="lq">{{ qty(Number(l.quantity)) }} ×</td>
            <td>
              <b>{{ localName(l) }}</b><span v-if="l.nameKm && localName(l) !== l.nameKm" class="muted small"> · {{ l.nameKm }}</span>
              <div v-if="l.modifiers?.length" class="small muted">{{ optionsText(l.modifiers, true) }}</div>
              <div v-if="l.note" class="small lnote-i">Note: {{ l.note }}</div>
              <div v-if="l.promotion" class="small good">★ Promotion</div>
            </td>
            <td class="lr muted small">{{ l.unitPrice !== undefined ? m(l.unitPrice) : '' }}</td>
            <td class="lr"><span v-if="l.promotion" class="small neg">−{{ m(l.promotion.discount) }} </span>{{ l.unitPrice !== undefined ? m(Number(l.unitPrice) * Number(l.quantity) - Number(l.promotion?.discount ?? 0)) : '' }}</td>
          </tr>
        </table>
        <div v-if="o.note" class="lnote"><i class="pi pi-comment" /> {{ o.note }}</div>
        <div v-if="o.status === 'FAILED' && o.error" class="lnote bad-note"><i class="pi pi-exclamation-triangle" /> {{ o.error }}</div>
        <div class="lfoot">
          <div v-if="o.totals" class="small muted ltot">
            Subtotal {{ m(o.totals.subtotal) }}<span v-if="Number(o.totals.discountTotal)"> · Discount −{{ m(o.totals.discountTotal) }}</span><span v-if="o.couponCode"> · Coupon {{ o.couponCode }}</span><span v-if="o.redeemPoints"> · {{ o.redeemPoints }} points used</span> · Tax {{ m(o.totals.taxTotal) }}
          </div>
          <div class="lbig">To pay <b>{{ m(o.total) }}</b></div>
          <div class="row lact">
            <Button label="Cancel order" icon="pi pi-times" text severity="danger" @click="cancelOnline(o)" />
            <Button v-if="o.status === 'PAY_AT_COUNTER'" label="Take payment" icon="pi pi-wallet" @click="takeOnline(o)" />
            <Button v-else label="Payment received" icon="pi pi-check" severity="success" :loading="onlineBusy === o.id" v-tooltip.left="'Check the KHQR payment arrived in your bank app first'" @click="confirmOnline(o)" />
          </div>
        </div>
      </div>
    </Dialog>

    <!-- Gift voucher: sell -->
    <Dialog v-model:visible="sellDlg" header="Sell gift voucher" modal :style="{ width: '440px' }" @hide="focusSearch">
      <form v-if="sell.voucher" class="form" @submit.prevent="doSell">
        <div class="wallet-box row" style="justify-content: space-between"><span class="mono"><b>{{ sell.voucher.code }}</b></span><span>Value <b>{{ m(sell.voucher.value) }}</b></span></div>
        <div class="small muted">{{ sell.voucher.batch.name }}<span v-if="sell.voucher.expiresAt"> · expires {{ new Date(sell.voucher.expiresAt).toLocaleDateString() }}</span></div>
        <div class="field"><label>Customer pays {{ m(sell.voucher.value) }} by</label><SelectButton v-model="sell.method" :options="['CASH', 'KHQR', 'CARD', 'BANK_TRANSFER']" :option-label="(o: string) => humanize(o)" :allow-empty="false" /></div>
        <div v-if="sell.method !== 'CASH'" class="field"><label>Reference</label><InputText v-model="sell.reference" /></div>
        <Button type="submit" :label="`Received ${m(sell.voucher.value)}, activate voucher`" icon="pi pi-check" :loading="sell.busy" />
      </form>
    </Dialog>

    <!-- Wallet: activate -->
    <Dialog v-model:visible="actDlg" header="New wallet card" modal :style="{ width: '440px' }">
      <form v-if="act.card" class="form" @submit.prevent="doActivate">
        <Message severity="info" :closable="false">Card <span class="mono">{{ cardShort(act.card.cardNumber) }}</span> is not activated yet.</Message>
        <div class="field"><label>Serial number on the back *</label><InputText v-model="act.serial" required autofocus /></div>
        <div class="form-2">
          <div class="field"><label>Customer name *</label><InputText v-model="act.name" required /></div>
          <div class="field"><label>Phone</label><InputText v-model="act.phone" /></div>
        </div>
        <div class="field"><label>PIN (optional, 4-6 digits)</label><InputText v-model="act.pin" inputmode="numeric" maxlength="6" placeholder="The customer types it" /></div>
        <Button type="submit" label="Activate card" icon="pi pi-check" :loading="act.busy" />
      </form>
    </Dialog>

    <!-- Wallet: top up -->
    <Dialog v-model:visible="topDlg" header="Top up wallet card" modal :style="{ width: '460px' }" @hide="focusSearch">
      <form class="form" @submit.prevent="top.card ? doTopup() : findTopupCard()">
        <template v-if="!top.card">
          <div class="field"><label>Scan the wallet card</label><InputText v-model="top.code" autofocus placeholder="Card number" /></div>
          <Button type="submit" label="Find card" icon="pi pi-search" />
        </template>
        <template v-else>
          <div class="wallet-box row" style="justify-content: space-between">
            <span><b>{{ top.card.customer?.name ?? 'Wallet card' }}</b> <span class="mono muted">{{ cardShort(top.card.cardNumber) }}</span></span>
            <span>Balance <b>{{ m(top.card.balance) }}</b></span>
          </div>
          <div class="field"><label>Amount</label><InputNumber v-model="top.amount" :min="0.01" :min-fraction-digits="2" fluid autofocus
            :pt="noOsKeyboard" :class="{ 'pad-target': touch && topField === 'amount' }" @focus="topField = 'amount'" @click="topField = 'amount'" /></div>
          <NumPad v-if="touch && topField === 'amount'" v-model="top.amount" :decimals="2" enter-label="Top up" data-test="top-pad" @enter="doTopup" />
          <div class="row" style="flex-wrap: wrap"><Button v-for="a in [5, 10, 20, 50, 100]" :key="a" :label="m(a)" size="small" severity="secondary" outlined @click="top.amount = a" /></div>
          <div class="field"><label>Customer pays by</label><SelectButton v-model="top.method" :options="['CASH', 'KHQR', 'CARD', 'BANK_TRANSFER']" :option-label="(o: string) => humanize(o)" :allow-empty="false" /></div>
          <div v-if="top.method !== 'CASH'" class="field"><label>Reference (after checking the payment)</label><InputText v-model="top.reference" @focus="topField = 'text'" /></div>
          <div class="row" style="justify-content: space-between">
            <Button label="Other card" text severity="secondary" @click="top.card = null" />
            <Button type="submit" :label="`Top up ${m(top.amount)}`" icon="pi pi-check" :loading="top.busy" />
          </div>
          <small class="muted">New balance will be {{ m(Number(top.card.balance) + (top.amount || 0)) }}</small>
        </template>
      </form>
    </Dialog>

    <!-- Offline queue -->
    <Dialog v-model:visible="queueDlg" header="Sales waiting to upload" modal :style="{ width: '560px' }" :breakpoints="{ '640px': '100vw' }">
      <p class="muted" style="margin-top: 0">These sales were made offline and are saved on this device. They upload automatically when the internet is back.</p>
      <div v-for="q in queue" :key="q.clientRef" class="held">
        <div>
          <b class="mono">{{ q.receipt.receiptNo }}</b> · {{ m(q.receipt.total) }}
          <div class="small muted">{{ dateTime(q.createdAt) }} · {{ q.receipt.items.length }} item(s)</div>
          <div v-if="q.error" class="small neg">Rejected: {{ q.error }}</div>
        </div>
        <div class="row">
          <Button v-if="q.error" label="Retry" size="small" text @click="retryQueued(q.clientRef)" />
          <Button v-if="q.error" icon="pi pi-trash" text rounded severity="danger" aria-label="Delete" @click="discardQueued(q.clientRef)" />
        </div>
      </div>
      <div class="row mt" style="justify-content: flex-end">
        <Button label="Upload now" icon="pi pi-cloud-upload" :loading="syncingQueue" :disabled="!online" @click="syncNow" />
      </div>
    </Dialog>
  </div>
</template>

<style scoped>
.who-btn { border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; }
.who-btn:hover { text-decoration: underline; }
.khr-total { font-weight: 700; color: var(--text-2); }
.pos-screen { height: calc(100vh / var(--pos-zoom, 1)); height: calc(100dvh / var(--pos-zoom, 1)); display: flex; flex-direction: column; background: var(--bg); }

/* Top bar */
.bar { height: 60px; flex-shrink: 0; display: flex; align-items: center; gap: 10px; padding: 0 14px; background: var(--surface); border-bottom: 1px solid var(--border); box-shadow: var(--shadow); position: relative; z-index: 2; }
.back { color: var(--text-2); padding: 6px; border-radius: 8px; }
.back:hover { background: var(--bg); }
.logo { width: 36px; height: 36px; flex-shrink: 0; }
.logo img { display: block; width: 100%; height: 100%; }
.title { display: flex; flex-direction: column; line-height: 1.2; min-width: 0; }
.title b { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.who { font-size: 12px; color: var(--text-2); white-space: nowrap; }
.who .pi { font-size: 10px; }
.net { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; white-space: nowrap; }
.net .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.net.on { color: var(--good); background: color-mix(in srgb, var(--good) 12%, transparent); }
.net.off { color: #fff; background: var(--bad); animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .75; } }
.spacer { flex: 1; }
.tools { display: flex; align-items: center; gap: 2px; background: var(--bg); border: 1px solid var(--border); border-radius: 12px; padding: 3px; }
.tools :deep(.p-button) { border-radius: 9px; }
.shift-chip :deep(.p-button-label) { white-space: nowrap; }

.body { flex: 1; min-height: 0; display: grid; /* products 60% | cart 40% (the cart never narrower than 360px) */ grid-template-columns: minmax(0, 3fr) minmax(360px, 2fr); }

/* Products */
.catalog-panel { display: flex; flex-direction: column; min-height: 0; min-width: 0; padding: 14px; gap: 10px; }
.search { display: flex; align-items: center; gap: 10px; background: var(--surface); border: 2px solid var(--border); border-radius: 14px; padding: 0 16px; box-shadow: var(--shadow); transition: border-color .15s; }
.search:focus-within { border-color: var(--p-primary-color); }
.search > .pi-search { color: var(--p-primary-color); font-size: 17px; }
.search-input { flex: 1; border: 0; outline: 0; background: transparent; color: var(--text); font: inherit; font-size: 17px; padding: 14px 0; min-width: 0; }
.search-input::placeholder { color: var(--text-3); }
.search-btn { border: 0; background: transparent; color: var(--text-3); width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; cursor: pointer; flex: none; }
.search-btn:hover { background: var(--bg); color: var(--text); }
.search-btn.on { background: color-mix(in srgb, var(--p-primary-color) 16%, transparent); color: var(--p-primary-color); }
.pos-kb { flex: none; }
.kb-target { border-color: var(--p-primary-color); box-shadow: 0 0 0 3px color-mix(in srgb, var(--p-primary-color) 22%, transparent); }
.pad-target :deep(input) { border-color: var(--p-primary-color); box-shadow: 0 0 0 3px color-mix(in srgb, var(--p-primary-color) 22%, transparent); }
.cats { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; flex-shrink: 0; scrollbar-width: none; }
.cats.sub { margin-top: -2px; }
.cats.sub .chip { padding: 6px 13px; font-size: .92em; }
.cats.sub .chip:not(.on) { background: var(--bg); }
.pts-btn { margin-top: 4px; border: 1px dashed var(--p-primary-color); background: transparent; color: var(--p-primary-color); border-radius: 999px; padding: 2px 10px; font: inherit; font-weight: 600; cursor: pointer; }
.pts-btn.on { border-style: solid; background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); }
.chip { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 999px; padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; transition: background .1s; }
.chip:hover { border-color: var(--p-primary-color); }
.chip:has(.chip-ic) { display: inline-flex; align-items: center; gap: 7px; padding-left: 8px; }
.chip-ic { width: 22px; height: 22px; object-fit: contain; flex-shrink: 0; }
.chip.on { background: var(--p-primary-color); border-color: var(--p-primary-color); color: #fff; }
.tiles { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 10px; grid-auto-rows: max-content; align-content: start; padding: 2px; }
.tile { --cat: #94a3b8; position: relative; text-align: left; background: var(--surface); border: 1px solid var(--border); border-top: 4px solid var(--cat); border-radius: 14px; padding: 12px; min-height: 128px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; font: inherit; color: var(--text); box-shadow: var(--shadow); transition: border-color .1s, transform .05s, box-shadow .15s; }
.tile:hover { border-color: var(--cat); box-shadow: 0 4px 14px rgba(15, 23, 42, .12); }
.tile:active { transform: scale(.97); }
.tile:focus-visible { outline: 3px solid color-mix(in srgb, var(--p-primary-color) 45%, transparent); outline-offset: 2px; }
.tile.out { opacity: .6; }
.tile .sizes { font-size: 11px; font-weight: 700; letter-spacing: .04em; color: var(--cat); text-transform: uppercase; }
.size-pick { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.size-btn { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 16px 10px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
.size-btn:hover:not(:disabled) { border-color: var(--p-primary-color); box-shadow: var(--shadow); }
.size-btn:disabled { opacity: .45; cursor: not-allowed; }
.size-btn.out { opacity: .6; }
.size-name { font-weight: 750; font-size: 16px; }
.size-price { font-weight: 800; font-size: 18px; }
.tile-ini::before { content: attr(data-ini); }
.tile-ini { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; font-weight: 800; font-size: 14px; color: var(--cat); background: color-mix(in srgb, var(--cat) 14%, transparent); }
.tile .name { font-weight: 650; line-height: 1.25; flex: 1; }
.tile .price { font-size: 18px; font-weight: 800; color: var(--text); }
.tile .meta { display: flex; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--text-3); }
.tile .stock.low { color: var(--warn); font-weight: 700; }
.tile .stock.neg { color: var(--bad); font-weight: 700; }
.empty { grid-column: 1 / -1; text-align: center; padding: 40px 10px; display: grid; gap: 10px; justify-items: center; }
.empty-ic { width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center; background: var(--bg); color: var(--text-3); font-size: 30px; }

/* Cart */
.cart-panel { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--surface); border-left: 1px solid var(--border); }
.otype { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--border); }
/* Takeaway / Dine-in: big, easy to hit and to read at a glance */
.ot-btn { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 54px; padding: 8px 10px; border-radius: 12px; cursor: pointer;
  border: 2px solid var(--border); background: var(--surface); color: var(--text-2); font: inherit; font-size: 14px; font-weight: 700; transition: background .12s, border-color .12s; }
.ot-btn i { font-size: 15px; }
.ot-btn:hover { border-color: var(--p-primary-color); }
.ot-btn.on { background: var(--p-primary-color); border-color: var(--p-primary-color); color: var(--p-primary-contrast-color, #fff); }
.ot-btn:focus-visible { outline: 3px solid color-mix(in srgb, var(--p-primary-color) 45%, transparent); outline-offset: 2px; }
.ot-table { font-size: 12px; font-weight: 800; padding: 2px 9px; border-radius: 999px; background: rgba(255, 255, 255, .22); white-space: nowrap; }
.ot-edit { font-size: 13px !important; opacity: .8; }
.ot-pickup { grid-column: 1 / -1; display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 54px; border-radius: 12px; font-weight: 700;
  background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
/* table number popup */
.table-pad { display: grid; gap: 10px; }
.table-input { width: 100%; box-sizing: border-box; text-align: center; font-size: 44px; font-weight: 800; font-variant-numeric: tabular-nums; letter-spacing: .04em;
  padding: 8px 12px; border-radius: 12px; border: 2px solid var(--border); background: var(--bg); color: var(--text); }
.table-input:focus { outline: none; border-color: var(--p-primary-color); }
.tkeys { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.tkey { min-height: 62px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--text); font: inherit; font-size: 26px; font-weight: 700; cursor: pointer; }
.tkey:hover { background: var(--bg); }
.tkey:active { transform: scale(.97); }
.tkey.muted-key { color: var(--text-2); font-size: 20px; }
.table-actions { justify-content: space-between; gap: 8px; margin-top: 4px; }
.table-ok { flex: 1; }
.cust { display: flex; align-items: center; gap: 10px; padding: 6px 14px; border-bottom: 1px solid var(--border); min-height: 48px; }
.cust > .pi-user { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.lines { flex: 1; overflow-y: auto; }
.line { display: grid; grid-template-columns: 1fr auto 78px 28px; gap: 8px; align-items: center; padding: 11px 14px; border-bottom: 1px solid var(--border); border-left: 4px solid transparent; cursor: default; }
.line.sel { background: color-mix(in srgb, var(--p-primary-color) 7%, transparent); border-left-color: var(--p-primary-color); }
.ln-name { font-weight: 650; line-height: 1.25; }
.promo { color: var(--good); font-weight: 600; margin-top: 2px; }
.ln-opts { color: var(--text-2); }
.ln-note { color: var(--warn); }
.tile-img { width: 100%; height: 76px; object-fit: cover; border-radius: 10px; }
.opt-mark { font-size: 11px; color: var(--text-3); margin-left: 6px; }
.wallet-line { color: var(--p-primary-color); font-weight: 600; }
.coupon-row { color: var(--p-primary-color); font-weight: 600; }
.close-result > * { flex-shrink: 0; }
.close-result > .close-report { flex-shrink: 1; max-height: 38vh; overflow: auto; }
.otype.three { grid-template-columns: 1fr 1fr 1fr; }
.ot-btn { min-width: 0; }
.ot-btn.partner { flex-direction: column; gap: 2px; padding-top: 4px; padding-bottom: 4px; }
/* the chosen partner's name and order number fit the same 54 px height as the other buttons */
.ot-btn.partner > i { display: none; }
.ot-btn.partner .ot-table { max-width: 100%; overflow: hidden; text-overflow: ellipsis; font-size: 12px; }
.partner-link { display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 14px; border-bottom: 1px solid var(--border); font-size: 13px; background: color-mix(in srgb, var(--p-primary-color) 10%, transparent); }
.partner-link > span { flex: 1; min-width: 0; }
.partner-note { display: block; font-size: 12px; }
.partner-form { display: grid; gap: 10px; }
.partner-picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; }
.partner-pick { display: grid; gap: 2px; padding: 12px; min-height: 64px; border-radius: 12px; border: 2px solid var(--border); background: var(--surface); color: inherit; cursor: pointer; text-align: left; font: inherit; }
.partner-pick b { font-size: 17px; font-family: ui-monospace, monospace; }
.partner-pick span { font-size: 13px; color: var(--muted, #888); }
.partner-pick.on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); }
.partner-pick.on span { color: inherit; }
.partner-no { font-size: 22px; padding: 10px 12px; letter-spacing: .04em; }
.online-link { display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 14px; border-bottom: 1px solid var(--border); font-size: 13px; background: color-mix(in srgb, var(--p-primary-color) 10%, transparent); }
.online-link span { flex: 1; min-width: 0; }
.qty { display: flex; align-items: center; gap: 4px; }
.qty button { width: 36px; height: 36px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text); cursor: pointer; display: grid; place-items: center; }
.qty button:hover { border-color: var(--p-primary-color); color: var(--p-primary-color); }
.qty button:active { transform: scale(.94); }
.ln-edit { width: 28px; height: 36px; border-radius: 8px; border: 0; background: transparent; color: var(--text-2); cursor: pointer; display: grid; place-items: center; }
.ln-edit:hover { background: var(--bg); }
.qty span { min-width: 32px; text-align: center; font-weight: 700; cursor: pointer; font-size: 15px; }
.ln-total { text-align: right; font-weight: 700; }
.sum { border-top: 1px solid var(--border); padding: 12px 14px 10px; display: grid; gap: 6px; background: var(--surface); box-shadow: 0 -4px 12px rgba(15, 23, 42, .04); }
.r { display: flex; justify-content: space-between; align-items: center; }
.r.total { font-size: 26px; font-weight: 800; margin-top: 4px; padding-top: 8px; border-top: 1px dashed var(--border); }
.actions { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 6px; }
.actions :deep(.p-button) { padding: 8px 4px; font-size: 12.5px; flex-direction: column; gap: 3px; }
.actions :deep(.p-button-icon) { margin: 0; font-size: 15px; }
.pay-btn { width: 100%; font-size: 21px; font-weight: 800; padding: 18px; margin-top: 4px; border-radius: 14px; box-shadow: 0 6px 16px color-mix(in srgb, var(--p-primary-color) 35%, transparent); }
.keys { display: flex; justify-content: center; gap: 14px; }
/* touch screens have no F keys: give the space to the cart */
@media (pointer: coarse) { .keys { display: none; } }
kbd { font: inherit; font-size: 11px; font-weight: 700; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 5px; padding: 0 5px; background: var(--bg); color: var(--text-2); }
.c { text-align: center; }
.receipt-box { background: var(--bg); border-radius: 12px; padding: 16px; max-height: 50vh; overflow-y: auto; margin-top: 10px; }
.change-big { text-align: center; font-size: 20px; padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--good) 14%, var(--surface)); margin-bottom: 6px; }
.change-big b { font-size: 30px; display: block; }
.wallet-box { background: color-mix(in srgb, var(--p-primary-color) 10%, var(--surface)); border-radius: 12px; padding: 12px 14px; }
.held { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border); }
/* Held sales and online orders: one card each, with every item and the totals */
.list-sum { display: flex; flex-wrap: wrap; gap: 6px 18px; padding: 0 2px 10px; }
.lcard { border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; margin-bottom: 12px; background: var(--surface); box-shadow: var(--shadow); }
.lcard.bad { border-color: color-mix(in srgb, var(--bad) 45%, var(--border)); }
.lhead { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; align-items: center; }
.lwho { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.lname { font-size: 17px; }
.ltags { display: flex; gap: 6px; align-items: center; justify-content: flex-end; flex-wrap: wrap; }
.lmeta { grid-column: 1 / -1; }
/* Held bills: one short row each */
.held-tabs { margin-bottom: 4px; }
.hlist { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.hrow { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.hpick { cursor: pointer; text-align: left; font: inherit; color: inherit; width: 100%; }
.hpick:hover, .hpick:focus-visible { border-color: var(--p-primary-color); }
.hwho { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.hwho b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.htot { font-size: 16px; white-space: nowrap; }
.hact { display: flex; gap: 4px; }
.tr-h { margin: 6px 0 0; font-size: 14px; }
.split-step { display: flex; align-items: center; gap: 4px; }
.split-step b { min-width: 32px; text-align: center; font-size: 16px; }
.split-eq { align-items: center; gap: 12px; }
.big-n { font-size: 28px; }
/* Held list: every row the same height; the list scrolls instead of growing the popup */
.held-scroll { height: min(420px, 55vh); overflow-y: auto; align-content: start; padding-right: 4px; overscroll-behavior: contain; }
.held-scroll > .hrow { height: 64px; flex: 0 0 64px; box-sizing: border-box; }
/* Easy to see which box is being typed in */
.p-inputtext:focus, .p-inputnumber :deep(input:focus), .pad-target.p-inputtext {
  border-color: var(--p-primary-color); border-width: 2px;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--p-primary-color) 25%, transparent);
  background: color-mix(in srgb, var(--p-primary-color) 6%, var(--p-inputtext-background, #fff));
}
.pad-target :deep(input) { border-width: 2px; }
/* Selected choice in a toggle group: solid colour so it stands out */
.p-selectbutton :deep(.p-togglebutton-checked) { background: var(--p-primary-color); border-color: var(--p-primary-color); color: var(--p-primary-contrast-color, #fff); }
.p-selectbutton :deep(.p-togglebutton-checked .p-togglebutton-content) { background: transparent; color: inherit; box-shadow: none; font-weight: 700; }
/* On-screen keyboard shown inside a popup */
.dlg-kb { margin-top: 12px; }
@media (max-width: 560px) { .hrow { flex-wrap: wrap; } .hact { width: 100%; justify-content: flex-end; } }
.lpill { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; padding: 4px 10px; border-radius: 999px; }
.lpill.dine { background: color-mix(in srgb, var(--p-primary-color) 14%, var(--surface)); color: var(--p-primary-color); }
.lpill.take, .lpill.takeaway { background: color-mix(in srgb, var(--text-2) 12%, var(--surface)); color: var(--text-2); }
.lpill.dine_in { background: color-mix(in srgb, var(--p-primary-color) 14%, var(--surface)); color: var(--p-primary-color); }
.lpill.partner { background: color-mix(in srgb, #16a34a 14%, var(--surface)); color: #15803d; }
.lpill.app { background: color-mix(in srgb, #d97706 14%, var(--surface)); color: #b45309; }
.litems { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 14px; }
.litems td { padding: 7px 6px; border-top: 1px dashed var(--border); vertical-align: top; }
.litems .lq { width: 48px; font-weight: 800; white-space: nowrap; }
.litems .lr { text-align: right; white-space: nowrap; width: 1%; }
.lnote-i { color: var(--warn); font-weight: 600; }
.good { color: var(--good); }
.lnote { margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: color-mix(in srgb, var(--warn) 10%, var(--surface)); font-size: 13px; }
.lnote.bad-note { background: color-mix(in srgb, var(--bad) 10%, var(--surface)); color: var(--bad); }
.lchips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.lchips:empty { display: none; }
.lfoot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
.ltot { flex: 1; min-width: 220px; }
.lbig { font-size: 14px; color: var(--text-2); }
.lbig b { font-size: 22px; color: var(--text); margin-left: 6px; }
.lact { gap: 6px; }
#print-receipt { display: none; }
.slips-offscreen { position: fixed; left: -10000px; top: 0; width: 72mm; background: #fff; }
.slips-offscreen .slip { width: 72mm; background: #fff; color: #000; padding: 2mm 0; }
.slips-offscreen .slip :deep(.pr) { color: #000; max-width: none; }
/* Smaller laptops: tool buttons show icons only (the name is in the tooltip) */
@media (max-width: 1280px) {
  .tools :deep(.p-button-label) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .tools :deep(.p-button) { padding-inline: 9px; }
  .who { display: none; }
}
@media (max-width: 900px) {
  .pos-screen { height: auto; min-height: 100vh; }
  .bar { height: auto; flex-wrap: wrap; padding: 8px 12px; }
  .body { grid-template-columns: 1fr; }
  .tiles { max-height: 46vh; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); }
  .cart-panel { border-left: 0; border-top: 1px solid var(--border); }
  .lines { max-height: 40vh; }
}
</style>

<style>
/* the print frame (utils/print.ts) shows the hidden receipt copy */
#print-receipt { width: 72mm; }
body > #print-receipt { display: block !important; }
.find-form .row { display: flex; gap: 8px; margin-top: 6px; }
.find-form .grow { flex: 1; min-width: 0; }
.find-list { display: flex; flex-direction: column; gap: 6px; max-height: 50vh; overflow: auto; }
.find-row { display: grid; grid-template-columns: 1fr auto auto; gap: 10px; align-items: center; text-align: left; padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--p-content-border-color); background: var(--p-content-background); color: inherit; font: inherit; cursor: pointer; }
.find-row:hover, .find-row:focus-visible { border-color: var(--p-primary-color); }
.find-row .ml { margin-left: 6px; }
@media (max-width: 520px) { .find-row { grid-template-columns: 1fr auto; } .find-row > .muted { grid-column: 1 / -1; } }
.tile.pout { opacity: .45; filter: grayscale(.8); }
.sold-list { display: flex; flex-direction: column; gap: 6px; max-height: 40vh; overflow: auto; }
.sold-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--p-content-border-color); }
.rider-ready { color: var(--p-green-600); font-weight: 600; }
.brown-link { display: flex; align-items: center; gap: 10px; width: 100%; }
.brown-link b .pi { color: #8b5a2b; }
.brown-link-qr { width: 104px; height: 104px; border-radius: 6px; background: #fff; flex: none; }
</style>
