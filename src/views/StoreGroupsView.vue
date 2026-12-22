<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Store groups (e.g. AIRPORT-S): each store is in one group, and each group selects the price group its stores sell
 * at (several groups can select the same one; none = ALL-P). Prices are only set on price groups. A product without
 * a price in the selected price group uses ALL-P, then its normal price. Delivery partners are chosen per store.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { nameColor } from '@/utils/colors';

type GStore = { id: string; code: string; name: string; isActive: boolean; groupId: string | null };
type Group = { id: string; code: string; name: string; note: string | null; priceCount: number; priceGroup: { id: string; code: string; name: string; kind: string } | null; stores: GStore[] };
type PriceGroup = { id: string; code: string; name: string; kind: 'STORE' | 'ALL' | 'PARTNER' | 'APP' };
type Diff = { productId: string; sku: string; name: string; store: string; group: string };

const notify = useNotify();
const groups = ref<Group[]>([]);
const priceGroups = ref<PriceGroup[]>([]);
/** The price groups a store group can select: walk-in ones (shared) and ALL-P; never DP-P or BROWN APP */
const pgOptions = computed(() => [
  { id: null, label: 'None: ALL-P' },
  ...priceGroups.value.filter((p) => p.kind === 'STORE' || p.kind === 'ALL').map((p) => ({ id: p.id, label: `${p.name} (${p.code})` })),
]);
const ungrouped = ref<GStore[]>([]);
const loading = ref(false);
const allStores = computed(() => [...groups.value.flatMap((g) => g.stores), ...ungrouped.value].sort((a, b) => a.code.localeCompare(b.code)));
const groupName = (id: string | null) => groups.value.find((g) => g.id === id)?.name ?? null;

