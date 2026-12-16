<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Store groups (e.g. City stores, Tourist area, Roastery store): each store is in one group, and each group sells at
 * one price group (Price groups page), never per store. A product without a price there sells at its normal price.
 * Delivery partner prices: see Delivery partners.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import RadioButton from 'primevue/radiobutton';
import { nameColor } from '@/utils/colors';

type GStore = { id: string; code: string; name: string; isActive: boolean; groupId: string | null; oldStorePrices: number };
type Group = { id: string; code: string; name: string; note: string | null; priceCount: number; priceGroup: { id: string; code: string; name: string } | null; partnerIds: string[]; stores: GStore[] };
type PriceGroup = { id: string; code: string; name: string; kind: 'STORE' | 'APP'; storeGroup: { id: string; name: string } | null };
type Partner = { id: string; code: string; name: string; isActive: boolean };
type Diff = { productId: string; sku: string; name: string; store: string; group: string; keep: 'GROUP' | 'STORE' };

const notify = useNotify();
const groups = ref<Group[]>([]);
const partners = ref<Partner[]>([]);
const priceGroups = ref<PriceGroup[]>([]);
/** The price groups a group can use: its own, and the free ones (BROWN APP never) */
const pgOptions = computed(() => [
  { id: null, label: 'None: the normal prices' },
  ...priceGroups.value.filter((p) => p.kind === 'STORE' && (!p.storeGroup || p.storeGroup.id === form.id)).map((p) => ({ id: p.id, label: `${p.name} (${p.code})` })),
]);
/** The partners a group works with, in the partners' order */
const partnersOf = (g: Group) => partners.value.filter((p) => g.partnerIds?.includes(p.id));
const ungrouped = ref<GStore[]>([]);
const loading = ref(false);
const allStores = computed(() => [...groups.value.flatMap((g) => g.stores), ...ungrouped.value].sort((a, b) => a.code.localeCompare(b.code)));
const groupName = (id: string | null) => groups.value.find((g) => g.id === id)?.name ?? null;
const oldPriceStores = computed(() => ungrouped.value.filter((s) => s.oldStorePrices > 0));

