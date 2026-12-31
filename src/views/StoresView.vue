<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import QRCode from 'qrcode';
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import type { Category, Store } from '@/api/types';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import { nameColor } from '@/utils/colors';
import BrownStoresSync from '@/components/BrownStoresSync.vue';

const notify = useNotify();
const app = useApp();
const rows = ref<Store[]>([]);
const categories = ref<Category[]>([]);
type Station = { id: string; name: string; categoryIds: string[] };
const newStationId = () => 'st-' + Math.random().toString(36).slice(2, 10);
const loading = ref(false);
/** Sync stores: the BROWN store list */
const storesDlg = ref(false);
const dialog = ref(false);
const saving = ref(false);
const empty = () => ({ id: '', code: '', name: '', externalId: '', address: '', phone: '', receiptCompany: '', receiptCompanyKm: '', vatTin: '', receiptAddress: '', isFranchise: false, currency: 'USD', taxPercent: 10, isActive: true, khqrAccountId: '', khqrMerchantName: '', khqrCity: '', khqrMerchantId: '', khqrBank: '', hasKitchen: false, onlineOrdering: false, printAuto: false, printCustomer: true, printCashierCopy: false, printKitchen: false, printKitchenOnPay: false, printKitchenOnSend: false, kitchenPerItem: false, kitchenStations: [] as Station[], cashierMaxDiscountPercent: 10, refundNeedsApproval: true, voidNeedsApproval: true, khrOn: true, khrRate: 4100 as number | null, cashOutNeedsApproval: true, copyProductsFrom: null as string | null, partnerIds: null as string[] | null });
const form = reactive(empty());
const kitchenWhenOptions = [{ label: 'After the sale', value: 'sale' }, { label: 'When Pay is pressed', value: 'pay' }, { label: 'Send order button', value: 'send' }];
/** When kitchen / bar tickets print: after the sale, when Pay is pressed, or with the till's Send order button */
const kitchenWhen = computed<'sale' | 'pay' | 'send'>({
  get: () => (form.printKitchenOnSend ? 'send' : form.printKitchenOnPay ? 'pay' : 'sale'),
  set: (v) => { form.printKitchenOnPay = v === 'pay'; form.printKitchenOnSend = v === 'send'; },
});

// ── Cards: search and filters
const q = ref('');
const show = ref<'all' | 'active' | 'inactive' | 'unlinked'>('active');
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return rows.value
    .filter((r) => show.value === 'all' || (show.value === 'active' ? r.isActive : show.value === 'inactive' ? !r.isActive : r.isActive && !r.externalId))
    .filter((r) => !s || [r.code, r.name, r.address, r.phone, r.externalId].some((x) => (x ?? '').toLowerCase().includes(s)));
});
const counts = computed(() => ({
  all: rows.value.length, active: rows.value.filter((r) => r.isActive).length, inactive: rows.value.filter((r) => !r.isActive).length,
  unlinked: rows.value.filter((r) => r.isActive && !r.externalId).length,
}));
/** Delivery partners: each store picks the ones it sells on (their orders use the DP-P prices) */
type Partner = { id: string; code: string; name: string; isActive: boolean };
const partners = ref<Partner[]>([]);
const auth = useAuth();
/** Head office chooses a store's partners (super admins, admins allowed "stores") */
const canPartners = computed(() => auth.role === 'SUPER_ADMIN' || (auth.role === 'ADMIN' && auth.has('stores')));
const partnersOf = (r: Store) => partners.value.filter((p) => ((r as any).partnerIds ?? []).includes(p.id));
const taxText = (r: Store) => (Number(r.taxRate) * 100).toFixed(2).replace(/\.?0+$/, '') + '%';