async function load() {
  loading.value = true;
  try {
    const [r, pgs] = await Promise.all([api.get<{ groups: Group[]; ungrouped: GStore[] }>('/store-groups'), api.get<PriceGroup[]>('/price-groups').catch(() => [])]);
    priceGroups.value = pgs;
    groups.value = r.groups;
    ungrouped.value = r.ungrouped;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}

// ── New / rename a group
const dlg = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', priceGroupId: null as string | null });
const saving = ref(false);
function openGroup(g?: Group) {
  Object.assign(form, { id: g?.id ?? '', code: g?.code ?? '', name: g?.name ?? '', note: g?.note ?? '', priceGroupId: g?.priceGroup?.id ?? null });
  dlg.value = true;
}
async function saveGroup() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. AIRPORT-S');
  if (form.name.trim().length < 2) return notify.error('Type the group name');
  saving.value = true;
  try {
    const was = groups.value.find((g) => g.id === form.id)?.priceGroup?.id ?? null;
    if (form.id && was !== form.priceGroupId && groups.value.find((g) => g.id === form.id)?.stores.length
      && !confirm(`Change the price group of "${form.name.trim()}"?\n\nIts stores sell at the new price group's prices right away (tills within 5 minutes).`)) return;
    const body = { code, name: form.name.trim(), note: form.note.trim() || null, priceGroupId: form.priceGroupId };
    if (form.id) await api.patch(`/store-groups/${form.id}`, body);
    else await api.post('/store-groups', body);
    notify.success(form.id ? 'Group saved' : 'Group created', body.name);
    dlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function removeGroup(g: Group) {
  const n = g.stores.length;
  if (!confirm(`Delete the group "${g.name}"?${n ? `\n\n${n} store(s) will sell at the ALL-P prices.` : ''}${g.priceGroup ? `\n\nIts price group ${g.priceGroup.name} stays.` : ''}`)) return;
  try {
    await api.del(`/store-groups/${g.id}`);
    notify.success('Group deleted', g.name);
    await load();
  } catch (e) { notify.error(e); }
}

// ── Put a store in a group: it takes the group's prices (the products whose price changes are shown first)
const pick = reactive<Record<string, string | null>>({});
const join = reactive({ open: false, busy: false, group: null as Group | null, store: null as GStore | null, diffs: [] as Diff[] });
const storeOptions = (g: Group) => allStores.value
  .filter((s) => s.groupId !== g.id)
  .map((s) => ({ id: s.id, label: `${s.code} ${s.name}${s.groupId ? ` (now in ${groupName(s.groupId)})` : ''}${!s.isActive ? ' · inactive' : ''}` }));
async function addStore(g: Group, storeId: string | null) {
  pick[g.id] = null;
  const store = allStores.value.find((s) => s.id === storeId);
  if (!store) return;
  try {
    const prev = await api.get<{ differences: Diff[] }>(`/store-groups/${g.id}/join-preview`, { storeId: store.id });
    if (!prev.differences.length) {
      if (!confirm(`Put ${store.code} in "${g.name}"?${store.groupId ? `\n\nIt leaves "${groupName(store.groupId)}".` : ''}\nIts prices stay the same.`)) return;
      return doJoin(g, store);
    }
    Object.assign(join, { open: true, busy: false, group: g, store, diffs: prev.differences });
  } catch (e) { notify.error(e); }
}
async function doJoin(g: Group, store: GStore) {
  join.busy = true;
  try {
    await api.put(`/store-groups/stores/${store.id}`, { groupId: g.id });
    notify.success(`${store.code} is in "${g.name}"`, 'It sells at the group\'s prices. Tills update within 5 minutes.');
    join.open = false;
    await load();
  } catch (e) { notify.error(e); } finally { join.busy = false; }
}
async function takeOut(g: Group, s: GStore) {
  if (!confirm(`Take ${s.code} out of "${g.name}"?\n\n${s.code} will sell at the ALL-P prices until you put it in another group.`)) return;
  try {
    await api.put(`/store-groups/stores/${s.id}`, { groupId: null });
    notify.success(`${s.code} taken out of "${g.name}"`, 'It sells at the ALL-P prices.');
    await load();
  } catch (e) { notify.error(e); }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Store groups</h1>
        <div class="sub">Each store is in one group, and each group selects the price group its stores sell at (several groups can share one; none = ALL-P). Prices are set on Price groups.</div>
      </div>
      <div class="actions">
        <Button label="New group" icon="pi pi-plus" data-test="group-new" @click="openGroup()" />
      </div>
    </div>

    <div v-if="!groups.length && !loading" class="card empty">
      <i class="pi pi-sitemap" />
      <div><b>No store groups yet.</b> Create one (e.g. "AIRPORT-S"), select its price group, then add its stores.</div>
    </div>

    <div class="groups">
      <div v-for="g in groups" :key="g.id" class="card group" data-test="group-card">
        <div class="g-head">
          <span class="g-ico" :style="{ '--c': nameColor(g.name) }"><i class="pi pi-sitemap" /></span>
          <div class="g-title">
            <b class="g-name">{{ g.name }}</b> <span class="g-code" data-test="group-code">{{ g.code }}</span>
            <div class="small muted">{{ g.stores.length }} store(s) · <span data-test="group-price-group"><i class="pi pi-tag" /> {{ g.priceGroup ? `${g.priceGroup.name} (${g.priceCount} price(s))` : 'no price group: ALL-P' }}</span><template v-if="g.note"> · {{ g.note }}</template></div>
          </div>
          <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit" v-tooltip.top="'Code, name, price group, note'" data-test="group-edit" @click="openGroup(g)" />
          <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete group" v-tooltip.top="'Delete group'" data-test="group-del" @click="removeGroup(g)" />
        </div>
        <div class="chips">
          <span v-for="s in g.stores" :key="s.id" class="chip" :class="{ off: !s.isActive }" data-test="group-store">
            <b>{{ s.code }}</b> {{ s.name }}
            <button type="button" class="x" :aria-label="`Take ${s.code} out`" @click="takeOut(g, s)"><i class="pi pi-times" /></button>
          </span>
          <span v-if="!g.stores.length" class="muted small">No stores yet</span>
        </div>
        <Select :model-value="pick[g.id] ?? null" :options="storeOptions(g)" option-label="label" option-value="id" placeholder="+ Add a store" filter
          size="small" class="add" data-test="group-add" @update:model-value="addStore(g, $event)" />
      </div>

      <div v-if="ungrouped.length" class="card group none" data-test="ungrouped">
        <div class="g-head">
          <span class="g-ico none"><i class="pi pi-inbox" /></span>
          <div class="g-title">
            <b class="g-name">No group</b>
            <div class="small muted">ALL-P prices. Add them to a group above.</div>
          </div>
        </div>
        <div class="chips">
          <span v-for="s in ungrouped" :key="s.id" class="chip" :class="{ off: !s.isActive }">
            <b>{{ s.code }}</b> {{ s.name }}
          </span>
        </div>
      </div>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit group' : 'New store group'" modal :style="{ width: '460px' }" :breakpoints="{ '520px': '95vw' }">
      <form class="form" @submit.prevent="saveGroup">
        <div class="field"><label for="g-code">Code *</label><InputText id="g-code" v-model="form.code" maxlength="20" placeholder="e.g. AIRPORT-S" class="code-in" autofocus @input="form.code = form.code.toUpperCase()" />
          <small class="muted">Short code for the group, shown on reports and price lists.</small></div>
        <div class="field"><label for="g-name">Name *</label><InputText id="g-name" v-model="form.name" maxlength="80" placeholder="e.g. Airport stores" /></div>
        <div class="field"><label for="g-pg">Price group</label>
          <Select input-id="g-pg" v-model="form.priceGroupId" :options="pgOptions" option-label="label" option-value="id" data-test="group-price-group-select" />
          <span class="hint">The prices its stores sell at; several store groups can select the same one. A product without a price there uses ALL-P. Make new ones on <RouterLink to="/price-groups">Price groups</RouterLink>.</span>
        </div>
        <div class="field"><label for="g-note">Note</label><InputText id="g-note" v-model="form.note" maxlength="200" placeholder="e.g. Phnom Penh shops" /></div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="dlg = false" />
          <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="group-save" />
        </div>
      </form>
    </Dialog>

    <Dialog v-model:visible="join.open" :header="`Put ${join.store?.code} in ${join.group?.name}`" modal :style="{ width: '760px' }" :breakpoints="{ '820px': '96vw' }">
      <div class="form" data-test="join-dlg">
        <p class="muted" style="margin: 0">
          {{ join.diffs.length }} product(s) will change price in <b>{{ join.store?.code }}</b>: it takes the prices of <b>{{ join.group?.name }}</b>.
          To change a price, edit it in its price group.
        </p>
        <div class="diffs">
          <table>
            <thead><tr><th>Product</th><th>{{ join.store?.code }} now</th><th>In {{ join.group?.name }}</th></tr></thead>
            <tbody>
              <tr v-for="d in join.diffs" :key="d.productId" data-test="join-diff">
                <td><b>{{ d.name }}</b><div class="mono small muted">{{ d.sku }}</div></td>
                <td class="muted">{{ d.store }}</td>
                <td><b>{{ d.group }}</b></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="join.open = false" />
          <Button :label="`Put ${join.store?.code} in the group`" icon="pi pi-check" :loading="join.busy" data-test="join-save"
            @click="doJoin(join.group!, join.store!)" />
        </div>
      </div>
    </Dialog>
  </div>
</template>

<style scoped>
.groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; margin-top: 14px; }
.group { display: grid; gap: 12px; align-content: start; }
.group.none { border-style: dashed; }
.g-head { display: flex; align-items: center; gap: 10px; }
.g-ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--c, var(--p-primary-color)) 16%, transparent); color: var(--c, var(--p-primary-color)); }
.g-ico.none { --c: var(--muted, #888); }
.g-title { flex: 1; min-width: 0; }
.g-name { font-size: 17px; }
.g-code { font: 600 12px/1 ui-monospace, monospace; padding: 3px 6px; border-radius: 6px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); vertical-align: 2px; }
.code-in { text-transform: uppercase; font-family: ui-monospace, monospace; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 6px 5px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); font-size: 14px; }
.chip.off { opacity: .55; }
.chip .x { border: 0; background: transparent; color: var(--muted, #888); cursor: pointer; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; }
.chip .x:hover { background: color-mix(in srgb, var(--bad, #dc2626) 14%, transparent); color: var(--bad, #dc2626); }
.add { width: 100%; }
.empty { display: flex; align-items: center; gap: 14px; margin-top: 14px; }
.empty i { font-size: 28px; color: var(--p-primary-color); }
.diffs { max-height: 50vh; overflow: auto; border: 1px solid var(--border); border-radius: 10px; }
.diffs table { width: 100%; border-collapse: collapse; }
.diffs th { position: sticky; top: 0; background: var(--surface); text-align: left; font-size: 13px; padding: 8px 10px; border-bottom: 1px solid var(--border); }
.diffs td { padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
</style>