async function load() {
  loading.value = true;
  try {
    const [r, ps, pgs] = await Promise.all([api.get<{ groups: Group[]; ungrouped: GStore[] }>('/store-groups'), api.get<Partner[]>('/delivery-partners'), api.get<PriceGroup[]>('/price-groups').catch(() => [])]);
    partners.value = ps;
    priceGroups.value = pgs;
    groups.value = r.groups;
    ungrouped.value = r.ungrouped;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}

// ── New / rename a group
const dlg = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', priceGroupId: null as string | null, partnerIds: [] as string[] });
const saving = ref(false);
function openGroup(g?: Group) {
  // a new group starts with every active partner (untick the ones it does not use)
  Object.assign(form, { id: g?.id ?? '', code: g?.code ?? '', name: g?.name ?? '', note: g?.note ?? '', priceGroupId: g?.priceGroup?.id ?? null, partnerIds: g ? [...g.partnerIds] : partners.value.filter((p) => p.isActive).map((p) => p.id) });
  dlg.value = true;
}
async function saveGroup() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. CITY');
  if (form.name.trim().length < 2) return notify.error('Type the group name');
  saving.value = true;
  try {
    const was = groups.value.find((g) => g.id === form.id)?.priceGroup?.id ?? null;
    if (form.id && was !== form.priceGroupId && groups.value.find((g) => g.id === form.id)?.stores.length
      && !confirm(`Change the price group of "${form.name.trim()}"?\n\nIts stores sell at the new price group's prices right away (tills within 5 minutes).`)) return;
    const body = { code, name: form.name.trim(), note: form.note.trim() || null, priceGroupId: form.priceGroupId, partnerIds: form.partnerIds };
    if (form.id) await api.patch(`/store-groups/${form.id}`, body);
    else await api.post('/store-groups', body);
    notify.success(form.id ? 'Group saved' : 'Group created', body.name);
    dlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function removeGroup(g: Group) {
  const n = g.stores.length;
  if (!confirm(`Delete the group "${g.name}"?${n ? `\n\n${n} store(s) will sell at the normal prices.` : ''}${g.priceGroup ? `\n\nIts price group ${g.priceGroup.name} stays (free for another group).` : ''}`)) return;
  try {
    await api.del(`/store-groups/${g.id}`);
    notify.success('Group deleted', g.name);
    await load();
  } catch (e) { notify.error(e); }
}

// ── Put a store in a group: when its prices differ from the group's, choose which to keep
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
    const prev = await api.get<{ adoptAll: boolean; differences: Omit<Diff, 'keep'>[] }>(`/store-groups/${g.id}/join-preview`, { storeId: store.id });
    if (!prev.differences.length) {
      const msg = prev.adoptAll && store.oldStorePrices
        ? `Put ${store.code} in "${g.name}"?\n\nThe group is empty: ${store.code}'s ${store.oldStorePrices} store price(s) become the group's prices.`
        : `Put ${store.code} in "${g.name}"?${store.groupId ? `\n\nIt leaves "${groupName(store.groupId)}".` : ''}\nIts prices are the same as the group's.`;
      if (!confirm(msg)) return;
      return doJoin(g, store, []);
    }
    Object.assign(join, { open: true, busy: false, group: g, store, diffs: prev.differences.map((d) => ({ ...d, keep: 'GROUP' as const })) });
  } catch (e) { notify.error(e); }
}
function keepAll(k: 'GROUP' | 'STORE') {
  for (const d of join.diffs) d.keep = k;
}
const keptStore = computed(() => join.diffs.filter((d) => d.keep === 'STORE').length);
async function doJoin(g: Group, store: GStore, keep: string[]) {
  join.busy = true;
  try {
    await api.put(`/store-groups/stores/${store.id}`, { groupId: g.id, keepStorePrices: keep });
    notify.success(`${store.code} is in "${g.name}"`, keep.length ? `${keep.length} store price(s) now used by the whole group` : 'It sells at the group prices. Tills update within 5 minutes.');
    join.open = false;
    await load();
  } catch (e) { notify.error(e); } finally { join.busy = false; }
}
async function takeOut(g: Group, s: GStore) {
  if (!confirm(`Take ${s.code} out of "${g.name}"?\n\n${s.code} will sell at the normal prices until you put it in another group.`)) return;
  try {
    await api.put(`/store-groups/stores/${s.id}`, { groupId: null });
    notify.success(`${s.code} taken out of "${g.name}"`, 'It sells at the normal prices.');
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
        <div class="sub">Each store is in one group, and each group sells at one price group (set the prices on Products, by price group). A product without a price there sells at its normal price.</div>
      </div>
      <div class="actions">
        <Button label="New group" icon="pi pi-plus" data-test="group-new" @click="openGroup()" />
      </div>
    </div>

    <Message v-if="oldPriceStores.length" severity="warn" :closable="false" data-test="old-prices">
      <b>{{ oldPriceStores.map((s) => s.code).join(', ') }}</b> still {{ oldPriceStores.length === 1 ? 'has' : 'have' }} old store prices.
      Put {{ oldPriceStores.length === 1 ? 'it' : 'each one' }} in a group: the prices move into the group (you choose when they differ).
    </Message>

    <div v-if="!groups.length && !loading" class="card empty">
      <i class="pi pi-sitemap" />
      <div><b>No store groups yet.</b> Create one (e.g. "City stores", "Roastery store"), then add its stores.</div>
    </div>

    <div class="groups">
      <div v-for="g in groups" :key="g.id" class="card group" data-test="group-card">
        <div class="g-head">
          <span class="g-ico" :style="{ '--c': nameColor(g.name) }"><i class="pi pi-sitemap" /></span>
          <div class="g-title">
            <b class="g-name">{{ g.name }}</b> <span class="g-code" data-test="group-code">{{ g.code }}</span>
            <div class="small muted">{{ g.stores.length }} store(s) · <span data-test="group-price-group"><i class="pi pi-tag" /> {{ g.priceGroup ? `${g.priceGroup.name} (${g.priceCount} price(s))` : 'no price group: normal prices' }}</span><template v-if="g.note"> · {{ g.note }}</template></div>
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
        <div class="partners" data-test="group-partners">
          <span class="small muted"><i class="pi pi-truck" /> Delivery partners:</span>
          <span v-for="p in partnersOf(g)" :key="p.id" class="ptag" :class="{ off: !p.isActive }" v-tooltip.top="p.isActive ? p.name : `${p.name} (turned off)`">{{ p.code }}</span>
          <span v-if="!partnersOf(g).length" class="ptag none">No delivery</span>
          <button type="button" class="link small" data-test="group-partners-edit" @click="openGroup(g)">Change</button>
        </div>
        <Select :model-value="pick[g.id] ?? null" :options="storeOptions(g)" option-label="label" option-value="id" placeholder="+ Add a store" filter
          size="small" class="add" data-test="group-add" @update:model-value="addStore(g, $event)" />
      </div>

      <div v-if="ungrouped.length" class="card group none" data-test="ungrouped">
        <div class="g-head">
          <span class="g-ico none"><i class="pi pi-inbox" /></span>
          <div class="g-title">
            <b class="g-name">No group</b>
            <div class="small muted">Normal prices{{ oldPriceStores.length ? ', or their old store prices' : '' }}. Add them to a group above.</div>
          </div>
        </div>
        <div class="chips">
          <span v-for="s in ungrouped" :key="s.id" class="chip" :class="{ off: !s.isActive }">
            <b>{{ s.code }}</b> {{ s.name }}
            <Tag v-if="s.oldStorePrices" :value="`${s.oldStorePrices} old price(s)`" severity="warn" />
          </span>
        </div>
      </div>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit group' : 'New store group'" modal :style="{ width: '460px' }" :breakpoints="{ '520px': '95vw' }">
      <form class="form" @submit.prevent="saveGroup">
        <div class="field"><label for="g-code">Code *</label><InputText id="g-code" v-model="form.code" maxlength="20" placeholder="e.g. CITY" class="code-in" autofocus @input="form.code = form.code.toUpperCase()" />
          <small class="muted">Short code for the group, shown on reports and price lists.</small></div>
        <div class="field"><label for="g-name">Name *</label><InputText id="g-name" v-model="form.name" maxlength="80" placeholder="e.g. City stores" /></div>
        <div class="field"><label for="g-pg">Price group</label>
          <Select input-id="g-pg" v-model="form.priceGroupId" :options="pgOptions" option-label="label" option-value="id" data-test="group-price-group-select" />
          <span class="hint">The prices its stores sell at. A price group is used by one store group; make new ones on <RouterLink to="/price-groups">Price groups</RouterLink>.</span>
        </div>
        <div class="field"><label for="g-note">Note</label><InputText id="g-note" v-model="form.note" maxlength="200" placeholder="e.g. Phnom Penh shops" /></div>
        <div class="field">
          <label>Delivery partners</label>
          <div v-if="partners.length" class="pchecks" data-test="group-partner-checks">
            <label v-for="p in partners" :key="p.id" class="pcheck" :class="{ on: form.partnerIds.includes(p.id) }">
              <Checkbox v-model="form.partnerIds" :value="p.id" :input-id="`gp-${p.code}`" />
              <span><b>{{ p.code }}</b> {{ p.name }}<span v-if="!p.isActive" class="muted small"> · off</span></span>
            </label>
          </div>
          <small class="muted">{{ partners.length ? 'The group\'s stores take orders only from the ticked partners. None ticked: no delivery orders.' : 'No delivery partners yet: add them on the Delivery partners page.' }}</small>
        </div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="dlg = false" />
          <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="group-save" />
        </div>
      </form>
    </Dialog>

    <Dialog v-model:visible="join.open" :header="`Put ${join.store?.code} in ${join.group?.name}`" modal :style="{ width: '760px' }" :breakpoints="{ '820px': '96vw' }">
      <div class="form" data-test="join-dlg">
        <p class="muted" style="margin: 0">
          {{ join.diffs.length }} product(s) have a different price in <b>{{ join.store?.code }}</b> and in <b>{{ join.group?.name }}</b>.
          Choose the price the whole group uses. Other products use the group price.
        </p>
        <div class="row" style="gap: 6px">
          <Button label="All: group price" size="small" severity="secondary" outlined @click="keepAll('GROUP')" />
          <Button :label="`All: ${join.store?.code} price`" size="small" severity="secondary" outlined @click="keepAll('STORE')" />
        </div>
        <div class="diffs">
          <table>
            <thead><tr><th>Product</th><th>{{ join.group?.name }}</th><th>{{ join.store?.code }} now</th></tr></thead>
            <tbody>
              <tr v-for="d in join.diffs" :key="d.productId" data-test="join-diff">
                <td><b>{{ d.name }}</b><div class="mono small muted">{{ d.sku }}</div></td>
                <td><label class="opt" :class="{ on: d.keep === 'GROUP' }"><RadioButton v-model="d.keep" value="GROUP" :input-id="'g-' + d.productId" /> {{ d.group }}</label></td>
                <td><label class="opt" :class="{ on: d.keep === 'STORE' }"><RadioButton v-model="d.keep" value="STORE" :input-id="'s-' + d.productId" /> {{ d.store }}</label></td>
              </tr>
            </tbody>
          </table>
        </div>
        <Message v-if="keptStore" severity="info" :closable="false" size="small">
          {{ keptStore }} price(s) from {{ join.store?.code }} become the group price, for every store in {{ join.group?.name }}.
        </Message>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="join.open = false" />
          <Button :label="`Put ${join.store?.code} in the group`" icon="pi pi-check" :loading="join.busy" data-test="join-save"
            @click="doJoin(join.group!, join.store!, join.diffs.filter((d) => d.keep === 'STORE').map((d) => d.productId))" />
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
.partners { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 10px 0 4px; }
.ptag { font-size: .75rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.ptag.off { opacity: .55; text-decoration: line-through; }
.ptag.none { background: var(--bg); color: var(--text-3); }
.link { background: none; border: 0; padding: 0 4px; color: var(--p-primary-color); cursor: pointer; font: inherit; text-decoration: underline; }
.pchecks { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px; }
.pcheck { display: flex; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; cursor: pointer; }
.pcheck.on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 6%, var(--surface)); }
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
.opt { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.opt.on { background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); font-weight: 600; }
</style>