async function load() {
  loading.value = true;
  try {
    [rows.value, partners.value] = await Promise.all([api.get<Store[]>('/stores', { includeInactive: true }), api.get<Partner[]>('/delivery-partners').catch(() => [])]);
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}
function open(s?: Store) {
  Object.assign(form, s ? { ...empty(), ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ''])), taxPercent: Number(s.taxRate) * 100, cashierMaxDiscountPercent: Number((s as any).cashierMaxDiscountPercent ?? 10), refundNeedsApproval: (s as any).refundNeedsApproval !== false, isFranchise: !!(s as any).isFranchise, voidNeedsApproval: (s as any).voidNeedsApproval !== false, khrOn: !!(s as any).khrRate, khrRate: (s as any).khrRate || 4100, cashOutNeedsApproval: (s as any).cashOutNeedsApproval !== false, kitchenStations: JSON.parse(JSON.stringify((s as any).kitchenStations ?? [])), partnerIds: [...((s as any).partnerIds ?? [])] } : { ...empty(), partnerIds: partners.value.filter((p) => p.isActive).map((p) => p.id) });
  dialog.value = true;
}
function addStation() {
  form.kitchenStations.push({ id: newStationId(), name: form.kitchenStations.length ? '' : 'Kitchen', categoryIds: [] });
}
/** A category already in another station (each category prints at one station). */
const takenBy = (st: Station, catId: string) => form.kitchenStations.find((x) => x !== st && x.categoryIds.includes(catId))?.name;
const stationCats = (st: Station) => categories.value.map((c) => ({ ...c, label: takenBy(st, c.id) ? `${c.name} (in ${takenBy(st, c.id) || 'another station'})` : c.name, disabled: !!takenBy(st, c.id) }));

