<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Delivery partners (Grab, foodpanda, Nham24...): the cashier enters their orders at the POS with the partner's
 * order number. Partner orders use the DP-P price group (Price groups); each store picks its partners (Stores).
 * Settlement with head office: each partner keeps a commission (% of what it pays, incl. tax) and pays the rest;
 * one balance per partner, all stores together. Payouts are recorded here (amount, date, reference).
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { nameColor } from '@/utils/colors';
import { businessDay, date, money } from '@/utils/format';

type Partner = { id: string; code: string; name: string; isActive: boolean; sortOrder: number; sales: number; unlisted: number; stores: { id: string; code: string; name: string }[] };
type Balance = {
  partnerId: string; commissionPercent: number; orders: number; owed: number; commission: number; netDue: number;
  paid: number; balance: number; payouts: number; lastPaidOn: string | null;
};
type Payout = { id: string; amount: number; paidOn: string; reference: string | null; note: string | null; createdAt: string; createdBy: string | null };

const notify = useNotify();
const partners = ref<Partner[]>([]);
const allStores = ref<{ id: string; code: string; name: string }[]>([]);
const balances = ref<Record<string, Balance>>({});
const loading = ref(false);
const bal = (p: Partner) => balances.value[p.id];
const totalDue = computed(() => Object.values(balances.value).reduce((s, b) => s + b.balance, 0));

