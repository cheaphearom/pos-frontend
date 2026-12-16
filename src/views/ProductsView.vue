<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import { resizeImage } from '@/utils/image';
import type { Category, Product } from '@/api/types';
import { useNotify } from '@/composables/useNotify';
import { usePagedList } from '@/composables/usePagedList';
import { useRoute } from 'vue-router';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import PriceHistoryDialog from '@/components/PriceHistoryDialog.vue';
import SaleTypePrices from '@/components/SaleTypePrices.vue';
import { money, qty } from '@/utils/format';
import { categoryColor, initials } from '@/utils/colors';

const auth = useAuth();
const app = useApp();
const notify = useNotify();
const categories = ref<Category[]>([]);
/** "Beverages › Hot Coffee": a category under a group shows its group first */
const catColor = (id?: string | null) => categoryColor(categories.value, id);
const catLabel = (id?: string | null) => catOptions.value.find((c) => c.id === id)?.label ?? '—';
/** Quick filter chips: groups and stand-alone categories */
const topCats = computed(() => categories.value.filter((c) => !c.parentId));
const badImg = reactive(new Set<string>());
const marginClass = (m: number) => (isNaN(m) ? '' : m >= 60 ? 'good' : m >= 30 ? 'ok' : 'low');
const catOptions = computed(() => categories.value
  .map((c) => { const parent = categories.value.find((x) => x.id === c.parentId); return { id: c.id, label: parent ? `${parent.name} › ${c.name}` : c.name }; })
  .sort((a, b) => a.label.localeCompare(b.label)));
const route = useRoute();
const notOnStart = typeof route.query.notOn === 'string' ? route.query.notOn : null;
const list = usePagedList<Product>('/products', {
  search: '', categoryId: null, storeId: app.currentStoreId, includeInactive: false, kind: null as string | null,
  // from the Delivery partners page ("not sold: N"): every store's products, those the partner does not sell
  listing: (notOnStart ? 'all' : 'listed') as 'listed' | 'unlisted' | 'all',
  notOnPartnerId: notOnStart as string | null,
});

// ── Delivery partners: which products a partner does not sell (in which store groups)
type GroupLite = { id: string; code: string; name: string; partnerIds?: string[] };
const allPartners = ref<PartnerCol[]>([]);
const allGroups = ref<GroupLite[]>([]);
const partnerCode = (id: string) => allPartners.value.find((p) => p.id === id)?.code ?? '?';
/** "not on GRAB" tags of a product row: one per partner, with the groups in the tooltip */
function notOnTags(p: any) {
  const by = new Map<string, string[]>();
  for (const u of p.partnerUnlisted ?? []) by.set(u.partnerId, [...(by.get(u.partnerId) ?? []), allGroups.value.find((g) => g.id === u.groupId)?.name ?? '?']);
  return [...by].map(([id, groups]) => ({ id, code: partnerCode(id), groups }));
}
const itemsDlg = ref(false);
const items = reactive({ partnerId: null as string | null, groupId: null as string | null, sold: false, busy: false });
const itemsGroups = computed(() => allGroups.value.filter((g) => g.partnerIds?.includes(items.partnerId ?? '')));
function openItems() {
  if (!items.partnerId || !allPartners.value.some((p) => p.id === items.partnerId)) items.partnerId = allPartners.value.find((p) => p.isActive)?.id ?? null;
  Object.assign(items, { groupId: null, sold: false, busy: false });
  itemsDlg.value = true;
}
async function applyItems() {
  if (!items.partnerId) return notify.error('Choose the delivery partner');
  items.busy = true;
  try {
    const r = await api.put<{ products: number; changed: number; groups: string[] }>('/delivery-partners/items', { partnerId: items.partnerId, groupId: items.groupId, productIds: selected.value.map((p) => p.id), sold: items.sold });
    notify.success(`${partnerCode(items.partnerId)}: ${r.products} product(s) ${items.sold ? 'sold' : 'not sold'}`, `${r.groups.join(', ')} · ${r.changed} changed. Tills update within 5 minutes.`);
    itemsDlg.value = false;
    selected.value = [];
    list.load();
  } catch (e) { notify.error(e); } finally { items.busy = false; }
}
const listingOptions = computed(() => [
  { l: `Sold in ${app.currentStore?.code ?? 'this store'}`, v: 'listed' },
  { l: 'Not sold here', v: 'unlisted' },
  { l: 'All', v: 'all' },
]);

// ── Which stores sell the product (prices are set per store group, below)
type StoreRow = { storeId: string; code: string; name: string; sells: boolean; was?: { sells: boolean } };
const storeRows = ref<StoreRow[]>([]);
const loadingStores = ref(false);
function initStores(inventory: any[], isNew: boolean) {
  storeRows.value = app.stores.map((s) => {
    const inv = inventory.find((i) => i.storeId === s.id);
    const sells = isNew ? s.id === app.currentStoreId : !!inv?.isListed;
    return { storeId: s.id, code: s.code, name: s.name, sells, was: isNew ? undefined : { sells } };
  });
}
// New product: tick the stores that sell it (the store chosen at the top is ticked to start with)
const allTicked = computed(() => storeRows.value.length > 0 && storeRows.value.every((r) => r.sells));
function tickAll(on: boolean) {
  for (const r of storeRows.value) r.sells = on;
}
const storesChanged = (r: StoreRow) => !r.was || r.was.sells !== r.sells;

// ── Prices per price group (empty = the normal selling price; BROWN APP: the store's price); drinks with sizes: the
// full price of each size. groupId = the price group; sg = the store group using it (its delivery partner cells).
type GroupRow = { groupId: string; name: string; kind?: string; storeGroup?: string | null; sg: string | null; stores: number; price: number | null; was?: number | null; sizes?: Record<string, number | null>; wasSizes?: string };
type PriceGroupIn = { groupId: string; name: string; kind?: string; storeGroup?: string | null; storeGroupId?: string | null; stores: number; price: number | null };
const groupRows = ref<GroupRow[]>([]);
const sizes = ref<{ id: string; name: string }[]>([]);
const normalSizes = ref<Record<string, number | null>>({});
const sized = computed(() => sizes.value.length > 0 && !form.isIngredient);
const canPrice = computed(() => auth.has('pricing'));
function initGroups(gp: { groups: PriceGroupIn[] } | null, sp: { sizes: { id: string; name: string }[]; normal?: Record<string, number | null>; groups?: { groupId: string; prices: Record<string, number | null> }[] } | null, fresh = false) {
  sizes.value = sp?.sizes ?? [];
  normalSizes.value = sp?.normal ?? {};
  groupRows.value = (gp?.groups ?? []).map((g) => {
    const own = sp?.groups?.find((x) => x.groupId === g.groupId)?.prices;
    const sz = Object.fromEntries(sizes.value.map((o) => [o.id, own?.[o.id] ?? null]));
    const { storeGroupId, ...rest } = g;
    return { ...rest, sg: storeGroupId ?? null, was: fresh ? undefined : g.price, sizes: sz, wasSizes: fresh ? undefined : JSON.stringify(sz) };
  });
}
const groupChanged = (r: GroupRow) => r.was === undefined ? r.price !== null : r.was !== r.price;
const groupSizesChanged = (r: GroupRow) => JSON.stringify(r.sizes) !== r.wasSizes && sizes.value.some((o) => r.sizes?.[o.id] != null);

// ── Delivery partner prices per store group (empty = the group's walk-in price)
type PartnerCol = { id: string; code: string; name: string; isActive: boolean };
type PartnerCell = { price: number | null; sizes: Record<string, number | null>; sold: boolean; was: string };
const partnerCols = ref<PartnerCol[]>([]);
const partnerCells = reactive<Record<string, PartnerCell>>({});
const pkey = (partnerId: string, groupId: string) => `${partnerId}|${groupId}`;
const cellSig = (c: { price: number | null; sizes: Record<string, number | null>; sold: boolean }) => JSON.stringify([c.price, sizes.value.map((o) => c.sizes[o.id] ?? null), c.sold]);
const soldSig = (c: PartnerCell) => JSON.parse(c.was || '[null,[],true]')[2] !== c.sold;
type PartnerData = {
  partners: PartnerCol[]; rows: { partnerId: string; groupId: string; price: number | null; sizes: Record<string, number | null> | null }[];
  /** the partners each store group works with; a cell exists only where the group works with the partner */
  groupPartners?: Record<string, string[]>; unlisted?: { partnerId: string; groupId: string }[];
};
function initPartners(pp: PartnerData | null) {
  for (const k of Object.keys(partnerCells)) delete partnerCells[k];
  const rows = pp?.rows ?? [];
  const works = (partnerId: string, groupId: string) => !pp?.groupPartners || !!pp.groupPartners[groupId]?.includes(partnerId);
  // active partners, and turned-off ones that still have prices for this product
  partnerCols.value = (pp?.partners ?? []).filter((p) => p.isActive || rows.some((r) => r.partnerId === p.id));
  // only partners some group works with
  if (pp?.groupPartners) partnerCols.value = partnerCols.value.filter((p) => groupRows.value.some((g) => g.sg && works(p.id, g.sg)));
  for (const p of partnerCols.value) for (const g of groupRows.value) {
    // partner prices are per store group: only rows of a price group that a store group uses
    if (!g.sg || !works(p.id, g.sg)) continue;
    const r = rows.find((x) => x.partnerId === p.id && x.groupId === g.sg);
    const sold = !pp?.unlisted?.some((u) => u.partnerId === p.id && u.groupId === g.sg);
    const cell = { price: r?.price ?? null, sizes: Object.fromEntries(sizes.value.map((o) => [o.id, r?.sizes?.[o.id] ?? null])), sold };
    partnerCells[pkey(p.id, g.sg)] = { ...cell, was: cellSig(cell) };
  }
}
const cell = (partnerId: string, sg: string | null) => (sg ? partnerCells[pkey(partnerId, sg)] : undefined) as PartnerCell;
/** How a price group row is described: its store group, or BROWN APP's every store */
const groupNote = (g: GroupRow) => (g.kind === 'APP' ? 'BROWN App orders, every store' : g.storeGroup ? `${g.storeGroup} · ${g.stores} store(s)` : 'no store group');
/** The walk-in price in a group (its own or the normal one), shown in the partner inputs when empty */
const walkInPrice = (g: GroupRow) => g.price ?? form.sellPrice ?? 0;
// ── Prices per sale type (dine-in, take-away, app): its own component, saved after the group prices
const stPrices = ref<InstanceType<typeof SaleTypePrices> | null>(null);
const stSaving = ref(false);
/** Sale type prices load and save on their own (the product must be saved): Save in their popup */
async function saveSaleType() {
  if (!stPrices.value) return;
  stSaving.value = true;
  try {
    if (await stPrices.value.save()) notify.success('Sale type prices saved', form.name);
    sec.value = null;
  } catch (e) { notify.error(e); } finally { stSaving.value = false; }
}
function closeSaleType() {
  if (stPrices.value?.changed && !confirm('Close without saving the sale type prices you changed?')) return;
  sec.value = null;
}