/** Receipt header for tax (GDT): company name as on the patent, VAT TIN, patent address */
const RECEIPT_KEYS = ['receiptCompany', 'receiptCompanyKm', 'vatTin', 'receiptAddress'] as const;
const receiptBody = () => ({ ...Object.fromEntries(RECEIPT_KEYS.map((k) => [k, String(form[k] ?? '').trim() || null])), isFranchise: !!form.isFranchise });
/** Copy the receipt header to other stores (e.g. every BROWN-owned store shares the company name and VAT TIN) */
const copyDlg = ref(false);
const copyTo = ref<string[]>([]);
const copying = ref(false);
const copyTargets = computed(() => rows.value.filter((r) => r.isActive && r.id !== form.id && !(r as any).isFranchise));
function openCopy() { copyTo.value = []; copyDlg.value = true; }
async function copyReceipt() {
  copying.value = true;
  try {
    const { isFranchise, ...header } = receiptBody();
    for (const id of copyTo.value) await api.patch(`/stores/${id}`, header);
    notify.success('Receipt details copied', `${copyTo.value.length} store${copyTo.value.length === 1 ? '' : 's'}`);
    copyDlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { copying.value = false; }
}

async function save() {
  if (form.printKitchen && form.kitchenStations.some((st) => !st.name.trim())) return notify.error('Give every kitchen station a name');
  saving.value = true;
  try {
    const body = {
      code: form.code.toUpperCase(), name: form.name, externalId: form.externalId.trim() || null, address: form.address || undefined, phone: form.phone || undefined,
      ...receiptBody(),
      currency: form.currency.toUpperCase(), taxRate: Number((form.taxPercent / 100).toFixed(4)),
      khqrAccountId: form.khqrAccountId || null, khqrMerchantName: form.khqrMerchantName || null, khqrCity: form.khqrCity || null,
      khqrMerchantId: form.khqrMerchantId || null, khqrBank: form.khqrBank || null, hasKitchen: !!form.hasKitchen, onlineOrdering: !!form.onlineOrdering,
      printAuto: !!form.printAuto, printCustomer: !!form.printCustomer, printCashierCopy: !!form.printCashierCopy, printKitchen: !!form.printKitchen, printKitchenOnPay: !!form.printKitchenOnPay, printKitchenOnSend: !!form.printKitchenOnSend, kitchenPerItem: !!form.kitchenPerItem,
      kitchenStations: form.kitchenStations.map((st) => ({ id: st.id, name: st.name.trim(), categoryIds: st.categoryIds })),
      cashierMaxDiscountPercent: Number(form.cashierMaxDiscountPercent ?? 0), refundNeedsApproval: !!form.refundNeedsApproval, voidNeedsApproval: !!form.voidNeedsApproval,
      khrRate: form.khrOn && form.khrRate ? Math.round(form.khrRate) : null, cashOutNeedsApproval: !!form.cashOutNeedsApproval,
      ...(canPartners.value && form.partnerIds && { partnerIds: form.partnerIds }),
    };
    if (form.id) await api.patch(`/stores/${form.id}`, { ...body, isActive: form.isActive });
    else await api.post('/stores', { ...body, copyProductsFrom: form.copyProductsFrom || undefined });
    notify.success('Store saved', form.name);
    dialog.value = false;
    await Promise.all([load(), app.loadStores()]);
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
// BROWN details are never kept in the browser's storage: remove what older versions saved
try { for (const k of ['pos.brown.apiUrl', 'pos.brown.username', 'pos.brown.groupIds', 'pos.brown.devKid']) localStorage.removeItem(k); } catch { /* private window */ }

// ── Table QR codes (printable)
const origin = window.location.origin;
const qrDlg = ref(false);
const qrTables = ref(12);
const qrCodes = ref<{ label: string; url: string; img: string }[]>([]);
function openQr() {
  qrDlg.value = true;
  makeQr();
}
async function makeQr() {
  const list = [{ label: 'Order ahead', url: `${origin}/order/${form.code}` }];
  for (let t = 1; t <= Math.min(qrTables.value, 100); t++) list.push({ label: `Table ${t}`, url: `${origin}/order/${form.code}?table=${t}` });
  qrCodes.value = await Promise.all(list.map(async (x) => ({ ...x, img: await QRCode.toDataURL(x.url, { width: 360, margin: 1 }) })));
}
function printQr() {
  document.body.classList.add('printing-qr');
  window.print();
  setTimeout(() => document.body.classList.remove('printing-qr'), 500);
}

onMounted(() => {
  load();
  api.get<Category[]>('/categories').then((c) => (categories.value = c)).catch(() => {});
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Stores</h1><div class="sub"><b>{{ counts.active }}</b> active stores<template v-if="counts.inactive"> · {{ counts.inactive }} inactive</template> · <b>{{ counts.active - counts.unlinked }}</b> linked to BROWN</div></div>
      <div class="actions">
        <Button label="Sync stores" icon="pi pi-building" outlined data-test="sync-stores" @click="storesDlg = true" />
        <Button label="New store" icon="pi pi-plus" @click="open()" />
      </div>
    </div>
    <div class="toolbar st-tools">
      <IconField><InputIcon class="pi pi-search" /><InputText v-model="q" placeholder="Code, name, address, BROWN id" /></IconField>
      <SelectButton v-model="show" :options="[{ l: `Active ${counts.active}`, v: 'active' }, { l: `Not linked ${counts.unlinked}`, v: 'unlinked' }, { l: `Inactive ${counts.inactive}`, v: 'inactive' }, { l: `All ${counts.all}`, v: 'all' }]" option-label="l" option-value="v" :allow-empty="false" />
    </div>
    <div v-if="loading && !rows.length" class="muted">Loading…</div>
    <div v-else-if="!shown.length" class="card muted">No store matches.</div>
    <div class="st-grid">
      <article v-for="r in shown" :key="r.id" class="st-card" :class="{ off: !r.isActive }" :style="{ '--c': nameColor(r.code) }" tabindex="0" @click="open(r)" @keydown.enter.self="open(r)">
        <header>
          <span class="code">{{ r.code }}</span>
          <div class="t">
            <h3>{{ r.name }}</h3>
            <div class="small muted ell"><i class="pi pi-map-marker" /> {{ r.address || 'No address' }}</div>
          </div>
          <Tag v-if="!r.isActive" value="inactive" severity="secondary" />
        </header>
        <div class="feats">
          <span class="f"><i class="pi pi-percentage" /> Tax {{ taxText(r) }}</span>
          <span class="f">{{ r.currency }}</span>
          <span v-if="partnersOf(r).length" class="f" data-test="store-partners"><i class="pi pi-truck" /> {{ partnersOf(r).map((p) => p.code).join(', ') }}</span>
          <span v-if="(r as any).khrRate" class="f">៛ {{ Number((r as any).khrRate).toLocaleString() }}</span>
          <span v-if="(r as any).khqrAccountId" class="f on"><i class="pi pi-qrcode" /> KHQR</span>
          <span v-if="(r as any).hasKitchen" class="f on"><i class="pi pi-th-large" /> Café</span>
          <a v-if="(r as any).onlineOrdering" class="f on" :href="`/order/${r.code}`" target="_blank" @click.stop><i class="pi pi-globe" /> Online</a>
          <span v-if="r.phone" class="f"><i class="pi pi-phone" /> {{ r.phone }}</span>
        </div>
        <footer>
          <span v-if="r.externalId" class="brown ok" v-tooltip.top="`BROWN store id ${r.externalId}`"><i class="pi pi-link" /> BROWN <span class="mono">…{{ r.externalId.slice(-6) }}</span></span>
          <span v-else class="brown"><i class="pi pi-exclamation-circle" /> Not linked to BROWN</span>
        </footer>
      </article>
    </div>

    <Dialog v-model:visible="dialog" :header="form.id ? 'Edit store' : 'New store'" modal :style="{ width: '560px' }" :breakpoints="{ '720px': '95vw' }">
      <form class="form" @submit.prevent="save">
        <div class="form-2">
          <div class="field"><label>Code *</label><InputText v-model="form.code" required maxlength="20" :disabled="!!form.id" /><span class="hint">Used in receipt numbers, e.g. PP01</span></div>
          <div class="field"><label>Name *</label><InputText v-model="form.name" required /></div>
        </div>
        <div class="field"><label>Address</label><InputText v-model="form.address" /></div>
        <div class="field"><label>BROWN store id</label><InputText v-model="form.externalId" maxlength="50" placeholder="e.g. 820161780837506397" /><span class="hint">This store's id in the BROWN system (idoutlet), used by BROWN App orders and the store sync</span></div>
        <div class="form-2">
          <div class="field"><label>Phone</label><InputText v-model="form.phone" /></div>
          <div class="field"><label>Currency</label><InputText v-model="form.currency" maxlength="3" /></div>
        </div>
        <div class="form-2">
          <div class="field"><label>Tax rate (%)</label><InputNumber v-model="form.taxPercent" :min="0" :max="100" :max-fraction-digits="2" suffix="%" fluid /></div>
          <div v-if="form.id" class="field"><label>Status</label><label class="row"><ToggleSwitch v-model="form.isActive" /> Active</label></div>
        </div>
        <div v-if="!form.id" class="field">
          <label>Products <span class="hint">(you can change them later on the Products page)</span></label>
          <Select v-model="form.copyProductsFrom" :options="rows.filter((s) => s.isActive)" :option-label="(s: Store) => `Same products and prices as ${s.code} · ${s.name}`" option-value="id" show-clear placeholder="Every active product, at the normal price" fluid />
        </div>
        <label class="row"><ToggleSwitch v-model="form.hasKitchen" /> Café mode: queue numbers, dine-in / takeaway, barista screen</label>
        <label class="row"><ToggleSwitch v-model="form.onlineOrdering" /> Online ordering (order ahead and table QR codes)</label>
        <div v-if="form.onlineOrdering && form.code" class="small muted">
          Order page: <a :href="`/order/${form.code}`" target="_blank">{{ origin }}/order/{{ form.code }}</a>
          <Button v-if="form.id" label="Print table QR codes" icon="pi pi-qrcode" size="small" text @click="openQr" />
        </div>
        <h3 style="margin: 8px 0 0">Receipt header (tax / GDT)</h3>
        <div class="receipt-hdr" data-test="receipt-header">
          <label class="row"><ToggleSwitch v-model="form.isFranchise" data-test="is-franchise" /> Franchise store <span class="small muted">· the receipt shows the franchisee's company, VAT TIN and patent address</span></label>
          <div class="form-2">
            <div class="field"><label>{{ form.isFranchise ? "Franchisee's company name" : 'Company name' }} (patent)</label><InputText v-model="form.receiptCompany" maxlength="150" placeholder="e.g. BROWN Coffee Co., Ltd." data-test="receipt-company" /></div>
            <div class="field"><label>Company name in Khmer</label><InputText v-model="form.receiptCompanyKm" maxlength="150" class="km" data-test="receipt-company-km" /></div>
          </div>
          <div class="field"><label>VAT TIN</label><InputText v-model="form.vatTin" maxlength="30" placeholder="e.g. L001-104000002" data-test="vat-tin" /></div>
          <div class="field"><label>Address on the patent</label><InputText v-model="form.receiptAddress" maxlength="500" :placeholder="form.address ? 'Empty = the store address' : ''" data-test="receipt-address" /><span class="hint">Printed under the VAT TIN. The store's own address and phone print at the bottom of the receipt.</span></div>
          <div v-if="form.id && !form.isFranchise" class="row" style="justify-content: flex-end">
            <Button label="Copy to other stores…" icon="pi pi-copy" size="small" text data-test="receipt-copy" @click="openCopy" />
          </div>
        </div>
        <h3 style="margin: 8px 0 0">Printing after each sale</h3>
        <label class="row"><ToggleSwitch v-model="form.printAuto" /> Print automatically after payment (no Print button)</label>
        <div class="row" style="flex-wrap: wrap; gap: 6px 18px">
          <label class="row"><Checkbox v-model="form.printCustomer" binary /> Customer receipt</label>
          <label class="row"><Checkbox v-model="form.printCashierCopy" binary /> Cashier copy</label>
          <label class="row"><Checkbox v-model="form.printKitchen" binary /> Kitchen ticket (no prices)</label>
        </div>
        <div v-if="form.printKitchen" class="kitchen-when" data-test="kitchen-when">
          <span class="small muted">Kitchen / bar tickets print</span>
          <SelectButton v-model="kitchenWhen" :options="kitchenWhenOptions" option-label="label" option-value="value" :allow-empty="false" size="small" />
          <span v-if="kitchenWhen === 'send'" class="small muted">The till gets a <b>Send order</b> button: it prints only what is new or changed (CANCEL lines for items taken off). Anything not sent prints when the sale completes.</span>
        </div>
        <label v-if="form.printKitchen" class="row" data-test="kitchen-per-item"><ToggleSwitch v-model="form.kitchenPerItem" /> One slip per item (each cup), numbered across the order: 1/3, 2/3, 3/3, each at its station's printer</label>
        <div v-if="form.printKitchen" class="stations" data-test="stations">
          <div class="row" style="justify-content: space-between"><b class="small">Kitchen stations</b>
            <Button label="Add station" icon="pi pi-plus" size="small" text data-test="station-add" @click="addStation" /></div>
          <span v-if="!form.kitchenStations.length" class="hint">None: one kitchen ticket with every item, on the till's kitchen printer. Add stations (e.g. Bar for drinks, Kitchen for food) to print each station's items on its own printer.</span>
          <template v-else>
            <div v-for="(st, i) in form.kitchenStations" :key="st.id" class="station">
              <InputText v-model="st.name" maxlength="30" placeholder="Station name, e.g. Bar" class="st-name" />
              <MultiSelect v-model="st.categoryIds" :options="stationCats(st)" option-label="label" option-value="id" option-disabled="disabled" display="chip" filter placeholder="Categories it prepares (optional)" class="st-cats" />
              <Button icon="pi pi-trash" text rounded severity="secondary" aria-label="Remove station" @click="form.kitchenStations.splice(i, 1)" />
            </div>
            <span class="hint">Each station gets a ticket with only its items: products whose <b>Kitchen station</b> (Products) has this name, else their category (sub-categories included). A station may have no categories, e.g. Hot Drink and Cold Drink set per product. Items in no station are not printed. Each station's printer is set on the Printers page.</span>
          </template>
        </div>
        <span class="hint">Each till chooses its receipt and kitchen printers on the POS (Printers). Without QZ Tray on the till, slips use the browser's printing.</span>
        <template v-if="canPartners">
        <h3 style="margin: 8px 0 0">Delivery partners</h3>
        <div v-if="partners.length && form.partnerIds" class="pchecks" data-test="store-partner-checks">
          <label v-for="p in partners" :key="p.id" class="pcheck" :class="{ on: form.partnerIds.includes(p.id) }">
            <Checkbox v-model="form.partnerIds" :value="p.id" :input-id="`sp-${p.code}`" />
            <span><b>{{ p.code }}</b> {{ p.name }}<span v-if="!p.isActive" class="muted small"> · off</span></span>
          </label>
        </div>
        <span class="hint">{{ partners.length ? 'The store takes orders only from the ticked partners, at the DP-P prices (Price groups). None ticked: no delivery orders.' : 'No delivery partners yet: add them on the Delivery partners page.' }}</span>
        </template>
        <h3 style="margin: 8px 0 0">Riel cash (USD / KHR)</h3>
        <div class="form-2">
          <label class="row" style="align-self: center"><ToggleSwitch v-model="form.khrOn" /> Take cash in riel and give change in riel</label>
          <div v-if="form.khrOn" class="field"><label>Exchange rate</label><InputNumber v-model="form.khrRate" :min="1000" :max="10000" suffix=" ៛ = $1" fluid /><span class="hint">Prices stay in dollars; riel is rounded to 100</span></div>
        </div>
        <h3 style="margin: 8px 0 0">Cashier controls</h3>
        <div class="form-2">
          <div class="field"><label>Cashier discount limit</label><InputNumber v-model="form.cashierMaxDiscountPercent" suffix=" %" :min="0" :max="100" :max-fraction-digits="2" fluid /><span class="hint">Manual discounts above this need a manager PIN (promotions and coupons do not count)</span></div>
          <div class="field" style="align-content: center; gap: 10px">
            <label class="row"><ToggleSwitch v-model="form.refundNeedsApproval" /> Cashier refunds need a manager PIN</label>
            <label class="row"><ToggleSwitch v-model="form.voidNeedsApproval" /> Cashier voids need a manager PIN</label>
            <label class="row"><ToggleSwitch v-model="form.cashOutNeedsApproval" /> Cashier cash-outs need a manager PIN</label>
          </div>
        </div>
        <h3 style="margin: 8px 0 0">KHQR payments (Bakong)</h3>
        <div class="form-2">
          <div class="field"><label>Bakong account ID</label><InputText v-model="form.khqrAccountId" placeholder="myshop@aclb" maxlength="32" /><span class="hint">Leave empty to turn KHQR off for this store</span></div>
          <div class="field"><label>Name shown to customers</label><InputText v-model="form.khqrMerchantName" maxlength="25" :placeholder="form.name.slice(0, 25)" /></div>
        </div>
        <div class="form-2">
          <div class="field"><label>City</label><InputText v-model="form.khqrCity" maxlength="15" placeholder="Phnom Penh" /></div>
          <div class="field"><label>Bank</label><InputText v-model="form.khqrBank" maxlength="32" placeholder="ACLEDA Bank Plc" /></div>
        </div>
        <div class="field"><label>Merchant ID <span class="hint">(only for Bakong merchant accounts)</span></label><InputText v-model="form.khqrMerchantId" maxlength="32" /></div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" /></div>
      </form>
    </Dialog>

    <BrownStoresSync v-model:visible="storesDlg" @synced="load" />

    <Dialog v-model:visible="qrDlg" header="Table QR codes" modal :style="{ width: '900px' }" :breakpoints="{ '940px': '98vw' }">
      <div class="row" style="margin-bottom: 12px">
        <span>Tables</span><InputNumber v-model="qrTables" :min="1" :max="100" :input-style="{ width: '80px' }" @update:model-value="makeQr" />
        <span class="spacer" style="flex: 1" />
        <Button label="Print" icon="pi pi-print" @click="printQr" />
      </div>
      <div id="print-qr" class="qr-grid">
        <div v-for="q in qrCodes" :key="q.url" class="qr-card">
          <div class="qr-store">{{ form.name }}</div>
          <img :src="q.img" :alt="q.label" />
          <b>{{ q.label }}</b>
          <div class="qr-hint">Scan to order · pay with KHQR</div>
        </div>
      </div>
    </Dialog>
  </div>
  <Dialog v-model:visible="copyDlg" header="Copy receipt header to other stores" modal :style="{ width: '480px' }" :breakpoints="{ '600px': '95vw' }" data-test="receipt-copy-dlg">
    <div class="stack">
      <div class="small muted">Copies the company name, Khmer name, VAT TIN and patent address of <b>{{ form.code }}</b> to the stores you choose. Franchise stores are not listed: they keep their own details. Save this store first if you just changed them.</div>
      <MultiSelect v-model="copyTo" :options="copyTargets" :option-label="(r: Store) => `${r.code} · ${r.name}`" option-value="id" filter display="chip" :max-selected-labels="6" placeholder="Choose stores" fluid data-test="receipt-copy-stores" />
      <div class="row" style="gap: 12px"><a href="#" class="small" @click.prevent="copyTo = copyTargets.map((r) => r.id)">All BROWN stores ({{ copyTargets.length }})</a><a href="#" class="small" @click.prevent="copyTo = []">None</a></div>
      <div class="row" style="justify-content: flex-end"><Button label="Copy" icon="pi pi-check" :disabled="!copyTo.length" :loading="copying" data-test="receipt-copy-go" @click="copyReceipt" /></div>
    </div>
  </Dialog>
</template>

<style>
.qr-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.qr-card { border: 1px dashed var(--border); border-radius: 12px; padding: 12px; text-align: center; display: grid; gap: 6px; justify-items: center; break-inside: avoid; }
.qr-card img { width: 160px; height: 160px; }
.qr-store { font-weight: 700; }
.qr-hint { font-size: 12px; color: var(--text-2); }
@media print {
  body.printing-qr * { visibility: hidden; }
  body.printing-qr #print-qr, body.printing-qr #print-qr * { visibility: visible; color: #000 !important; }
  body.printing-qr #print-qr { position: absolute; left: 0; top: 0; width: 100%; grid-template-columns: repeat(3, 1fr); }
}
.kitchen-when { display: grid; gap: 6px; }
</style>

<style scoped>
.receipt-hdr { display: flex; flex-direction: column; gap: 8px; }
.stations { background: var(--bg); border-radius: 10px; padding: 10px 12px; display: grid; gap: 8px; }
.station { display: grid; grid-template-columns: 150px 1fr auto; gap: 8px; align-items: center; }
.station .st-cats { min-width: 0; }
@media (max-width: 560px) { .station { grid-template-columns: 1fr auto; } .station .st-cats { grid-column: 1 / -1; } }
.st-tools { margin-bottom: 14px; }
.st-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; align-items: start; }
.st-card { position: relative; display: flex; flex-direction: column; gap: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; box-shadow: var(--shadow); padding: 16px; cursor: pointer; overflow: hidden; transition: transform .15s ease, box-shadow .15s ease, border-color .15s; }
.st-card::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 4px; background: var(--c); }
.st-card:hover, .st-card:focus-visible { transform: translateY(-2px); box-shadow: 0 6px 22px rgba(15, 23, 42, .12); border-color: color-mix(in srgb, var(--c) 40%, var(--border)); outline: none; }
.st-card.off { opacity: .6; }
.st-card header { display: flex; align-items: center; gap: 12px; }
.code { flex-shrink: 0; min-width: 52px; height: 44px; padding: 0 8px; border-radius: 12px; display: grid; place-items: center; font-weight: 800; font-size: .9rem; letter-spacing: .02em; color: #fff; background: var(--c); }
.t { min-width: 0; flex: 1; }
.t h3 { margin: 0 0 2px; font-size: 1rem; font-weight: 750; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.feats { display: flex; flex-wrap: wrap; gap: 6px; }
.f { display: inline-flex; align-items: center; gap: 5px; font-size: .78rem; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: var(--bg); color: var(--text-2); text-decoration: none; }
.f .pi { font-size: .75rem; }
.f.on { background: color-mix(in srgb, var(--c) 13%, transparent); color: var(--c); }
.st-card footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 10px; border-top: 1px solid var(--border); }
.brown { display: inline-flex; align-items: center; gap: 6px; font-size: .82rem; font-weight: 600; color: var(--warn); }
.brown.ok { color: var(--good); }
@media (prefers-reduced-motion: reduce) { .st-card, .st-card:hover { transition: none; transform: none; } }
.pchecks { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px; }
.pcheck { display: flex; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; cursor: pointer; }
.pcheck.on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 6%, var(--surface)); }
</style>
