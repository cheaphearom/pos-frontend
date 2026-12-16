<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';

// Price groups: named price lists (e.g. ROASTERY PARK). Product prices are set per price group (Products → Prices).
// A store group sells at one price group, and a price group is used by one store group. BROWN APP prices every
// BROWN App order in every store: it is never given to a store group and cannot be deleted.
type PriceGroup = {
  id: string; code: string; name: string; kind: 'STORE' | 'APP'; note: string | null;
  storeGroup: { id: string; code: string; name: string; stores: number } | null; priceCount: number; optionCount: number;
};
type StoreGroup = { id: string; code: string; name: string; priceGroup: { id: string } | null; stores: unknown[] };

const notify = useNotify();
const rows = ref<PriceGroup[]>([]);
const storeGroups = ref<StoreGroup[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try {
    const [pgs, sg] = await Promise.all([api.get<PriceGroup[]>('/price-groups'), api.get<{ groups: StoreGroup[] }>('/store-groups')]);
    rows.value = pgs;
    storeGroups.value = sg.groups;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}
load();

const dlg = ref(false);
const saving = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', kind: 'STORE' as 'STORE' | 'APP', storeGroupId: null as string | null });
const editing = computed(() => rows.value.find((r) => r.id === form.id) ?? null);
/** Store groups this price group can be given to: free ones, and the one using it now */
const sgOptions = computed(() => [
  { id: null, label: 'None' },
  ...storeGroups.value.filter((g) => !g.priceGroup || g.priceGroup.id === form.id).map((g) => ({ id: g.id, label: `${g.name} (${g.stores.length} store(s))` })),
]);
const taken = computed(() => storeGroups.value.filter((g) => g.priceGroup && g.priceGroup.id !== form.id).length);
function edit(g?: PriceGroup) {
  Object.assign(form, g
    ? { id: g.id, code: g.code, name: g.name, note: g.note ?? '', kind: g.kind, storeGroupId: g.storeGroup?.id ?? null }
    : { id: '', code: '', name: '', note: '', kind: 'STORE', storeGroupId: null });
  dlg.value = true;
}
async function save() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. RPARK');
  if (form.name.trim().length < 2) return notify.error('Type the price group name');
  const was = editing.value?.storeGroup?.id ?? null;
  if (form.kind === 'STORE' && form.id && was !== form.storeGroupId) {
    const from = editing.value?.storeGroup?.name, to = storeGroups.value.find((g) => g.id === form.storeGroupId)?.name;
    const msg = [from && `"${from}" will sell at the normal prices.`, to && `"${to}" will sell at ${form.name.trim()}'s prices.`].filter(Boolean).join('\n');
    if (!confirm(`Change the store group of ${form.name.trim()}?\n\n${msg}\nTills update within 5 minutes.`)) return;
  }
  saving.value = true;
  try {
    const body = { code, name: form.name.trim(), note: form.note.trim() || null, ...(form.kind === 'STORE' && { storeGroupId: form.storeGroupId }) };
    const g = form.id ? await api.patch<PriceGroup>(`/price-groups/${form.id}`, body) : await api.post<PriceGroup>('/price-groups', body);
    notify.success('Price group saved', `${g.code} · ${g.name}${g.storeGroup ? ` → ${g.storeGroup.name}` : ''}`);
    dlg.value = false;
    load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function remove(g: PriceGroup) {
  if (!confirm(`Delete price group ${g.name} and its ${g.priceCount} price(s)?${g.storeGroup ? `\n\n"${g.storeGroup.name}" will sell at the normal prices.` : ''}`)) return;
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
      <div><h1>Price groups</h1><div class="sub">Price lists: set each product's price per price group, then give each store group its price group</div></div>
      <div class="actions"><Button label="New price group" icon="pi pi-plus" data-test="pg-new" @click="edit()" /></div>
    </div>
    <div class="card">
      <DataTable :value="rows" :loading="loading" size="small" data-key="id" :row-class="() => 'clickable'" data-test="pg-table" @row-click="edit($event.data)">
        <template #empty><span class="muted">No price groups</span></template>
        <Column header="Price group">
          <template #body="{ data }"><b>{{ data.name }}</b> <span class="mono small muted">{{ data.code }}</span>
            <Tag v-if="data.kind === 'APP'" value="BROWN App" severity="info" class="ml" /></template>
        </Column>
        <Column header="Used by">
          <template #body="{ data }">
            <span v-if="data.kind === 'APP'" class="small">Every BROWN App order, in every store</span>
            <span v-else-if="data.storeGroup" data-test="pg-store-group"><i class="pi pi-sitemap small muted" /> {{ data.storeGroup.name }} <span class="small muted">· {{ data.storeGroup.stores }} store(s)</span></span>
            <span v-else class="small muted">No store group</span>
          </template>
        </Column>
        <Column header="Prices" class="right"><template #body="{ data }"><span class="num">{{ data.priceCount }}</span> <span v-if="data.optionCount" class="small muted">+ {{ data.optionCount }} size / add-on</span></template></Column>
        <Column class="right" style="width: 60px">
          <template #body="{ data }"><Button v-if="data.kind === 'STORE'" icon="pi pi-trash" text rounded severity="danger" size="small" v-tooltip="'Delete'" :aria-label="`Delete ${data.name}`" @click.stop="remove(data)" /></template>
        </Column>
      </DataTable>
      <p class="small muted mt">
        Set the prices on <RouterLink to="/products">Products</RouterLink> (a product → Prices, or tick products → Change prices → One price group).
        A store sells at the price group of its <RouterLink to="/store-groups">store group</RouterLink>; a product without a price there sells at its normal price.
        <b>BROWN APP</b> prices every BROWN App checkout and order in every store; a product without a BROWN APP price uses the store's price.
        Dine-in, take-away and delivery partner prices stay per store group.
      </p>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit price group' : 'New price group'" modal :style="{ width: '460px' }" :breakpoints="{ '500px': '96vw' }">
      <form class="form" @submit.prevent="save">
        <div class="form-2">
          <div class="field"><label for="pg-code">Code *</label><InputText id="pg-code" v-model="form.code" required maxlength="20" placeholder="RPARK" style="text-transform: uppercase" data-test="pg-code" /></div>
          <div class="field"><label for="pg-name">Name *</label><InputText id="pg-name" v-model="form.name" required maxlength="80" placeholder="ROASTERY PARK" data-test="pg-name" /></div>
        </div>
        <div v-if="form.kind === 'STORE'" class="field"><label for="pg-sg">Store group</label>
          <Select input-id="pg-sg" v-model="form.storeGroupId" :options="sgOptions" option-label="label" option-value="id" data-test="pg-store-group-select" />
          <span class="hint">Its stores sell at these prices. A store group has one price group{{ taken ? `; ${taken} store group(s) already have another one` : '' }}.</span>
        </div>
        <Message v-else severity="info" :closable="false">BROWN APP prices every BROWN App order in every store. It is not given to a store group.</Message>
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