async function load() {
  loading.value = true;
  try {
    const [list, b, st] = await Promise.all([api.get<Partner[]>('/delivery-partners'), api.get<Balance[]>('/delivery-partners/balances'), api.get<{ id: string; code: string; name: string; isActive: boolean }[]>('/stores')]);
    partners.value = list;
    allStores.value = st.filter((x) => x.isActive);
    balances.value = Object.fromEntries(b.map((x) => [x.partnerId, x]));
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}

const dlg = ref(false);
const form = reactive({ id: '', code: '', name: '', sortOrder: 0, commissionPercent: 0 as number | null, storeIds: [] as string[] });
const saving = ref(false);
function open(p?: Partner) {
  Object.assign(form, { id: p?.id ?? '', code: p?.code ?? '', name: p?.name ?? '', sortOrder: p?.sortOrder ?? partners.value.length, commissionPercent: p ? bal(p)?.commissionPercent ?? 0 : 0, storeIds: allStores.value.map((g) => g.id) });
  dlg.value = true;
}
async function save() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. GRAB');
  if (form.name.trim().length < 2) return notify.error('Type the partner name');
  const before = form.id ? balances.value[form.id]?.commissionPercent : undefined;
  saving.value = true;
  try {
    const body = { code, name: form.name.trim(), sortOrder: form.sortOrder || 0, commissionPercent: form.commissionPercent || 0 };
    if (form.id) await api.patch(`/delivery-partners/${form.id}`, body);
    else await api.post('/delivery-partners', { ...body, storeIds: form.storeIds });
    notify.success(form.id ? 'Partner saved' : 'Partner added',
      before !== undefined && before !== body.commissionPercent ? `${code}: new orders use ${body.commissionPercent}% commission; orders already made keep ${before}%` : `${code} · ${body.name}`);
    dlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function toggle(p: Partner) {
  try {
    await api.patch(`/delivery-partners/${p.id}`, { isActive: !p.isActive });
    notify.success(`${p.code} ${p.isActive ? 'turned off' : 'turned on'}`, p.isActive ? 'Cashiers can no longer pick it. Its prices are kept.' : 'Cashiers can pick it at the POS.');
    await load();
  } catch (e) { notify.error(e); }
}
async function remove(p: Partner) {
  if (p.sales) return notify.error(`${p.code} has ${p.sales} order(s): turn it off instead`);
  if (!confirm(`Delete ${p.code} "${p.name}"?`)) return;
  try {
    await api.del(`/delivery-partners/${p.id}`);
    notify.success('Partner deleted', p.code);
    await load();
  } catch (e) { notify.error(e); }
}

// payouts: money the partner paid to head office
const payDlg = ref(false);
const payPartner = ref<Partner | null>(null);
const payouts = ref<Payout[]>([]);
const pay = reactive({ amount: null as number | null, paidOn: businessDay(), reference: '', note: '' });
const paying = ref(false);
async function openPayouts(p: Partner) {
  payPartner.value = p;
  const b = bal(p);
  Object.assign(pay, { amount: b && b.balance > 0 ? b.balance : null, paidOn: businessDay(), reference: '', note: '' });
  payouts.value = [];
  payDlg.value = true;
  try { payouts.value = await api.get<Payout[]>(`/delivery-partners/${p.id}/payouts`); } catch (e) { notify.error(e); }
}
async function addPayout() {
  const p = payPartner.value!;
  if (!pay.amount || pay.amount <= 0) return notify.error('Type the amount the partner paid');
  if (!pay.paidOn) return notify.error('Pick the day the money arrived');
  paying.value = true;
  try {
    await api.post(`/delivery-partners/${p.id}/payouts`, { amount: pay.amount, paidOn: pay.paidOn, reference: pay.reference.trim() || undefined, note: pay.note.trim() || undefined });
    notify.success('Payout recorded', `${p.code} paid ${money(pay.amount)} on ${date(pay.paidOn)}`);
    await Promise.all([load(), openPayouts(p)]);
  } catch (e) { notify.error(e); } finally { paying.value = false; }
}
async function removePayout(x: Payout) {
  const p = payPartner.value!;
  if (!confirm(`Delete the payout of ${money(x.amount)} on ${date(x.paidOn)}? The partner's balance goes up by that amount.`)) return;
  try {
    await api.del(`/delivery-partners/payouts/${x.id}`);
    notify.success('Payout deleted', `${p.code} · ${money(x.amount)}`);
    await Promise.all([load(), openPayouts(p)]);
  } catch (e) { notify.error(e); }
}
onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Delivery partners</h1>
        <div class="sub">Grab, foodpanda… The cashier picks the partner and types its order number at the POS; the partner pays and settles later.
          Partner orders use the DP-P prices (Price groups); each store picks the partners it sells on (Stores).</div>
      </div>
      <div class="actions"><Button label="New partner" icon="pi pi-plus" data-test="partner-new" @click="open()" /></div>
    </div>

    <div v-if="!partners.length && !loading" class="card empty">
      <i class="pi pi-car" />
      <div><b>No delivery partners yet.</b> Add one (e.g. GRAB · Grab); its orders use the DP-P prices.</div>
    </div>

    <div v-else-if="Object.keys(balances).length" class="card due mt" data-test="partners-due">
      <i class="pi pi-wallet" />
      <div><span class="muted small">Partners still owe head office (all stores)</span><b class="num">{{ money(totalDue) }}</b></div>
      <div class="small muted hint">Balance = what the partner owes for its orders (paid by partner, incl. tax, after refunds), minus its commission, minus the payouts recorded.</div>
    </div>

    <div class="list">
      <div v-for="p in partners" :key="p.id" class="card partner" :class="{ off: !p.isActive }" data-test="partner-card">
        <div class="top">
          <span class="ico" :style="{ '--c': nameColor(p.code) }"><i class="pi pi-car" /></span>
          <div class="title">
            <div><span class="code">{{ p.code }}</span> <b>{{ p.name }}</b> <Tag v-if="!p.isActive" value="Off" severity="secondary" /></div>
            <div class="small muted">{{ p.sales }} order(s)<span v-if="bal(p)"> · commission {{ bal(p).commissionPercent }}%</span></div>
          </div>
          <ToggleSwitch :model-value="p.isActive" :aria-label="`${p.code} on`" v-tooltip.top="p.isActive ? 'On: cashiers can pick it' : 'Off'" data-test="partner-on" @update:model-value="toggle(p)" />
          <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit" v-tooltip.top="'Code, name, commission, order'" data-test="partner-edit" @click="open(p)" />
          <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete" :disabled="p.sales > 0" v-tooltip.top="p.sales ? 'Has orders: turn it off instead' : 'Delete'" @click="remove(p)" />
        </div>
        <div class="where" data-test="partner-groups">
          <span class="small muted"><i class="pi pi-shop" /> Stores:</span>
          <span v-for="g in p.stores.slice(0, 12)" :key="g.id" class="gtag" v-tooltip.top="g.name">{{ g.code }}</span>
          <span v-if="p.stores.length > 12" class="gtag">+{{ p.stores.length - 12 }}</span>
          <span v-if="!p.stores.length" class="gtag none">None: no store takes its orders</span>
          <RouterLink to="/stores" class="small">Change</RouterLink>
          <RouterLink v-if="p.unlisted" :to="{ path: '/products', query: { notOn: p.id } }" class="small" data-test="partner-unlisted">· not sold: {{ p.unlisted }} (product × group)</RouterLink>
        </div>
        <div v-if="bal(p)" class="settle" data-test="partner-balance">
          <div><span class="small muted">Balance due</span><b class="num" :class="{ neg: bal(p).balance < 0 }">{{ money(bal(p).balance) }}</b></div>
          <div class="small muted grow">
            owes {{ money(bal(p).owed) }} − commission {{ money(bal(p).commission) }} − paid {{ money(bal(p).paid) }}
            <div v-if="bal(p).lastPaidOn">last payout {{ date(bal(p).lastPaidOn) }}</div>
            <div v-if="bal(p).balance < 0">paid more than it owes</div>
          </div>
          <Button label="Payouts" icon="pi pi-wallet" size="small" outlined data-test="partner-payouts" @click="openPayouts(p)" />
        </div>
      </div>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit delivery partner' : 'New delivery partner'" modal :style="{ width: '440px' }" :breakpoints="{ '500px': '95vw' }">
      <form class="form" @submit.prevent="save">
        <div class="field"><label for="p-code">Code *</label><InputText id="p-code" v-model="form.code" maxlength="20" placeholder="e.g. GRAB" class="code-in" autofocus @input="form.code = form.code.toUpperCase()" /></div>
        <div class="field"><label for="p-name">Name *</label><InputText id="p-name" v-model="form.name" maxlength="80" placeholder="e.g. Grab" /></div>
        <div class="field">
          <label for="p-comm">Commission</label>
          <InputNumber input-id="p-comm" v-model="form.commissionPercent" :min="0" :max="100" :max-fraction-digits="2" suffix=" %" data-test="partner-commission" />
          <small class="muted">The partner keeps this % of what it pays for each order (total incl. tax). A change applies to new orders only.</small>
        </div>
        <div v-if="!form.id && allStores.length" class="field">
          <label>Stores</label>
          <div class="gchecks" data-test="partner-store-checks">
            <label v-for="g in allStores" :key="g.id" class="row small"><Checkbox v-model="form.storeIds" :value="g.id" /> <b>{{ g.code }}</b> {{ g.name }}</label>
          </div>
          <small class="muted">The ticked stores take its orders. Change it later on the Stores page.</small>
        </div>
        <div class="field"><label for="p-order">Order on the POS</label><InputNumber input-id="p-order" v-model="form.sortOrder" :min="0" :max="9999" show-buttons /></div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="dlg = false" />
          <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="partner-save" />
        </div>
      </form>
    </Dialog>

    <Dialog v-model:visible="payDlg" :header="`${payPartner?.code ?? ''} payouts`" modal :style="{ width: '560px' }" :breakpoints="{ '600px': '95vw' }">
      <div v-if="payPartner && bal(payPartner)" class="sum" data-test="payout-summary">
        <div><span class="small muted">Owes (all stores)</span><b>{{ money(bal(payPartner).owed) }}</b></div>
        <div><span class="small muted">Commission</span><b>− {{ money(bal(payPartner).commission) }}</b></div>
        <div><span class="small muted">Paid</span><b>− {{ money(bal(payPartner).paid) }}</b></div>
        <div><span class="small muted">Balance due</span><b class="num" :class="{ neg: bal(payPartner).balance < 0 }">{{ money(bal(payPartner).balance) }}</b></div>
      </div>
      <form class="form pay" @submit.prevent="addPayout">
        <h4>Record a payout</h4>
        <div class="pay-row">
          <div class="field"><label for="po-amount">Amount *</label><InputNumber input-id="po-amount" v-model="pay.amount" mode="currency" currency="USD" :min="0" data-test="payout-amount" /></div>
          <div class="field"><label for="po-day">Paid on *</label><InputText id="po-day" v-model="pay.paidOn" type="date" :max="businessDay()" data-test="payout-date" /></div>
        </div>
        <div class="field"><label for="po-ref">Reference</label><InputText id="po-ref" v-model="pay.reference" maxlength="60" placeholder="Bank transfer or settlement number" data-test="payout-ref" /></div>
        <div class="field"><label for="po-note">Note</label><InputText id="po-note" v-model="pay.note" maxlength="200" placeholder="e.g. week 48" /></div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Record payout" icon="pi pi-check" :loading="paying" data-test="payout-save" /></div>
      </form>
      <h4>Payouts</h4>
      <div v-if="!payouts.length" class="small muted">No payouts recorded yet.</div>
      <DataTable v-else :value="payouts" size="small" data-test="payout-list" scrollable scroll-height="260px">
        <Column header="Paid on"><template #body="{ data }">{{ date(data.paidOn) }}</template></Column>
        <Column header="Amount" class="right"><template #body="{ data }"><b>{{ money(data.amount) }}</b></template></Column>
        <Column header="Reference"><template #body="{ data }">{{ data.reference || '—' }}<div v-if="data.note" class="small muted">{{ data.note }}</div></template></Column>
        <Column header="By"><template #body="{ data }"><span class="small">{{ data.createdBy || '—' }}</span></template></Column>
        <Column style="width: 44px"><template #body="{ data }"><Button icon="pi pi-trash" text rounded size="small" severity="danger" aria-label="Delete payout" data-test="payout-delete" @click="removePayout(data)" /></template></Column>
      </DataTable>
    </Dialog>
  </div>
</template>

<style scoped>
.where { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
.gtag { font-size: .75rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: var(--bg); color: var(--text-2); border: 1px solid var(--border); }
.gtag.none { color: #b45309; border-color: color-mix(in srgb, #d97706 40%, transparent); }
.gchecks { display: grid; gap: 6px; }
.list { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; margin-top: 14px; }
.partner { display: flex; flex-direction: column; gap: 10px; }
.partner .top { display: flex; align-items: center; gap: 10px; }
.partner.off { opacity: .65; }
.ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--c, var(--p-primary-color)) 16%, transparent); color: var(--c, var(--p-primary-color)); }
.title { flex: 1; min-width: 0; }
.code { font: 700 12px/1 ui-monospace, monospace; padding: 3px 6px; border-radius: 6px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); vertical-align: 1px; }
.code-in { text-transform: uppercase; font-family: ui-monospace, monospace; }
.empty { display: flex; align-items: center; gap: 14px; margin-top: 14px; }
.empty i, .due > i { font-size: 28px; color: var(--p-primary-color); }
.due { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.due b { display: block; font-size: 22px; }
.due .hint { flex: 1; min-width: 220px; }
.settle { display: flex; align-items: center; gap: 12px; padding-top: 10px; border-top: 1px solid var(--p-content-border-color); }
.settle b { display: block; font-size: 18px; }
.settle .grow { flex: 1; min-width: 0; }
.neg { color: var(--p-orange-500); }
.sum { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
.sum > div { padding: 8px 10px; border-radius: 10px; background: color-mix(in srgb, var(--p-primary-color) 6%, transparent); }
.sum b { display: block; }
.pay { margin-bottom: 14px; }
.pay h4 { margin: 0; }
.pay-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
@media (max-width: 480px) { .list { grid-template-columns: 1fr; } .sum { grid-template-columns: 1fr 1fr; } .pay-row { grid-template-columns: 1fr; } }
</style>
