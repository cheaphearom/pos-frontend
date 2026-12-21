<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/api/client';
import DateRange from '@/components/DateRange.vue';
import StatCard from '@/components/StatCard.vue';
import { useNotify } from '@/composables/useNotify';
import { usePagedList } from '@/composables/usePagedList';
import { useApp } from '@/stores/app';
import { dateTime, humanize, money } from '@/utils/format';

const app = useApp();
const router = useRouter();
const notify = useNotify();
const list = usePagedList('/brown-checkouts', { storeId: app.currentStoreId, search: '', status: null as string | null, from: null, to: null });
watch(() => app.currentStoreId, (id) => (list.filters.storeId = id));

const cur = computed(() => app.currentStore?.currency ?? 'USD');
const m = (v: any) => money(v, cur.value);
const states = [
  { v: 'OPEN', l: 'Open (can still be ordered)' },
  { v: 'EXPIRED', l: 'Expired (never ordered)' },
  { v: 'ORDERED', l: 'Ordered' },
];
const stateSeverity: Record<string, string> = { OPEN: 'info', EXPIRED: 'warn', ORDERED: 'success' };
const stateLabel: Record<string, string> = { OPEN: 'Open', EXPIRED: 'Expired', ORDERED: 'Ordered' };
const service = (s: string) => (s === 'dine_in' ? 'Dine-in' : humanize(s));

// The counts come with the list (same store, dates and search; all states)
const summary = ref<any>(null);
const keptDays = ref(30);
watch(list.rows, async () => {
  try {
    const r: any = await api.get('/brown-checkouts', { ...list.filters, status: undefined, page: 1, limit: 1 });
    summary.value = r.summary;
    keptDays.value = r.keptDays ?? 30;
  } catch { /* the list shows its own error */ }
});

// ── One checkout
const ck = ref<any>(null);
const show = ref(false);
async function open(orderNo: string) {
  try {
    ck.value = await api.get(`/brown-checkouts/${encodeURIComponent(orderNo)}`);
    show.value = true;
  } catch (e) { notify.error(e); }
}
const optionsOf = (i: any) => [i.size, ...(i.options ?? [])].filter(Boolean).join(', ');
const goSale = (receiptNo: string) => router.push({ path: '/sales', query: { receipt: receiptNo } });