// ── The product popup's sections (each opens in a popup on top)
const sec = ref<null | 'prices' | 'saletype' | 'options' | 'photo' | 'points'>(null);

// ── Loyalty points per size: earned when a member buys one, and the points that pay for one (BROWN get_point / spend_point)
const ptsMap = reactive<Record<string, { earn: number | null; redeem: number | null }>>({});
const ptsWas = ref('');
const ptsSig = () => JSON.stringify(Object.entries(ptsMap).filter(([, v]) => v.earn || v.redeem).map(([k, v]) => [k, v.earn || 0, v.redeem || 0]).sort());
function initPoints(rows: { size: string; earn: number; redeem: number }[] = []) {
  for (const k of Object.keys(ptsMap)) delete ptsMap[k];
  for (const r of rows) ptsMap[r.size] = { earn: r.earn, redeem: r.redeem };
  ptsWas.value = ptsSig();
}
/** Rows shown: each size (or "every size" for an item with one), plus any saved row for another size */
const pointKeys = () => [...new Set([...(sized.value ? sizes.value.map((o) => o.name) : ['']), ...Object.keys(ptsMap)])];
const pointRows = computed(() => pointKeys().filter((k) => ptsMap[k]));
// every size gets an (empty) row to type into
watch([sized, sizes, () => sec.value === 'points'], () => { for (const k of pointKeys()) if (!ptsMap[k]) ptsMap[k] = { earn: null, redeem: null }; }, { immediate: true });
const pointsChanged = computed(() => ptsSig() !== ptsWas.value);
const pointsSummary = computed(() => {
  const set = Object.entries(ptsMap).filter(([, v]) => v.earn || v.redeem);
  return set.length ? set.map(([k, v]) => `${k || 'Every size'}: earn ${v.earn || 0} · pay ${v.redeem || 0}`).join('  ·  ') : 'None: earns by the amount paid';
});
const pricesChanged = computed(() => groupRows.value.some((g) => (sized.value ? groupSizesChanged(g) : groupChanged(g))) || Object.values(partnerCells).some((c) => cellSig(c) !== c.was));
const priceSummary = computed(() => {
  if (loadingStores.value) return 'Loading…';
  if (!groupRows.value.length) return 'No store groups yet';
  const own = groupRows.value.filter((g) => (sized.value ? sizes.value.some((o) => g.sizes?.[o.id] != null) : g.price !== null)).length;
  const partnerOwn = Object.values(partnerCells).filter((c) => c.sold && (c.price !== null || Object.values(c.sizes).some((x) => x !== null))).length;
  const unsold = Object.values(partnerCells).filter((c) => !c.sold).length;
  return [
    `${groupRows.value.length} group(s)`,
    sized.value ? `size prices in ${own}` : own ? `${own} with their own price` : 'all at the selling price',
    partnerOwn && `${partnerOwn} partner price(s)`,
    unsold && `${unsold} not sold on a partner`,
  ].filter(Boolean).join(' · ');
});
const optionSummary = computed(() => {
  const names = form.modifierGroupIds.map((id) => modifierGroups.value.find((m) => m.id === id)?.name).filter(Boolean);
  return names.length ? names.join(', ') : 'None';
});
/** The group of the store chosen at the top of the admin portal */
const hereGroup = computed(() => groupRows.value.find((g) => !!g.sg && g.sg === (app.currentStore as any)?.groupId) ?? null);

/** Turn "sold in this store" on or off from the list (super admin, or this store's manager). */
async function toggleListed(p: Product, on: boolean) {
  try {
    await api.put(`/inventory/${app.currentStoreId}/${p.id}`, { isListed: on });
    p.listed = on;
    notify.success(on ? `Now sold in ${app.currentStore?.code}` : `No longer sold in ${app.currentStore?.code}`, p.name);
    if (list.filters.listing !== 'all') list.load();
  } catch (e) {
    notify.error(e);
  }
}

const cur = computed(() => app.currentStore?.currency ?? 'USD');
const empty = () => ({ id: '', sku: '', barcode: '', name: '', nameKm: '', description: '', categoryId: null as string | null, unit: 'pcs', costPrice: 0, sellPrice: 0, taxable: true, trackStock: true, isActive: true, imageUrl: '', modifierGroupIds: [] as string[], isIngredient: false, onlineAvailable: false, madeInHouse: false, batchYield: 1, shelfLifeHours: null as number | null });
const pack = reactive({ size: null as number | null, price: null as number | null });
function applyPack() {
  if (pack.size && pack.price !== null) form.costPrice = Math.round((pack.price / pack.size) * 1e6) / 1e6;
}
watch(() => [pack.size, pack.price], applyPack);
const modifierGroups = ref<any[]>([]);
const dialog = ref(false);
const saving = ref(false);
// Price history: all products, or one
const histDlg = ref(false);
const histFor = ref<{ id: string; name: string } | null>(null);
function openHistory(p?: { id: string; name: string } | null) {
  histFor.value = p ?? null;
  histDlg.value = true;
}

