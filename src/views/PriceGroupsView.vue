<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';

// Price groups: named price lists, the only place prices are set (Products → Prices, or bulk changes).
//  - Walk-in price groups (e.g. AIRPORT-P): store groups select one on the Store groups page; several can share one.
//  - ALL-P: stores whose store group selects none, and products missing in the selected price group.
//  - DP-P: delivery partner orders in every store. BROWN APP: BROWN App orders in every store.
// ALL-P, DP-P and BROWN APP are made by the system and cannot be deleted.
type Kind = 'STORE' | 'ALL' | 'PARTNER' | 'APP';
type PriceGroup = {
  id: string; code: string; name: string; kind: Kind; note: string | null; system: boolean;
  storeGroups: { id: string; code: string; name: string; stores: number }[]; stores: number;
  priceCount: number; optionCount: number;
};

const KIND: Record<Kind, { tag: string; severity: string; usedBy: string }> = {
  STORE: { tag: '', severity: 'secondary', usedBy: '' },
  ALL: { tag: 'All stores', severity: 'success', usedBy: 'Stores whose store group selects no price group, and products missing in the selected one' },
  PARTNER: { tag: 'Delivery partners', severity: 'warn', usedBy: 'Every delivery partner order (Grab, foodpanda...), in every store that sells on the partner' },
  APP: { tag: 'BROWN App', severity: 'info', usedBy: 'Every BROWN App checkout and order, in every store' },
};

const usedBy = (g: PriceGroup) => g.storeGroups.map((s) => s.name).join(', ');
const notify = useNotify();
const rows = ref<PriceGroup[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = await api.get<PriceGroup[]>('/price-groups'); } catch (e) { notify.error(e); } finally { loading.value = false; }
}
load();

const dlg = ref(false);
const saving = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', kind: 'STORE' as Kind });
function edit(g?: PriceGroup) {
  Object.assign(form, g ? { id: g.id, code: g.code, name: g.name, note: g.note ?? '', kind: g.kind } : { id: '', code: '', name: '', note: '', kind: 'STORE' });
  dlg.value = true;
}
async function save() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. AIRPORT-P');
  if (form.name.trim().length < 2) return notify.error('Type the price group name');
  saving.value = true;
  try {
    const body = { code, name: form.name.trim(), note: form.note.trim() || null };
    const g = form.id ? await api.patch<PriceGroup>(`/price-groups/${form.id}`, body) : await api.post<PriceGroup>('/price-groups', body);
    notify.success('Price group saved', `${g.code} · ${g.name}`);
    dlg.value = false;
    load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function remove(g: PriceGroup) {
  const users = g.storeGroups.map((s) => s.name).join(', ');
  if (!confirm(`Delete price group ${g.name} and its ${g.priceCount} price(s)?${users ? `\n\n${users} will sell at the ALL-P prices.` : ''}`)) return;
  try {
    await api.del(`/price-groups/${g.id}`);
    notify.success(`${g.name} deleted`);
    load();
  } catch (e) { notify.error(e); }
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Price groups</h1><div class="sub">Price lists: prices are only set here (per product); store groups select which one their stores use</div></div>
      <div class="actions"><Button label="New price group" icon="pi pi-plus" data-test="pg-new" @click="edit()" /></div>
    </div>
    <div class="card">
      <DataTable :value="rows" :loading="loading" size="small" data-key="id" :row-class="() => 'clickable'" data-test="pg-table" @row-click="edit($event.data)">
        <template #empty><span class="muted">No price groups</span></template>
        <Column header="Price group">
          <template #body="{ data }"><b>{{ data.name }}</b> <span class="mono small muted">{{ data.code }}</span>
            <Tag v-if="data.system" :value="KIND[data.kind as Kind].tag" :severity="KIND[data.kind as Kind].severity" class="ml" /></template>
        </Column>
        <Column header="Used by">
          <template #body="{ data }">
            <template v-if="data.kind === 'STORE'">
              <span v-if="data.storeGroups.length" data-test="pg-store-group"><i class="pi pi-sitemap small muted" /> {{ usedBy(data) }} <span class="small muted">· {{ data.stores }} store(s)</span></span>
              <span v-else class="small muted">No store group selects it</span>
            </template>
            <span v-else class="small">{{ KIND[data.kind as Kind].usedBy }}<span v-if="data.kind === 'ALL'" class="muted"> · {{ data.stores }} store(s)</span></span>
          </template>
        </Column>
        <Column header="Prices" class="right"><template #body="{ data }"><span class="num">{{ data.priceCount }}</span> <span v-if="data.optionCount" class="small muted">+ {{ data.optionCount }} size / add-on</span></template></Column>
        <Column class="right" style="width: 60px">
          <template #body="{ data }"><Button v-if="!data.system" icon="pi pi-trash" text rounded severity="danger" size="small" v-tooltip="'Delete'" :aria-label="`Delete ${data.name}`" @click.stop="remove(data)" /></template>
        </Column>
      </DataTable>
      <p class="small muted mt">
        Set the prices on <RouterLink to="/products">Products</RouterLink> (a product → Prices, or tick products → Change prices → One price group).
        A store sells at the price group its <RouterLink to="/store-groups">store group</RouterLink> selects; a product without a price there uses
        <b>ALL-P</b>, then its normal price. Delivery partner orders use <b>DP-P</b> and BROWN App orders <b>BROWN APP</b>; a product without a price there
        uses the store's price. Which partners a store sells on is set on <RouterLink to="/stores">Stores</RouterLink>.
      </p>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit price group' : 'New price group'" modal :style="{ width: '460px' }" :breakpoints="{ '500px': '96vw' }">
      <form class="form" @submit.prevent="save">
        <div class="form-2">
          <div class="field"><label for="pg-code">Code *</label><InputText id="pg-code" v-model="form.code" required maxlength="20" placeholder="AIRPORT-P" style="text-transform: uppercase" data-test="pg-code" /></div>
          <div class="field"><label for="pg-name">Name *</label><InputText id="pg-name" v-model="form.name" required maxlength="80" placeholder="Airport prices" data-test="pg-name" /></div>
        </div>
        <Message v-if="form.kind !== 'STORE'" severity="info" :closable="false">{{ KIND[form.kind].usedBy }}. It cannot be deleted.</Message>
        <span v-else class="hint">Store groups select it on the Store groups page.</span>
        <div class="field"><label for="pg-note">Note</label><InputText id="pg-note" v-model="form.note" maxlength="200" /></div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="pg-save" /></div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.ml { margin-left: 6px; }
.mt { margin-top: 12px; }
</style>