onMounted(() => list.load());
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>BROWN checkouts</h1><div class="sub">Every checkout the BROWN App priced, ordered or not. Never-ordered checkouts are kept {{ keptDays }} days.</div></div>
    </div>

    <div v-if="summary" class="grid grid-4 mb" data-test="ck-summary">
      <StatCard label="Checkouts" icon="pi pi-shopping-cart" :value="String(summary.checkouts)" />
      <StatCard label="Ordered" icon="pi pi-check-circle" :value="`${summary.ordered}${summary.orderedRate !== null ? ` · ${summary.orderedRate}%` : ''}`" />
      <StatCard label="Never ordered" icon="pi pi-times-circle" :value="`${summary.expired} · ${m(summary.lostValue)}`" />
      <StatCard label="Open now" icon="pi pi-clock" :value="String(summary.open)" />
    </div>

    <div class="card">
      <div class="toolbar">
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="list.filters.search" placeholder="Order no. (BRN-…)" data-test="ck-search" /></IconField>
        <Select v-model="list.filters.status" :options="states" option-label="l" option-value="v" placeholder="All checkouts" show-clear data-test="ck-status" />
        <DateRange v-model:from="list.filters.from" v-model:to="list.filters.to" />
      </div>
      <DataTable :value="list.rows.value" lazy paginator :rows="list.page.rows" :first="list.page.first" :total-records="list.total.value"
        :rows-per-page-options="[25, 50, 100]" :loading="list.loading.value" size="small" @page="list.onPage"
        @row-click="open($event.data.orderNo)" :row-class="() => 'clickable'" data-test="ck-table">
        <template #empty><span class="muted">No BROWN checkouts found</span></template>
        <Column header="Order no."><template #body="{ data }"><span class="mono">{{ data.orderNo }}</span></template></Column>
        <Column header="Time"><template #body="{ data }">{{ dateTime(data.createdAt) }}</template></Column>
        <Column header="Store"><template #body="{ data }">{{ data.store.code }}</template></Column>
        <Column header="Service"><template #body="{ data }">{{ service(data.serviceType) }}</template></Column>
        <Column header="Member"><template #body="{ data }">
          <span v-if="data.customer?.type" class="small mono">{{ data.customer.type }}</span>
          <span v-if="data.customer?.cardNumber" class="small mono muted"> {{ data.customer.cardNumber }}</span>
          <span v-if="!data.customer" class="muted">—</span>
        </template></Column>
        <Column header="Items" class="right"><template #body="{ data }">{{ data.itemCount }}</template></Column>
        <Column header="To pay" class="right"><template #body="{ data }"><b class="num">{{ m(data.amountDue) }}</b><div v-if="data.pointsUsed" class="small muted">{{ data.pointsUsed }} pts</div></template></Column>
        <Column header="Status"><template #body="{ data }"><Tag :value="stateLabel[data.state]" :severity="stateSeverity[data.state]" /></template></Column>
        <Column header="Sale"><template #body="{ data }">
          <a v-if="data.sale" class="mono link" @click.stop="goSale(data.sale.receiptNo)">{{ data.sale.receiptNo }}</a>
          <span v-else class="muted">—</span>
        </template></Column>
      </DataTable>
    </div>

    <Drawer v-model:visible="show" position="right" :header="ck?.orderNo" style="width: min(520px, 100vw)">
      <div v-if="ck" class="ck" data-test="ck-detail">
        <div class="row-between">
          <Tag :value="stateLabel[ck.state]" :severity="stateSeverity[ck.state]" />
          <span class="small muted">{{ ck.store.code }} · {{ ck.store.name }}</span>
        </div>
        <div class="small mt">
          {{ service(ck.serviceType) }}<span v-if="ck.extra?.tableNumber"> · table {{ ck.extra.tableNumber }}</span>
          · checkout {{ dateTime(ck.createdAt) }}
          <span v-if="ck.state === 'ORDERED'"> · ordered {{ dateTime(ck.orderedAt) }}</span>
          <span v-else> · {{ ck.state === 'OPEN' ? 'expires' : 'expired' }} {{ dateTime(ck.expiresAt) }}</span>
        </div>
        <div v-if="ck.customer" class="small mt">
          Member: <span v-if="ck.customer.type" class="mono">{{ ck.customer.type }}</span>
          <span v-if="ck.customer.cardNumber" class="mono"> · card {{ ck.customer.cardNumber }}</span>
          <span v-if="ck.customer.phone"> · {{ ck.customer.phone }}</span>
          <span v-if="ck.customer.memberId" class="mono muted"> · {{ ck.customer.memberId }}</span>
        </div>
        <div v-if="ck.extra" class="small muted">
          <span v-if="ck.extra.paymentOption">Payment: {{ ck.extra.paymentOption }}</span>
          <span v-if="ck.extra.couponCode"> · coupon <span class="mono">{{ ck.extra.couponCode }}</span></span>
          <span v-if="ck.extra.address"> · {{ ck.extra.address }}</span>
          <span v-if="ck.extra.zoneId"> · zone {{ ck.extra.zoneId }}</span>
          <span v-if="ck.extra.source"> · {{ ck.extra.source }}</span>
        </div>

        <table class="r-items mt">
          <tr v-for="l in ck.quote.lines ?? []" :key="l.lineNo">
            <td>
              {{ l.name }}
              <div class="small muted">{{ l.quantity }} × {{ m(l.unitPrice) }}<span v-if="l.options?.length"> · {{ l.options.join(', ') }}</span></div>
              <div v-if="l.promotion" class="small promo"><i class="pi pi-tag" /> {{ l.promotion.name }} −{{ m(l.promotion.discount) }}</div>
              <div v-if="l.payWithPoints" class="small promo"><i class="pi pi-star" /> paid with {{ l.points }} points</div>
            </td>
            <td class="right num">{{ m(l.total) }}</td>
          </tr>
          <template v-if="!ck.quote.lines?.length">
            <tr v-for="(i, n) in ck.items" :key="n">
              <td>{{ i.sku }}<div class="small muted">{{ i.quantity }} × <span v-if="optionsOf(i)">{{ optionsOf(i) }}</span></div></td><td></td>
            </tr>
          </template>
        </table>
        <table class="r-totals">
          <tr><td>Subtotal</td><td class="right num">{{ m(ck.quote.subtotal) }}</td></tr>
          <tr v-for="(d, n) in ck.quote.discounts ?? []" :key="n"><td class="small">{{ d.name }}<span v-if="d.code" class="mono"> {{ d.code }}</span></td><td class="right num small">−{{ m(d.amount) }}</td></tr>
          <tr><td>Tax</td><td class="right num">{{ m(ck.quote.taxTotal) }}</td></tr>
          <tr><td>Total</td><td class="right num">{{ m(ck.total) }}</td></tr>
          <tr class="big"><td>To pay</td><td class="right num">{{ m(ck.amountDue) }}</td></tr>
        </table>
        <div v-if="ck.quote.warnings?.length" class="small warn mt"><i class="pi pi-exclamation-triangle" /> {{ ck.quote.warnings.join(' · ') }}</div>

        <div class="mt">
          <Button v-if="ck.sale" :label="`Open sale ${ck.sale.receiptNo}`" icon="pi pi-receipt" size="small" @click="goSale(ck.sale.receiptNo)" data-test="ck-open-sale" />
          <div v-else class="small muted">{{ ck.state === 'OPEN' ? 'Waiting for BROWN to send the paid order.' : 'The customer did not complete this order.' }}</div>
        </div>
      </div>
    </Drawer>
  </div>
</template>

<style scoped>
.mb { margin-bottom: 16px; }
.mt { margin-top: 10px; }
.row-between { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.link { cursor: pointer; color: var(--p-primary-color); text-decoration: underline; }
.promo { color: var(--p-primary-color); }
.warn { color: var(--p-orange-500, #c2410c); }
.r-items, .r-totals { width: 100%; border-collapse: collapse; }
.r-items td { padding: 6px 0; border-bottom: 1px dashed var(--border, #ddd); vertical-align: top; }
.r-totals td { padding: 3px 0; }
.r-totals .big td { font-weight: 700; font-size: 16px; border-top: 1px solid var(--border, #ddd); padding-top: 6px; }
</style>