// ── Bulk price change: tick products, choose the change, preview old → new, apply
const selected = ref<Product[]>([]);
const bulkDlg = ref(false);
const bulk = reactive({ scope: 'ALL' as 'ALL' | 'GROUP' | 'PARTNER', groupId: null as string | null, priceGroupId: null as string | null, partnerId: null as string | null, type: 'PERCENT' as 'PERCENT' | 'AMOUNT' | 'SET', value: null as number | null, round: null as number | null, busy: false, when: 'NOW' as 'NOW' | 'LATER', runAt: null as Date | null });
const fmtWhen = (d: Date | string | null) => (d ? new Date(d).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const minRunAt = computed(() => new Date(Date.now() + 2 * 60_000));
const bulkPreview = ref<any>(null);
/** The settings the preview was made with: Apply only applies what was previewed */
const bulkKey = computed(() => JSON.stringify([bulk.scope, bulk.groupId, bulk.priceGroupId, bulk.partnerId, bulk.type, bulk.value, bulk.round, selected.value.map((p) => p.id)]));
const groupList = ref<{ id: string; name: string; stores: unknown[] }[]>([]);
/** One price group: its walk-in prices (BROWN APP: the app prices) */
const pgList = ref<{ id: string; name: string; label: string; storeGroup: { id: string } | null }[]>([]);
const partnerList = ref<PartnerCol[]>([]);
const previewKey = ref('');
const bulkBody = () => ({
  productIds: selected.value.map((p) => p.id), scope: bulk.scope,
  // GROUP: a price group; PARTNER: a store group
  groupId: bulk.scope === 'GROUP' ? bulk.priceGroupId ?? undefined : bulk.scope === 'PARTNER' ? bulk.groupId ?? undefined : undefined,
  partnerId: bulk.scope === 'PARTNER' ? bulk.partnerId ?? undefined : undefined,
  change: { type: bulk.type, value: bulk.value }, round: bulk.round ?? undefined,
});
// a partner's prices: only in the groups that work with it
watch(() => [bulk.scope, bulk.partnerId, groupList.value], () => {
  if (bulk.scope !== 'PARTNER') return;
  const ok = groupList.value.filter((g: any) => g.partnerIds?.includes(bulk.partnerId));
  if (!ok.some((g) => g.id === bulk.groupId)) bulk.groupId = ok[0]?.id ?? null;
});
async function openBulk() {
  Object.assign(bulk, { value: null, busy: false });
  api.get<{ groups: any[] }>('/store-groups').then((r) => {
    groupList.value = r.groups;
    if (!bulk.groupId || !r.groups.some((g) => g.id === bulk.groupId)) bulk.groupId = r.groups.find((g) => g.id === (app.currentStore as any)?.groupId)?.id ?? r.groups[0]?.id ?? null;
  }).catch(() => (groupList.value = []));
  api.get<any[]>('/price-groups').then((pgs) => {
    pgList.value = pgs.map((g) => ({ ...g, label: g.kind === 'APP' ? `${g.name} (BROWN App, every store)` : g.storeGroup ? `${g.name} (${g.storeGroup.name})` : `${g.name} (no store group)` }));
    if (!bulk.priceGroupId || !pgList.value.some((g) => g.id === bulk.priceGroupId)) bulk.priceGroupId = pgList.value.find((g) => g.storeGroup?.id === (app.currentStore as any)?.groupId)?.id ?? pgList.value[0]?.id ?? null;
  }).catch(() => (pgList.value = []));
  api.get<PartnerCol[]>('/delivery-partners').then((ps) => {
    partnerList.value = ps.filter((p) => p.isActive);
    if (!bulk.partnerId || !partnerList.value.some((p) => p.id === bulk.partnerId)) bulk.partnerId = partnerList.value[0]?.id ?? null;
  }).catch(() => (partnerList.value = []));
  bulkPreview.value = null;
  previewKey.value = '';
  bulkDlg.value = true;
}
async function previewBulk() {
  if (bulk.value === null) return notify.error(bulk.type === 'SET' ? 'Type the new price' : 'Type how much to change');
  if (bulk.scope === 'GROUP' && !bulk.priceGroupId) return notify.error('Choose the price group');
  if (bulk.scope === 'PARTNER' && !bulk.groupId) return notify.error('Choose the store group');
  if (bulk.scope === 'PARTNER' && !bulk.partnerId) return notify.error('Choose the delivery partner');
  if (bulk.type === 'SET' && bulk.value < 0) return notify.error('A price cannot be below $0');
  bulk.busy = true;
  try {
    bulkPreview.value = await api.post('/products/bulk-price/preview', bulkBody());
    previewKey.value = bulkKey.value;
  } catch (e) { notify.error(e); } finally { bulk.busy = false; }
}
async function applyBulk() {
  if (previewKey.value !== bulkKey.value) return previewBulk();
  if (bulk.when === 'LATER') return scheduleBulk();
  bulk.busy = true;
  try {
    const r = await api.post('/products/bulk-price', bulkBody());
    notify.success('Prices changed', `${r.changed} product(s)${r.skipped ? `, ${r.skipped} skipped` : ''}. Tills update within 5 minutes.`);
    bulkDlg.value = false;
    selected.value = [];
    list.load();
  } catch (e) { notify.error(e); } finally { bulk.busy = false; }
}
async function scheduleBulk() {
  if (!bulk.runAt) return notify.error('Choose the date and time');
  if (bulk.runAt.getTime() < Date.now() + 60_000) return notify.error('Choose a time at least 1 minute from now, or use Now');
  bulk.busy = true;
  try {
    await api.post('/products/bulk-price/schedule', { ...bulkBody(), runAt: bulk.runAt.toISOString() });
    notify.success('Price change scheduled', `${fmtWhen(bulk.runAt)}: ${bulkPreview.value?.changed ?? ''} product(s). See "Scheduled prices".`);
    bulkDlg.value = false;
    selected.value = [];
    loadSchedules();
  } catch (e) { notify.error(e); } finally { bulk.busy = false; }
}

// ── Scheduled price changes: list, cancel
const schedDlg = ref(false);
const schedules = ref<any[]>([]);
const pendingSchedules = computed(() => schedules.value.filter((x) => x.status === 'PENDING' || x.status === 'RUNNING').length);
async function loadSchedules() {
  if (!auth.has('pricing')) return;
  try { schedules.value = await api.get('/products/price-schedules'); } catch { /* the list stays as it was */ }
}
async function cancelSchedule(x: any) {
  if (!confirm(`Cancel the price change "${x.label}" planned for ${fmtWhen(x.runAt)}?`)) return;
  try { await api.post(`/products/price-schedules/${x.id}/cancel`); notify.success('Scheduled price change cancelled'); loadSchedules(); } catch (e) { notify.error(e); }
}
const SCHED_STATUS: Record<string, { label: string; sev: string }> = {
  PENDING: { label: 'Waiting', sev: 'info' }, RUNNING: { label: 'Applying…', sev: 'warn' }, DONE: { label: 'Applied', sev: 'success' },
  FAILED: { label: 'Failed', sev: 'danger' }, CANCELLED: { label: 'Cancelled', sev: 'secondary' },
};
const changeHint = computed(() => (bulk.type === 'PERCENT' ? '10 = 10% more · -5 = 5% less' : bulk.type === 'AMOUNT' ? '0.25 = $0.25 more · -0.10 = $0.10 less' : 'The new price. Drinks with sizes: the smallest size gets this price, the others keep their difference.'));
const priceText = (v: number | null | undefined) => (v === null || v === undefined ? '—' : money(v, cur.value));
/** A row click opens the product, but not when the tick box was clicked */
function onRowClick(e: any) {
  if (!auth.has('products') || (e.originalEvent?.target as HTMLElement)?.closest('.p-checkbox, .p-datatable-selection-column, td:first-child input')) return;
  edit(e.data);
}
const form = reactive(empty());

// ── Photo: uploaded to this server (resized here first), or a web link
const photo = reactive({ file: null as Blob | null, preview: '', remove: false, link: false, busy: false, original: '' });
const fileInput = ref<HTMLInputElement | null>(null);
/** An uploaded photo (kept on this server), as opposed to a link to another website */
const ownPhoto = (url?: string | null) => !!url && /^\/api\/v1\/products\/[0-9a-f-]{36}\/image/i.test(url);
const photoShown = computed(() => (photo.remove ? '' : photo.preview || form.imageUrl));
function resetPhoto(original = '') {
  if (photo.preview.startsWith('blob:')) URL.revokeObjectURL(photo.preview);
  Object.assign(photo, { file: null, preview: '', remove: false, link: false, busy: false, original });
}
async function choosePhoto(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  if (!f.type.startsWith('image/')) return notify.error('Choose a picture (JPG, PNG or WebP)');
  photo.busy = true;
  try {
    const small = await resizeImage(f);
    if (small.size > 2 * 1024 * 1024) return notify.error('This photo is still larger than 2 MB after resizing; choose a smaller one');
    if (photo.preview.startsWith('blob:')) URL.revokeObjectURL(photo.preview);
    Object.assign(photo, { file: small, preview: URL.createObjectURL(small), remove: false, link: false });
  } catch {
    notify.error('This picture could not be read. Use a JPG, PNG or WebP photo.');
  } finally {
    photo.busy = false;
  }
}
function removePhoto() {
  if (photo.preview.startsWith('blob:')) URL.revokeObjectURL(photo.preview);
  Object.assign(photo, { file: null, preview: '', remove: true });
  form.imageUrl = '';
}
function typedLink() {
  if (photo.preview.startsWith('blob:')) URL.revokeObjectURL(photo.preview);
  Object.assign(photo, { file: null, preview: '', remove: false });
}

// ── Duplicate: a new product filled from the one being edited
const dupFrom = ref('');
async function duplicate() {
  if (loadingStores.value) return notify.error('Still loading the stores of this product; try again in a moment');
  const src = { ...form };
  let file = photo.file;
  if (!file && !photo.remove && ownPhoto(src.imageUrl)) {
    try { const r = await fetch(src.imageUrl); if (r.ok) file = await r.blob(); } catch { /* copy without the photo */ }
  }
  Object.assign(form, {
    ...src, id: '', isActive: true, barcode: '',
    sku: `${src.sku}-COPY`.slice(0, 50), name: `${src.name} (copy)`.slice(0, 200), nameKm: src.nameKm,
    imageUrl: ownPhoto(src.imageUrl) ? '' : src.imageUrl,
  });
  // every store and group row counts as new, so where it is sold and its group prices are saved for the copy
  storeRows.value = storeRows.value.map((r) => ({ ...r, was: undefined }));
  groupRows.value = groupRows.value.map((g) => ({ ...g, was: undefined, wasSizes: undefined }));
  for (const c of Object.values(partnerCells)) c.was = '';
  resetPhoto();
  if (file) Object.assign(photo, { file, preview: URL.createObjectURL(file) });
  dupFrom.value = src.name;
}
async function duplicateRow(p: Product) {
  await edit(p);
  await duplicate();
}

function openNew(ingredient = false) {
  Object.assign(form, empty(), ingredient ? { isIngredient: true, unit: 'g', taxable: false } : {});
  Object.assign(pack, { size: null, price: null });
  initStores([], true);
  sizes.value = [];
  groupRows.value = [];
  partnerCols.value = [];
  if (canPrice.value) Promise.all([api.get<any>('/store-groups'), api.get<any[]>('/price-groups'), api.get<PartnerCol[]>('/delivery-partners').catch(() => [])]).then(([r, pgs, ps]) => {
    initGroups({ groups: pgs.map((g: any) => ({ groupId: g.id, name: g.name, kind: g.kind, storeGroup: g.storeGroup?.name ?? null, storeGroupId: g.storeGroup?.id ?? null, stores: g.storeGroup?.stores ?? 0, price: null })) }, null, true);
    initPartners({ partners: ps, rows: [], groupPartners: Object.fromEntries(r.groups.map((g: any) => [g.id, g.partnerIds ?? []])) });
  }).catch(() => {});
  resetPhoto();
  initPoints();
  dupFrom.value = '';
  sec.value = null;
  dialog.value = true;
}
async function edit(p: Product) {
  storeRows.value = [];
  sizes.value = [];
  groupRows.value = [];
  partnerCols.value = [];
  loadingStores.value = true;
  resetPhoto((p as any).imageUrl ?? '');
  initPoints();
  dupFrom.value = '';
  const loaded = Promise.all([
    api.get<any>(`/products/${p.id}`),
    api.get<any>(`/products/${p.id}/size-prices`).catch(() => null),
    canPrice.value ? api.get<any>(`/store-groups/products/${p.id}`).catch(() => null) : Promise.resolve(null),
    canPrice.value ? api.get<any>(`/delivery-partners/products/${p.id}`).catch(() => null) : Promise.resolve(null),
  ])
    .then(([d, sp, gp, pp]) => { initStores(d.inventory ?? [], false); initGroups(gp, sp); initPartners(pp); initPoints(d.points ?? []); })
    .catch((e) => notify.error(e))
    .finally(() => (loadingStores.value = false));
  Object.assign(form, {
    ...empty(), ...p, barcode: p.barcode ?? '', nameKm: (p as any).nameKm ?? '', description: p.description ?? '', costPrice: Number(p.costPrice), sellPrice: Number(p.sellPrice),
    imageUrl: (p as any).imageUrl ?? '', modifierGroupIds: ((p as any).modifierGroups ?? []).map((m: any) => m.groupId),
    isIngredient: !!(p as any).isIngredient,
    onlineAvailable: !!(p as any).onlineAvailable,
    madeInHouse: !!(p as any).madeInHouse, batchYield: Number((p as any).batchYield ?? 1), shelfLifeHours: (p as any).shelfLifeHours ?? null,
  });
  Object.assign(pack, { size: null, price: null });
  sec.value = null;
  dialog.value = true;
  return loaded;
}

async function save() {
  if (!form.id && !storeRows.value.some((r) => r.sells)) return notify.error('Choose at least one store that sells this product');
  if (form.id && loadingStores.value) return;
  saving.value = true;
  try {
    // Only the form's own fields: the edited product also carries createdAt, category, price, stock...
    const { id, ...body } = Object.fromEntries(Object.keys(empty()).map((k) => [k, (form as any)[k]])) as ReturnType<typeof empty>;
    const payload = { ...body, barcode: body.barcode || undefined, description: body.description || undefined, nameKm: body.nameKm.trim() || null, categoryId: body.categoryId || undefined, imageUrl: photo.file ? undefined : body.imageUrl || null };
    let pid = id;
    if (id) {
      await api.patch(`/products/${id}`, payload);
      for (const r of storeRows.value.filter(storesChanged)) await api.put(`/inventory/${r.storeId}/${id}`, { isListed: r.sells });
    } else {
      const created = await api.post<{ id: string }>('/products', { ...payload, isActive: undefined, stores: storeRows.value.filter((r) => r.sells).map((r) => ({ storeId: r.storeId })) });
      pid = created.id;
    }
    // prices per store group (drinks with sizes: the full price of each size)
    if (canPrice.value && !form.isIngredient) {
      if (sized.value) {
        const changed = groupRows.value.filter(groupSizesChanged);
        if (changed.length) await api.put(`/products/${pid}/size-prices`, { groups: changed.map((g) => ({ groupId: g.groupId, prices: sizes.value.map((o) => ({ optionId: o.id, price: g.sizes![o.id] ?? null })) })) });
      } else {
        const changed = groupRows.value.filter(groupChanged);
        if (changed.length) await api.put(`/store-groups/products/${pid}`, { groups: changed.map((g) => ({ groupId: g.groupId, price: g.price })) });
      }
      // delivery partner prices (empty = the group's walk-in price)
      const prow = partnerCols.value.flatMap((p) => groupRows.value.map((g) => ({ p, g, c: cell(p.id, g.sg) })))
        .filter((x) => x.c && cellSig(x.c) !== x.c.was)
        .map(({ p, g, c }) => ({
          ...(sized.value
            ? { partnerId: p.id, groupId: g.sg!, sizes: sizes.value.map((o) => ({ optionId: o.id, price: c.sizes[o.id] ?? null })) }
            : { partnerId: p.id, groupId: g.sg!, price: c.price }),
          // sold or not: sent when switched (a new product: only when switched off)
          ...((c.was ? soldSig(c) : !c.sold) && { sold: c.sold }),
        }));
      if (prow.length) await api.put(`/delivery-partners/products/${pid}`, { rows: prow });
    }
    // loyalty points (a copy saves the points it was made from)
    if (pointsChanged.value || (!id && ptsSig() !== '[]')) {
      await api.put(`/products/${pid}/points`, { points: Object.entries(ptsMap).map(([size, v]) => ({ size, earn: v.earn || 0, redeem: v.redeem || 0 })) });
    }
    // the photo: upload the new one, or remove the uploaded one
    if (photo.file) await api.upload(`/products/${pid}/image`, photo.file);
    else if (photo.remove && id && ownPhoto(photo.original)) await api.del(`/products/${id}/image`);
    notify.success(id ? 'Product updated' : 'Product created', form.name);
    dialog.value = false;
    list.load();
  } catch (e) {
    notify.error(e);
  } finally {
    saving.value = false;
  }
}

const margin = (p: Product) => {
  if ((p as any).isIngredient) return NaN;
  const price = Number(p.price ?? p.sellPrice);
  return price ? ((price - Number(p.costPrice)) / price) * 100 : 0;
};

onMounted(async () => {
  list.load();
  loadSchedules();
  if (auth.has('pricing')) Promise.all([api.get<PartnerCol[]>('/delivery-partners'), api.get<{ groups: GroupLite[] }>('/store-groups')])
    .then(([ps, sg]) => { allPartners.value = ps; allGroups.value = sg.groups; }).catch(() => {});
  [categories.value, modifierGroups.value] = await Promise.all([api.get('/categories'), api.get('/modifiers').then((g) => g.filter((x: any) => x.isActive))]);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Products</h1>
        <div class="sub"><b>{{ list.total.value }}</b> products · each store sells its own products at its store group's price · showing <b>{{ app.currentStore?.code }}</b></div>
      </div>
      <div class="actions">
        <Button v-if="auth.has('products')" label="New ingredient" icon="pi pi-plus" severity="secondary" @click="openNew(true)" />
        <Button v-if="auth.isManager" label="Price history" icon="pi pi-history" severity="secondary" text data-test="hist-open" @click="openHistory()" />
        <Button v-if="auth.has('pricing') && schedules.length" :label="pendingSchedules ? `Scheduled prices (${pendingSchedules})` : 'Scheduled prices'" icon="pi pi-calendar-clock" severity="secondary" text data-test="sched-open" @click="loadSchedules(); schedDlg = true" />
        <Button v-if="auth.has('pricing') && selected.length && allPartners.length" :label="`Delivery partner (${selected.length})`" icon="pi pi-truck" severity="secondary" data-test="items-open" @click="openItems" />
        <Button v-if="auth.has('pricing') && selected.length" :label="`Change prices (${selected.length})`" icon="pi pi-percentage" severity="secondary" data-test="bulk-open" @click="openBulk" />
        <Button v-if="auth.has('products')" label="New product" icon="pi pi-plus" @click="openNew()" />
      </div>
    </div>

    <div class="card">
      <div class="toolbar">
        <IconField>
          <InputIcon class="pi pi-search" />
          <InputText v-model="list.filters.search" placeholder="Name, SKU or barcode" />
        </IconField>
        <Select v-model="list.filters.categoryId" :options="catOptions" option-label="label" filter option-value="id" placeholder="All categories" show-clear />
        <SelectButton v-model="list.filters.listing" :options="listingOptions" option-label="l" option-value="v" :allow-empty="false" />
        <SelectButton v-model="list.filters.kind" :options="[{ l: 'For sale', v: 'sellable' }, { l: 'Ingredients', v: 'ingredient' }]" option-label="l" option-value="v" />
        <Select v-if="allPartners.length" v-model="list.filters.notOnPartnerId" :options="allPartners" :option-label="(p: PartnerCol) => `Not on ${p.code}`" option-value="id" placeholder="Delivery partners" show-clear data-test="filter-not-on" />
        <label class="row small"><ToggleSwitch v-model="list.filters.includeInactive" /> Show inactive</label>
      </div>
      <div v-if="topCats.length" class="cat-chips">
        <button type="button" class="cchip" :class="{ on: !list.filters.categoryId }" @click="list.filters.categoryId = null">All</button>
        <button v-for="c in topCats" :key="c.id" type="button" class="cchip" :class="{ on: list.filters.categoryId === c.id }" :style="{ '--c': catColor(c.id) }" @click="list.filters.categoryId = list.filters.categoryId === c.id ? null : c.id"><span class="dot" />{{ c.name }}</button>
      </div>

      <DataTable :value="list.rows.value" lazy paginator :rows="list.page.rows" :first="list.page.first" :total-records="list.total.value"
        :rows-per-page-options="[25, 50, 100]" :loading="list.loading.value" data-key="id" size="small" striped-rows
        v-model:selection="selected" @page="list.onPage" @row-click="onRowClick" :row-class="() => (auth.has('products') ? 'clickable' : '')">
        <Column v-if="auth.has('products')" selection-mode="multiple" header-style="width: 2.5rem" />
        <template #empty><span class="muted">No products found</span></template>
        <Column field="name" header="Product">
          <template #body="{ data }">
            <div class="prod" :class="{ off: !data.isActive }">
              <img v-if="data.imageUrl && !badImg.has(data.imageUrl)" :src="data.imageUrl" alt="" class="thumb" loading="lazy" @error="badImg.add(data.imageUrl)" />
              <span v-else class="thumb ini" :style="{ '--c': catColor(data.categoryId) }">{{ initials(data.name) }}</span>
              <div class="pname">
                <div class="nm">{{ data.name }}
                  <Tag v-if="!data.isActive" value="inactive" severity="secondary" />
                  <Tag v-if="data.isIngredient" value="ingredient" severity="warn" />
                  <Tag v-if="data.madeInHouse" value="bakery" severity="info" />
                  <Tag v-if="data.modifierGroups?.length" :value="`${data.modifierGroups.length} options`" severity="info" />
                  <Tag v-for="t in notOnTags(data)" :key="t.id" :value="`not on ${t.code}`" severity="warn" class="noton" v-tooltip.top="`Not sold on ${t.code} in: ${t.groups.join(', ')}`" data-test="not-on-tag" />
                </div>
                <div class="small muted"><span class="mono">{{ data.sku }}</span><template v-if="data.barcode"> · <span class="mono">{{ data.barcode }}</span></template><template v-if="data.nameKm"> · {{ data.nameKm }}</template></div>
              </div>
            </div>
          </template>
        </Column>
        <Column header="Category"><template #body="{ data }"><span v-if="data.categoryId" class="pcat" :style="{ '--c': catColor(data.categoryId) }"><span class="dot" />{{ catLabel(data.categoryId) }}</span><span v-else class="muted">—</span></template></Column>
        <Column header="Cost" class="right"><template #body="{ data }">{{ data.isIngredient ? '$' + Number(data.costPrice).toFixed(4) + ' / ' + data.unit : money(data.costPrice, cur) }}</template></Column>
        <Column header="Price" class="right">
          <template #body="{ data }">
            <b class="price">{{ money(data.price ?? data.sellPrice, cur) }}</b>
            <i v-if="data.price && data.price !== data.sellPrice" class="pi pi-tag small muted" v-tooltip="`Store group price. Normal ${money(data.sellPrice, cur)}`" />
          </template>
        </Column>
        <Column header="Margin" class="right"><template #body="{ data }"><span v-if="!isNaN(margin(data))" class="mpill" :class="marginClass(margin(data))">{{ margin(data).toFixed(0) }}%</span><span v-else class="muted">—</span></template></Column>
        <Column header="Stock" class="right">
          <template #body="{ data }">
            <span v-if="!data.trackStock" class="muted small">not tracked</span>
            <span v-else class="spill" :class="{ out: Number(data.stock) <= 0 }">{{ qty(data.stock) }} {{ data.unit }}</span>
          </template>
        </Column>
        <Column header="Tax" class="right"><template #body="{ data }"><i :class="data.taxable ? 'pi pi-check' : 'pi pi-minus muted'" /></template></Column>
        <Column v-if="auth.isManager" header="" class="right" style="width: 1%; white-space: nowrap">
          <template #body="{ data }">
            <Button icon="pi pi-history" text rounded size="small" severity="secondary" aria-label="Price history" v-tooltip.left="'Price history'" data-test="hist-row" @click.stop="openHistory(data)" />
            <Button v-if="auth.has('products')" icon="pi pi-copy" text rounded size="small" severity="secondary" aria-label="Duplicate" v-tooltip.left="'Duplicate'" data-test="dup-row" @click.stop="duplicateRow(data)" />
          </template>
        </Column>
        <Column :header="`Sold in ${app.currentStore?.code ?? ''}`" class="right">
          <template #body="{ data }">
            <span @click.stop>
              <ToggleSwitch v-if="auth.isManager" :model-value="!!data.listed" @update:model-value="toggleListed(data, $event)" v-tooltip.left="data.listed ? 'Stop selling in this store' : 'Sell in this store'" />
              <i v-else :class="data.listed ? 'pi pi-check' : 'pi pi-minus muted'" />
            </span>
          </template>
        </Column>
      </DataTable>
    </div>

    <PriceHistoryDialog v-model:visible="histDlg" :product-id="histFor?.id" :product-name="histFor?.name" />

    <Dialog v-model:visible="schedDlg" header="Scheduled price changes" modal :style="{ width: '760px' }" :breakpoints="{ '820px': '96vw' }">
      <p class="muted" style="margin-top: 0">Planned with Change prices → When: Later. The server applies each one at its time; tills get the new prices within 5 minutes after that.</p>
      <div v-if="!schedules.length" class="muted c" style="padding: 20px">Nothing scheduled.</div>
      <div v-for="x in schedules" :key="x.id" class="sched" :class="x.status.toLowerCase()" data-test="sched-row">
        <div class="sched-h">
          <div><b>{{ fmtWhen(x.runAt) }}</b> <Tag :value="SCHED_STATUS[x.status]?.label ?? x.status" :severity="SCHED_STATUS[x.status]?.sev ?? 'secondary'" /></div>
          <Button v-if="x.status === 'PENDING'" label="Cancel" icon="pi pi-times" text severity="danger" size="small" @click="cancelSchedule(x)" />
        </div>
        <div><b>{{ x.label }}</b> · {{ x.productCount }} product(s)</div>
        <div class="small muted">{{ x.products.join(', ') }}<span v-if="x.moreProducts"> and {{ x.moreProducts }} more</span></div>
        <div class="small muted">Planned by {{ x.createdByName }} on {{ fmtWhen(x.createdAt) }}
          <span v-if="x.status === 'DONE'"> · applied {{ fmtWhen(x.appliedAt) }}: {{ x.result?.changed }} changed<span v-if="x.result?.skipped">, {{ x.result.skipped }} skipped</span></span>
          <span v-if="x.status === 'CANCELLED'"> · cancelled by {{ x.cancelledBy }}</span>
        </div>
        <div v-if="x.status === 'FAILED'" class="small neg">Could not be applied: {{ x.error }}</div>
      </div>
    </Dialog>

    <Dialog v-model:visible="itemsDlg" header="Sold on a delivery partner" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }">
      <div class="form" data-test="items-dlg">
        <p class="muted" style="margin: 0">{{ selected.length }} product(s) ticked.</p>
        <div class="field"><label>Delivery partner</label>
          <Select v-model="items.partnerId" :options="allPartners" :option-label="(p: PartnerCol) => `${p.code} · ${p.name}${p.isActive ? '' : ' (off)'}`" option-value="id" data-test="items-partner" @update:model-value="items.groupId = null" />
        </div>
        <div class="field"><label>Store group</label>
          <Select v-model="items.groupId" :options="[{ id: null, name: `Every group that works with ${items.partnerId ? partnerCode(items.partnerId) : 'it'}` }, ...itemsGroups]" option-label="name" option-value="id" data-test="items-group" />
          <span v-if="items.partnerId && !itemsGroups.length" class="hint" style="color: #b45309">No store group works with {{ partnerCode(items.partnerId) }}: tick it on the Store groups page first.</span>
        </div>
        <div class="field"><label>These products are</label>
          <SelectButton v-model="items.sold" :options="[{ l: 'Not sold', v: false }, { l: 'Sold', v: true }]" option-label="l" option-value="v" :allow-empty="false" data-test="items-sold" />
          <span class="hint">{{ items.sold ? 'Back on the partner\'s orders.' : 'Hidden on the partner\'s orders at the POS and refused at checkout. Walk-in and the other partners still sell them; their prices are kept.' }}</span>
        </div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="itemsDlg = false" />
          <Button label="Apply" icon="pi pi-check" :loading="items.busy" :disabled="!itemsGroups.length" data-test="items-apply" @click="applyItems" />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:visible="bulkDlg" header="Change prices" modal :style="{ width: '820px' }" :breakpoints="{ '880px': '96vw' }">
      <div class="form">
        <p class="muted" style="margin: 0">{{ selected.length }} product(s) ticked. Check the preview, then Apply. Tills get the new prices within 5 minutes.</p>
        <div class="field"><label>Where</label>
          <div class="row" style="gap: 10px; flex-wrap: wrap">
            <SelectButton v-model="bulk.scope" :options="[{ l: 'All stores', v: 'ALL' }, { l: 'One price group', v: 'GROUP' }, ...(partnerList.length ? [{ l: 'Delivery partner', v: 'PARTNER' }] : [])]" option-label="l" option-value="v" :allow-empty="false" data-test="bulk-scope" />
            <Select v-if="bulk.scope === 'PARTNER'" v-model="bulk.partnerId" :options="partnerList" :option-label="(p: PartnerCol) => `${p.code} · ${p.name}`" option-value="id" placeholder="Choose the partner" data-test="bulk-partner" />
            <Select v-if="bulk.scope === 'GROUP'" v-model="bulk.priceGroupId" :options="pgList" option-label="label" option-value="id" placeholder="Choose the price group" data-test="bulk-group" />
            <Select v-if="bulk.scope === 'PARTNER'" v-model="bulk.groupId" :options="groupList.filter((g: any) => g.partnerIds?.includes(bulk.partnerId))" option-label="name" option-value="id" placeholder="Choose the store group" data-test="bulk-group" />
          </div>
          <span class="hint">{{ bulk.scope === 'ALL' ? 'The normal price and every price group\'s own price and size prices, BROWN APP too (not delivery partner prices).' : bulk.scope === 'GROUP' ? `Only this price group's prices (its price and size prices), in all the stores of its store group. Other price groups keep theirs.` : 'Only this partner\'s prices in this group. A product without a partner price starts from the group\'s walk-in price.' }}</span>
        </div>
        <div class="form-2">
          <div class="field"><label>Change</label>
            <SelectButton v-model="bulk.type" :options="[{ l: '+/- %', v: 'PERCENT' }, { l: '+/- $', v: 'AMOUNT' }, { l: 'Set to', v: 'SET' }]" option-label="l" option-value="v" :allow-empty="false" />
          </div>
          <div class="field"><label>{{ bulk.type === 'PERCENT' ? 'Percent' : bulk.type === 'AMOUNT' ? 'Amount ($)' : 'New price ($)' }}</label>
            <InputNumber v-model="bulk.value" :min-fraction-digits="bulk.type === 'PERCENT' ? 0 : 2" :max-fraction-digits="2" :suffix="bulk.type === 'PERCENT' ? ' %' : ''" fluid data-test="bulk-value" @input="(e: any) => (bulk.value = e.value ?? null)" />
            <span class="hint">{{ changeHint }}</span>
          </div>
        </div>
        <div class="field"><label>Round the new prices</label>
          <SelectButton v-model="bulk.round" :options="[{ l: 'No', v: null }, { l: '$0.05', v: 0.05 }, { l: '$0.10', v: 0.1 }, { l: '$0.25', v: 0.25 }]" option-label="l" option-value="v" :allow-empty="false" />
        </div>
        <div class="field"><label>When</label>
          <div class="row" style="gap: 10px; flex-wrap: wrap">
            <SelectButton v-model="bulk.when" :options="[{ l: 'Now', v: 'NOW' }, { l: 'Later', v: 'LATER' }]" option-label="l" option-value="v" :allow-empty="false" data-test="bulk-when" />
            <DatePicker v-if="bulk.when === 'LATER'" v-model="bulk.runAt" show-time hour-format="24" :min-date="minRunAt" :step-minute="5" show-icon placeholder="Date and time" data-test="bulk-runat" />
          </div>
          <span v-if="bulk.when === 'LATER'" class="hint">The server applies it at that time by itself. % and $ changes are worked out from the prices at that moment. You can cancel it until then under "Scheduled prices".</span>
        </div>
        <div class="row" style="justify-content: flex-end"><Button label="Preview" icon="pi pi-eye" severity="secondary" :loading="bulk.busy && !bulkPreview" data-test="bulk-preview" @click="previewBulk" /></div>

        <div v-if="bulkPreview" class="bulk-prev" data-test="bulk-table">
          <div class="small"><b>{{ bulkPreview.changed }}</b> product(s) will change<span v-if="bulkPreview.skipped"> · {{ bulkPreview.skipped }} skipped</span><span v-if="previewKey !== bulkKey" class="neg"> · settings changed: preview again</span></div>
          <table>
            <thead><tr><th>Product</th><th>Store group</th><th class="r">Now</th><th class="r">New</th></tr></thead>
            <tbody>
              <template v-for="r in bulkPreview.rows" :key="r.productId">
                <tr v-if="r.skipped" class="skip"><td><b>{{ r.name }}</b> <span class="mono small muted">{{ r.sku }}</span></td><td colspan="3" class="muted small">Skipped: {{ r.skipped }}</td></tr>
                <template v-else>
                  <tr v-if="r.normal" class="first"><td :rowspan="r.groups.length + 1"><b>{{ r.name }}</b><div class="mono small muted">{{ r.sku }}</div></td><td class="muted small">Normal price</td><td class="r">{{ priceText(r.normal.before) }}</td><td class="r new">{{ priceText(r.normal.after) }}</td></tr>
                  <tr v-for="(st, j) in r.groups" :key="st.groupId" :class="{ first: !r.normal && j === 0 }">
                    <td v-if="!r.normal && j === 0" :rowspan="r.groups.length"><b>{{ r.name }}</b><div class="mono small muted">{{ r.sku }}</div></td>
                    <td class="small">{{ st.name }}<span v-if="r.normal && !st.sizes && !st.own" class="muted"> · normal</span></td>
                    <td class="r"><template v-if="st.sizes"><div v-for="z in st.sizes.filter((x: any) => x.before !== null)" :key="z.optionId" class="small">{{ z.name }} {{ priceText(z.before) }}</div></template><template v-else>{{ priceText(st.before) }}</template></td>
                    <td class="r new"><template v-if="st.sizes"><div v-for="z in st.sizes.filter((x: any) => x.before !== null)" :key="z.optionId" class="small">{{ z.name }} <b>{{ priceText(z.after) }}</b></div></template><template v-else>{{ priceText(st.after) }}</template></td>
                  </tr>
                </template>
              </template>
            </tbody>
          </table>
        </div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="bulkDlg = false" />
          <Button :label="bulk.when === 'LATER' ? (bulk.runAt ? `Schedule for ${fmtWhen(bulk.runAt)}` : 'Schedule') : 'Apply new prices'" :icon="bulk.when === 'LATER' ? 'pi pi-calendar-plus' : 'pi pi-check'" :disabled="!bulkPreview || !bulkPreview.changed || previewKey !== bulkKey || (bulk.when === 'LATER' && !bulk.runAt)" :loading="bulk.busy && !!bulkPreview" data-test="bulk-apply" @click="applyBulk" />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:visible="dialog" :header="form.id ? 'Edit product' : dupFrom ? `New product: copy of ${dupFrom}` : 'New product'" modal :style="{ width: '640px' }" :breakpoints="{ '720px': '95vw' }">
      <form class="form" @submit.prevent="save">
        <Message v-if="dupFrom && !form.id" severity="info" :closable="false" size="small">
          Copied from <b>{{ dupFrom }}</b>: check the name, SKU and barcode, then Save. Stores, group prices, size prices, options and photo are copied; the recipe is not.
        </Message>
        <div class="form-2">
          <div class="field"><label>SKU *</label><InputText v-model="form.sku" required /></div>
          <div class="field"><label>Barcode</label><InputText v-model="form.barcode" placeholder="Scan or type" /></div>
        </div>
        <div class="field"><label>Name *</label><InputText v-model="form.name" required /></div>
        <div class="field"><label>Khmer name <span class="hint">(shown on the POS, menu and receipt in Khmer)</span></label><InputText v-model="form.nameKm" maxlength="200" placeholder="ឧ. កាហ្វេទឹកដោះគោទឹកកក" /></div>
        <div class="form-2">
          <div class="field"><label>Category</label><Select v-model="form.categoryId" :options="catOptions" option-label="label" filter option-value="id" show-clear placeholder="None" /></div>
          <div class="field"><label>Unit</label><InputText v-model="form.unit" placeholder="pcs, kg, box…" /></div>
        </div>
        <!-- New product: which stores sell it (later: the "Sold in" switch on the list, per store) -->
        <div v-if="!form.id && storeRows.length > 1" class="field" data-test="sold-in">
          <label>Sold in stores * <span class="hint">(at the store group's price, set below)</span></label>
          <div class="store-picks">
            <label v-for="r in storeRows" :key="r.storeId" class="store-pick" :class="{ on: r.sells }">
              <Checkbox v-model="r.sells" binary :input-id="'sold-' + r.storeId" />
              <span><b>{{ r.code }}</b> {{ r.name }}</span>
            </label>
            <Button :label="allTicked ? 'None' : 'All stores'" size="small" text @click="tickAll(!allTicked)" />
          </div>
        </div>
        <div class="form-2">
          <div class="field"><label>Cost per {{ form.unit || 'unit' }}</label><InputNumber v-model="form.costPrice" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="6" :min="0" fluid /></div>
          <div v-if="!form.isIngredient" class="field"><label>Selling price * <span class="hint">(before tax)</span></label><InputNumber v-model="form.sellPrice" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" fluid /></div>
          <div v-else class="field">
            <label>Or from a pack <span class="hint">(e.g. 1000 {{ form.unit }} for $1.60)</span></label>
            <div class="row"><InputNumber v-model="pack.size" placeholder="Pack size" :min="0" fluid /><InputNumber v-model="pack.price" placeholder="Pack price" :min="0" :min-fraction-digits="2" fluid /></div>
          </div>
        </div>
        <div class="field"><label>Description</label><Textarea v-model="form.description" rows="2" auto-resize /></div>
        <!-- The long parts open in their own popup on top of this one -->
        <div v-if="!form.isIngredient" class="secs" data-test="product-sections">
          <button v-if="canPrice" type="button" class="sec" data-test="sec-prices" aria-label="Prices by store group and delivery partner" @click="sec = 'prices'">
            <i class="pi pi-sitemap sec-ico" />
            <span class="sec-txt"><b>Prices by store group &amp; delivery partner</b><span class="small muted">{{ priceSummary }}</span></span>
            <Tag v-if="pricesChanged" value="changed" severity="warn" />
            <span class="sec-go">Edit <i class="pi pi-angle-right" /></span>
          </button>
          <button v-if="canPrice" type="button" class="sec" :disabled="!form.id" data-test="sec-saletype" aria-label="Price by sale type" @click="sec = 'saletype'">
            <i class="pi pi-shopping-bag sec-ico" />
            <span class="sec-txt"><b>Price by sale type</b><span class="small muted">{{ form.id ? 'Dine-in, take-away and app prices, with add-ons' : 'Save the product first, then set its dine-in, take-away and app prices' }}</span></span>
            <span class="sec-go">{{ form.id ? 'Edit' : '' }} <i v-if="form.id" class="pi pi-angle-right" /></span>
          </button>
          <button type="button" class="sec" data-test="sec-options" aria-label="Drink options" @click="sec = 'options'">
            <i class="pi pi-sliders-v sec-ico" />
            <span class="sec-txt"><b>Drink options</b><span class="small muted">{{ optionSummary }}</span></span>
            <span class="sec-go">Edit <i class="pi pi-angle-right" /></span>
          </button>
          <button type="button" class="sec" data-test="sec-points" aria-label="Loyalty points" @click="sec = 'points'">
            <i class="pi pi-star sec-ico" />
            <span class="sec-txt"><b>Loyalty points</b><span class="small muted">{{ pointsSummary }}</span></span>
            <Tag v-if="pointsChanged" value="changed" severity="warn" />
            <span class="sec-go">Edit <i class="pi pi-angle-right" /></span>
          </button>
          <button type="button" class="sec" data-test="sec-photo" aria-label="Photo" @click="sec = 'photo'">
            <span class="sec-thumb">
              <img v-if="photoShown && !badImg.has(photoShown)" :src="photoShown" alt="" />
              <i v-else class="pi pi-image" />
            </span>
            <span class="sec-txt"><b>Photo</b><span class="small muted">{{ photo.file ? 'New photo, saved with Save' : photo.remove && photo.original ? 'Removed when you Save' : photoShown ? 'POS tile and online menu' : 'No photo yet' }}</span></span>
            <span class="sec-go">Edit <i class="pi pi-angle-right" /></span>
          </button>
        </div>
        <div class="row" style="gap: 24px; flex-wrap: wrap">
          <label class="row"><ToggleSwitch v-model="form.isIngredient" /> Ingredient (used in recipes, not sold)</label>
          <label class="row"><ToggleSwitch v-model="form.taxable" /> Taxable</label>
          <label class="row"><ToggleSwitch v-model="form.trackStock" /> Track stock</label>
          <label v-if="!form.isIngredient" class="row"><ToggleSwitch v-model="form.onlineAvailable" /> Sell online</label>
          <label v-if="!form.isIngredient" class="row"><ToggleSwitch v-model="form.madeInHouse" /> Made here (bakery)</label>
          <label v-if="form.id" class="row"><ToggleSwitch v-model="form.isActive" /> Active (for sale)</label>
        </div>
        <div v-if="form.madeInHouse && !form.isIngredient" class="grid2 bake">
          <div class="field"><label>Pieces per batch <span class="hint">(the recipe is for one batch)</span></label><InputNumber v-model="form.batchYield" :min="0.001" :max-fraction-digits="3" fluid /></div>
          <div class="field"><label>Fresh for (hours) <span class="hint">(empty = keeps)</span></label><InputNumber v-model="form.shelfLifeHours" :min="1" :max="8760" fluid /></div>
          <p class="hint" style="grid-column: 1 / -1; margin: 0">Baking a batch (Production page) uses the ingredients and adds the pieces to stock; selling takes pieces from stock.</p>
        </div>
        <div class="row" style="justify-content: flex-end">
          <Button v-if="form.id" label="Price history" icon="pi pi-history" severity="secondary" text @click="openHistory({ id: form.id, name: form.name })" />
          <Button v-if="form.id" label="Duplicate" icon="pi pi-copy" severity="secondary" outlined style="margin-right: auto" v-tooltip.top="'New product filled from this one'" data-test="duplicate" @click="duplicate" />
          <Button label="Cancel" severity="secondary" text @click="dialog = false" />
          <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" />
        </div>
      </form>
    </Dialog>

    <!-- Product sections, each in a popup on top of the product popup. Changes are kept in the product and saved with its Save. -->
    <Dialog :visible="sec === 'points'" :header="`Loyalty points: ${form.name || 'new product'}`" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '98vw' }" data-test="dlg-points" @update:visible="(v) => !v && (sec = null)">
      <p class="small muted" style="margin-top: 0">A member <b>earns</b> these points for each one bought, instead of points for the amount paid. <b>Pay with</b> is the points that pay for one at the till (0 = cannot be paid with points). The BROWN menu sync fills them in.</p>
      <table class="pts-t">
        <thead><tr><th>Size</th><th class="r">Earn</th><th class="r">Pay with</th></tr></thead>
        <tbody>
          <tr v-for="k in pointRows" :key="k" data-test="points-row">
            <td><b>{{ k || 'Every size' }}</b></td>
            <td class="r"><InputNumber v-model="ptsMap[k].earn" :min="0" :max="999999" placeholder="0" input-class="pts-in" :aria-label="`Points earned for ${k || 'every size'}`" /></td>
            <td class="r"><InputNumber v-model="ptsMap[k].redeem" :min="0" :max="999999" placeholder="0" input-class="pts-in" :aria-label="`Points to pay for ${k || 'every size'}`" /></td>
          </tr>
        </tbody>
      </table>
      <div class="row" style="justify-content: flex-end; margin-top: 12px"><Button label="Done" icon="pi pi-check" @click="sec = null" /></div>
    </Dialog>
    <Dialog :visible="sec === 'prices'" :header="`Prices: ${form.name || 'new product'}`" modal :style="{ width: '880px' }" :breakpoints="{ '940px': '98vw' }" data-test="dlg-prices" @update:visible="(v) => !v && (sec = null)">
                  <div class="field" data-test="group-prices">
            <span class="hint">({{ sized ? 'full price of each size; empty = not offered' : 'empty = the selling price above' }})</span>
            <div v-if="loadingStores" class="small muted">Loading the prices…</div>
            <div v-else-if="!groupRows.length" class="small muted">No price groups yet: create them on the Price groups page.</div>
            <div v-else class="gp">
              <table>
                <thead><tr><th>Price group</th><th v-if="!sized" class="r">{{ partnerCols.length ? 'Walk-in' : 'Price' }}</th>
                  <th v-for="p in (sized ? [] : partnerCols)" :key="p.id" class="r partner-h" :class="{ off: !p.isActive }" :title="p.name">{{ p.code }}</th>
                  <th v-for="o in (sized ? sizes : [])" :key="o.id" class="r">{{ o.name }}</th></tr></thead>
                <tbody>
                  <tr v-if="sized" class="normal"><td class="muted">Normal <span class="small">(no group)</span></td><td v-for="o in sizes" :key="o.id" class="r muted">{{ normalSizes[o.id] != null ? money(normalSizes[o.id]!, cur) : '—' }}</td></tr>
                  <tr v-for="g in groupRows" :key="g.groupId" :class="{ here: g === hereGroup }" data-test="group-price-row">
                    <td><b>{{ g.name }}</b> <span class="small muted">{{ groupNote(g) }}</span><Tag v-if="g === hereGroup" :value="app.currentStore?.code" severity="info" class="here-tag" /></td>
                    <td v-if="!sized" class="r"><InputNumber v-model="g.price" :placeholder="g.kind === 'APP' ? 'store' : money(form.sellPrice || 0, cur)" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :input-id="'gp-' + g.groupId" /></td>
                    <td v-for="p in (sized ? [] : partnerCols)" :key="p.id" class="r partner-c" data-test="partner-price-cell">
                      <div v-if="cell(p.id, g.sg)" class="pcell" :class="{ unsold: !cell(p.id, g.sg).sold }">
                        <InputNumber v-model="cell(p.id, g.sg).price" :placeholder="cell(p.id, g.sg).sold ? money(walkInPrice(g), cur) : '—'" :disabled="!cell(p.id, g.sg).sold" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :input-id="`pp-${p.code}-${g.sg}`" :aria-label="`${p.code} price in ${g.name}`" />
                        <label class="sold-l" :for="`ps-${p.code}-${g.sg}`">
                          <Checkbox v-model="cell(p.id, g.sg).sold" binary :input-id="`ps-${p.code}-${g.sg}`" :aria-label="`${p.code} sells it in ${g.name}`" data-test="partner-sold" />
                          {{ cell(p.id, g.sg).sold ? 'sold' : 'not sold' }}
                        </label>
                      </div>
                      <span v-else class="muted small" v-tooltip.top="g.sg ? `${g.name} does not work with ${p.code}` : `${g.name} has no store group: no delivery partner prices`" data-test="partner-no-group">—</span>
                    </td>
                    <td v-for="o in (sized ? sizes : [])" :key="o.id" class="r"><InputNumber v-model="g.sizes![o.id]" placeholder="—" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" /></td>
                  </tr>
                  <template v-if="sized">
                    <template v-for="g in groupRows" :key="'pp' + g.groupId">
                      <tr v-for="p in partnerCols.filter((x) => cell(x.id, g.sg))" :key="p.id + g.groupId" class="partner-r" :class="{ unsold: !cell(p.id, g.sg).sold }" data-test="partner-size-row">
                        <td><Checkbox v-model="cell(p.id, g.sg).sold" binary :aria-label="`${p.code} sells it in ${g.name}`" v-tooltip.top="cell(p.id, g.sg).sold ? `Sold on ${p.code} (untick: not on ${p.code} in ${g.name})` : `Not sold on ${p.code} in ${g.name}`" data-test="partner-sold" />
                          <span class="pcode" :class="{ off: !p.isActive }">{{ p.code }}</span> <span class="small muted">{{ g.name }}</span><span v-if="!cell(p.id, g.sg).sold" class="small nsold"> · not sold</span></td>
                        <td v-for="o in sizes" :key="o.id" class="r"><InputNumber v-model="cell(p.id, g.sg).sizes[o.id]" :disabled="!cell(p.id, g.sg).sold" :placeholder="g.sizes?.[o.id] != null ? money(g.sizes[o.id]!, cur) : '—'" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :aria-label="`${p.code} ${o.name} in ${g.name}`" /></td>
                      </tr>
                    </template>
                  </template>
                </tbody>
              </table>
            </div>
            <span v-if="partnerCols.length" class="hint">Delivery partners (GRAB…): empty = the group's walk-in price. A partner order at the POS uses the partner's price in the store's group. Untick ☑ = not sold on that partner in that group. — = the group does not work with the partner.</span>
            <span class="hint">BROWN APP prices every BROWN App order in every store; empty = the store's own price.</span>
            <div class="row small" style="gap: 14px"><RouterLink to="/price-groups">Price groups</RouterLink><RouterLink to="/store-groups">Store groups</RouterLink><RouterLink to="/delivery-partners">Delivery partners</RouterLink></div>
          </div>
      <template #footer><span class="small muted foot-note">Saved with the product's Save.</span><Button label="Done" icon="pi pi-check" data-test="sec-done" @click="sec = null" /></template>
    </Dialog>
    <Dialog :visible="sec === 'saletype'" :header="`Price by sale type: ${form.name}`" modal :style="{ width: '760px' }" :breakpoints="{ '820px': '98vw' }" data-test="dlg-saletype" @update:visible="(v) => !v && closeSaleType()">
      <SaleTypePrices v-if="form.id && !loadingStores" ref="stPrices" :key="form.id" :product-id="form.id" :currency="cur" :here-group-id="(app.currentStore as any)?.groupId" />
      <template #footer><span class="small muted foot-note">Walk-in prices shown are the saved ones.</span><Button label="Close" severity="secondary" text @click="closeSaleType()" /><Button label="Save" icon="pi pi-check" :loading="stSaving" data-test="st-save" @click="saveSaleType" /></template>
    </Dialog>
    <Dialog :visible="sec === 'options'" :header="`Drink options: ${form.name || 'new product'}`" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }" data-test="dlg-options" @update:visible="(v) => !v && (sec = null)">
          <div class="field">
            <label>Drink options <span class="hint">(customer chooses at the POS, in this order)</span></label>
            <MultiSelect v-model="form.modifierGroupIds" :options="modifierGroups" option-label="name" option-value="id" display="chip" placeholder="None" />
          </div>
      <template #footer><Button label="Done" icon="pi pi-check" data-test="sec-done" @click="sec = null" /></template>
    </Dialog>
    <Dialog :visible="sec === 'photo'" :header="`Photo: ${form.name || 'new product'}`" modal :style="{ width: '560px' }" :breakpoints="{ '600px': '96vw' }" data-test="dlg-photo" @update:visible="(v) => !v && (sec = null)">
          <div class="field">
            <span class="hint">Shown on the POS tile and the online menu.</span>
            <div class="photo-row">
              <div class="photo-box">
                <img v-if="photoShown && !badImg.has(photoShown)" :src="photoShown" alt="" @error="badImg.add(photoShown)" />
                <span v-else class="ini" :style="{ '--c': catColor(form.categoryId) }">{{ initials(form.name || '?') }}</span>
              </div>
              <div class="photo-act">
                <input ref="fileInput" type="file" accept="image/*" hidden data-test="photo-file" @change="choosePhoto" />
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <Button :label="photoShown ? 'Change photo' : 'Upload photo'" icon="pi pi-upload" size="small" severity="secondary" :loading="photo.busy" @click="fileInput?.click()" />
                  <Button v-if="photoShown" label="Remove" icon="pi pi-trash" size="small" text severity="danger" @click="removePhoto" />
                  <Button :label="photo.link ? 'Hide link' : 'Use a link instead'" size="small" text severity="secondary" @click="photo.link = !photo.link" />
                </div>
                <span class="hint">JPG, PNG or WebP, from the computer or the phone's camera. Made smaller (800 px) before upload.
                  <b v-if="photo.file"> New photo ready ({{ Math.max(1, Math.round(photo.file.size / 1024)) }} KB): saved with Save.</b>
                  <b v-else-if="photo.remove && photo.original"> Photo removed when you Save.</b></span>
                <InputText v-if="photo.link" v-model="form.imageUrl" placeholder="https://…/latte.jpg" @input="typedLink" />
              </div>
            </div>
          </div>
      <template #footer><span class="small muted foot-note">Saved with the product's Save.</span><Button label="Done" icon="pi pi-check" data-test="sec-done" @click="sec = null" /></template>
    </Dialog>
  </div>
</template>

<style scoped>
.pts-t { width: 100%; border-collapse: collapse; }
.pts-t th, .pts-t td { padding: 6px 4px; border-bottom: 1px solid var(--border); text-align: left; }
.pts-t .r { text-align: right; }
:deep(.pts-in) { width: 110px; text-align: right; }
.secs { display: grid; gap: 8px; }
.sec { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.sec:hover:not(:disabled) { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 5%, var(--surface)); }
.sec:disabled { cursor: default; opacity: .7; }
.sec-ico { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.sec-thumb { width: 34px; height: 34px; border-radius: 9px; flex: none; overflow: hidden; display: grid; place-items: center; background: var(--bg); color: var(--text-3, #888); }
.sec-thumb img { width: 100%; height: 100%; object-fit: cover; }
.sec-txt { flex: 1; min-width: 0; display: grid; gap: 2px; }
.sec-txt .small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sec-go { flex: none; color: var(--p-primary-color); font-size: 14px; font-weight: 600; }
.foot-note { margin-right: auto; align-self: center; }
.gp { border: 1px solid var(--border); border-radius: 10px; overflow: auto; }
.gp table { width: 100%; border-collapse: collapse; }
.gp th { text-align: left; font-size: 13px; padding: 6px 10px; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--p-primary-color) 6%, var(--surface)); }
.gp th.r, .gp td.r { text-align: right; }
.gp td { padding: 5px 10px; border-bottom: 1px solid var(--border); }
.gp tr:last-child td { border-bottom: 0; }
.gp tr.here td { background: color-mix(in srgb, var(--p-primary-color) 7%, transparent); }
.gp :deep(.gp-in) { width: 96px; text-align: right; }
.here-tag { margin-left: 6px; }
.gp td.partner-c :deep(.gp-in) { width: 78px; }
.gp th.partner-h { color: var(--p-primary-color); font-family: ui-monospace, monospace; }
.gp th.partner-h.off, .pcode.off { opacity: .5; text-decoration: line-through; }
.gp tr.partner-r td { background: color-mix(in srgb, var(--p-primary-color) 3%, transparent); }
.gp tr.partner-r td:first-child { padding-left: 22px; }
.pcell { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.sold-l { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--text-2); cursor: pointer; }
.pcell.unsold .sold-l { color: #b45309; font-weight: 600; }
.pcell.unsold :deep(.gp-in), .gp tr.partner-r.unsold :deep(.gp-in) { opacity: .45; }
.gp tr.partner-r td:first-child :deep(.p-checkbox) { margin-right: 6px; vertical-align: middle; }
.nsold { color: #b45309; font-weight: 600; }
.pcode { font: 700 12px/1 ui-monospace, monospace; padding: 3px 6px; border-radius: 6px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.sched { border: 1px solid var(--border); border-radius: 12px; padding: 10px 14px; margin-bottom: 10px; display: grid; gap: 3px; }
.sched.cancelled, .sched.done { opacity: .75; }
.sched.failed { border-color: color-mix(in srgb, var(--bad) 45%, var(--border)); }
.sched-h { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.bulk-prev { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; max-height: 46vh; overflow: auto; }
.bulk-prev table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
.bulk-prev th { text-align: left; font-size: 12px; color: var(--text-2); font-weight: 600; padding: 4px 6px; border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--surface); }
.bulk-prev td { padding: 5px 6px; vertical-align: top; }
.bulk-prev tr.first td { border-top: 1px solid var(--border); }
.bulk-prev .r { text-align: right; white-space: nowrap; }
.bulk-prev .new { color: var(--p-primary-color); font-weight: 700; }
.bulk-prev tr.skip td { border-top: 1px solid var(--border); }
.cat-chips { display: flex; gap: 6px; overflow-x: auto; padding: 2px 0 12px; scrollbar-width: thin; }
.cchip { --c: var(--text-2); display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 999px; padding: 5px 12px; font: inherit; font-size: .85rem; font-weight: 600; cursor: pointer; transition: background .15s, border-color .15s; }
.cchip:hover { border-color: var(--c); }
.cchip.on { background: var(--c); border-color: var(--c); color: #fff; }
.cchip.on .dot { background: #fff; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex-shrink: 0; }
.prod { display: flex; align-items: center; gap: 12px; min-width: 220px; }
.prod.off { opacity: .6; }
.thumb { width: 42px; height: 42px; border-radius: 10px; object-fit: cover; flex-shrink: 0; background: var(--bg); }
.thumb.ini { display: grid; place-items: center; color: #fff; font-weight: 800; font-size: .85rem; background: var(--c); }
.photo-row { display: flex; gap: 14px; align-items: flex-start; }
.photo-box { width: 96px; height: 96px; border-radius: 14px; overflow: hidden; flex-shrink: 0; border: 1px solid var(--border); background: var(--bg); }
.photo-box img { width: 100%; height: 100%; object-fit: cover; display: block; }
.photo-box .ini { width: 100%; height: 100%; display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 1.6rem; background: var(--c); }
.photo-act { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
.pname { min-width: 0; }
.nm { font-weight: 650; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pcat { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.price { font-weight: 750; }
.mpill, .spill { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: .8rem; font-weight: 700; background: var(--bg); color: var(--text-2); white-space: nowrap; }
.mpill.good { background: color-mix(in srgb, var(--good) 14%, transparent); color: var(--good); }
.mpill.ok { background: color-mix(in srgb, var(--warn) 14%, transparent); color: var(--warn); }
.mpill.low, .spill.out { background: color-mix(in srgb, var(--bad) 14%, transparent); color: var(--bad); }
.bake { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 12px; border-radius: 10px; background: var(--bg); }
.size-fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 10px; }
.size-f { display: flex; flex-direction: column; gap: 4px; }
.size-f .size-h { font-size: .8rem; font-weight: 700; }
.store-picks { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.store-pick { display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px; border: 1px solid var(--p-content-border-color); border-radius: 10px; cursor: pointer; font-size: .92rem; }
.store-pick.on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 8%, transparent); }
.own-price { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--bg); font-size: .9rem; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
</style>
