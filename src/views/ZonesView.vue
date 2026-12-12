<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Zones: a plain name on each store (e.g. "Zone 21" with 4 stores). A store manager given a zone name (in Users)
 * opens every store with that zone, including stores put in it later. Each store is in one zone or none, and a zone
 * exists while a store has it. Not the same as store groups, which set prices.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';
import { nameColor } from '@/utils/colors';

type ZStore = { id: string; code: string; name: string; isActive: boolean; zone: string | null };
type Manager = { id: string; fullName: string; isActive: boolean };
type Zone = { name: string; managers: Manager[]; stores: ZStore[] };

const notify = useNotify();
const app = useApp();
const zones = ref<Zone[]>([]);
const unzoned = ref<ZStore[]>([]);
const loading = ref(false);
const allStores = computed(() => [...zones.value.flatMap((z) => z.stores), ...unzoned.value].sort((a, b) => a.code.localeCompare(b.code)));

async function load() {
  loading.value = true;
  try {
    const r = await api.get<{ zones: Zone[]; unzoned: ZStore[] }>('/zones');
    zones.value = r.zones;
    unzoned.value = r.unzoned;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}
/** After a change: the zones page, and the store list in the top bar (it is grouped by zone) */
async function reload() {
  await Promise.all([load(), app.loadStores()]);
}
const save = (name: string, storeIds: string[], oldName?: string) => api.put('/zones', { name, storeIds, ...(oldName && { oldName }) });

// ── New / edit a zone
const dlg = ref(false);
const form = reactive({ oldName: '', name: '', storeIds: [] as string[] });
const saving = ref(false);
const storeChoices = computed(() => allStores.value.map((s) => ({
  id: s.id, label: `${s.code} ${s.name}${s.zone && s.zone !== form.oldName ? ` (now in ${s.zone})` : ''}`,
})));
function openZone(z?: Zone) {
  Object.assign(form, { oldName: z?.name ?? '', name: z?.name ?? '', storeIds: z ? z.stores.map((s) => s.id) : [] });
  dlg.value = true;
}
async function saveZone() {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (!name) return notify.error('Type the zone name, e.g. Zone 21');
  if (!form.storeIds.length) return notify.error('Pick at least one store. To remove the zone, delete it.');
  const moving = allStores.value.filter((s) => form.storeIds.includes(s.id) && s.zone && s.zone !== form.oldName);
  if (moving.length && !confirm(`${moving.map((s) => s.code).join(', ')} will move here from ${[...new Set(moving.map((s) => s.zone))].join(', ')}.\n\nTheir managers there will no longer open them through that zone.`)) return;
  saving.value = true;
  try {
    await save(name, form.storeIds, form.oldName || undefined);
    notify.success(form.oldName ? 'Zone saved' : 'Zone created', name);
    dlg.value = false;
    await reload();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}

async function removeZone(z: Zone) {
  const who = z.managers.length ? `\n\n${z.managers.length} manager(s) will no longer open these stores, unless they were given a store one by one.` : '';
  if (!confirm(`Delete the zone "${z.name}"?\n\nIts ${z.stores.length} store(s) stay open and will be in no zone.${who}`)) return;
  try {
    await api.del(`/zones?name=${encodeURIComponent(z.name)}`);
    notify.success('Zone deleted', z.name);
    await reload();
  } catch (e) { notify.error(e); }
}

// ── Add / take out one store straight from a card
const pick = reactive<Record<string, string | null>>({});
const addOptions = (z: Zone) => allStores.value.filter((s) => s.zone !== z.name).map((s) => ({ id: s.id, label: `${s.code} ${s.name}${s.zone ? ` (in ${s.zone})` : ''}` }));
async function addStore(z: Zone, storeId: string | null) {
  if (!storeId) return;
  const s = allStores.value.find((x) => x.id === storeId)!;
  if (s.zone && !confirm(`Move ${s.code} from "${s.zone}" to "${z.name}"?`)) { pick[z.name] = null; return; }
  try {
    await save(z.name, [...z.stores.map((x) => x.id), storeId]);
    notify.success(`${s.code} added`, z.name);
    await reload();
  } catch (e) { notify.error(e); } finally { pick[z.name] = null; }
}
async function takeOut(z: Zone, s: ZStore) {
  if (z.stores.length === 1) return removeZone(z);
  if (!confirm(`Take ${s.code} out of "${z.name}"?${z.managers.length ? `\n\nThe zone's managers will no longer open ${s.code}, unless they were given it one by one.` : ''}`)) return;
  try {
    await save(z.name, z.stores.filter((x) => x.id !== s.id).map((x) => x.id));
    notify.success(`${s.code} taken out`, z.name);
    await reload();
  } catch (e) { notify.error(e); }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Zones</h1>
        <div class="sub">Group stores by area. A store manager given a zone in Users can open every store in it, including stores you add later.</div>
      </div>
      <div class="actions">
        <Button label="New zone" icon="pi pi-plus" data-test="zone-new" @click="openZone()" />
      </div>
    </div>

    <div v-if="!zones.length && !loading" class="card empty">
      <i class="pi pi-map" />
      <div><b>No zones yet.</b> Create one (e.g. "Zone 21") with its stores, then give it to store managers in Users.</div>
    </div>

    <div class="zones">
      <div v-for="z in zones" :key="z.name" class="card zone" data-test="zone-card">
        <div class="z-head">
          <span class="z-ico" :style="{ '--c': nameColor(z.name) }"><i class="pi pi-map" /></span>
          <div class="z-title">
            <b class="z-name" data-test="zone-name">{{ z.name }}</b>
            <div class="small muted">{{ z.stores.length }} store(s)</div>
          </div>
          <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit zone" v-tooltip.top="'Name and stores'" data-test="zone-edit" @click="openZone(z)" />
          <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete zone" v-tooltip.top="'Delete zone'" data-test="zone-del" @click="removeZone(z)" />
        </div>
        <div class="chips">
          <span v-for="s in z.stores" :key="s.id" class="chip" :class="{ off: !s.isActive }" data-test="zone-store">
            <b>{{ s.code }}</b> {{ s.name }}
            <button type="button" class="x" :aria-label="`Take ${s.code} out`" @click="takeOut(z, s)"><i class="pi pi-times" /></button>
          </span>
        </div>
        <div class="managers" data-test="zone-managers">
          <span class="small muted"><i class="pi pi-user" /> Managers:</span>
          <span v-for="m in z.managers" :key="m.id" class="mtag" :class="{ off: !m.isActive }">{{ m.fullName }}</span>
          <span v-if="!z.managers.length" class="small muted">none yet: give the zone to a store manager in Users</span>
        </div>
        <Select :model-value="pick[z.name] ?? null" :options="addOptions(z)" option-label="label" option-value="id" placeholder="+ Add a store" filter
          size="small" class="add" data-test="zone-add" @update:model-value="addStore(z, $event)" />
      </div>

      <div v-if="unzoned.length" class="card zone none" data-test="unzoned">
        <div class="z-head">
          <span class="z-ico none"><i class="pi pi-inbox" /></span>
          <div class="z-title">
            <b class="z-name">No zone</b>
            <div class="small muted">Only managers given these stores one by one can open them.</div>
          </div>
        </div>
        <div class="chips">
          <span v-for="s in unzoned" :key="s.id" class="chip" :class="{ off: !s.isActive }"><b>{{ s.code }}</b> {{ s.name }}</span>
        </div>
      </div>
    </div>

    <Dialog v-model:visible="dlg" :header="form.oldName ? 'Edit zone' : 'New zone'" modal :style="{ width: '480px' }" :breakpoints="{ '540px': '95vw' }">
      <form class="form" @submit.prevent="saveZone">
        <div class="field">
          <label for="z-name">Name *</label>
          <InputText id="z-name" v-model="form.name" maxlength="80" placeholder="e.g. Zone 21" autofocus />
          <small class="muted">{{ form.oldName ? 'Renaming moves the zone\'s stores and managers to the new name.' : 'The same name in other capitals (zone 21) is the same zone.' }}</small>
        </div>
        <div class="field">
          <label>Stores *</label>
          <MultiSelect v-model="form.storeIds" :options="storeChoices" option-label="label" option-value="id" placeholder="Select stores" display="chip" filter data-test="zone-stores" />
          <small class="muted">A store is in one zone only: picking a store from another zone moves it here.</small>
        </div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="zone-save" /></div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.zones { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; margin-top: 14px; }
.zone { display: grid; gap: 12px; align-content: start; }
.zone.none { border-style: dashed; }
.z-head { display: flex; align-items: center; gap: 10px; }
.z-ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--c, var(--p-primary-color)) 16%, transparent); color: var(--c, var(--p-primary-color)); }
.z-ico.none { --c: var(--muted, #888); }
.z-title { flex: 1; min-width: 0; }
.z-name { font-size: 17px; }
.managers { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.mtag { font-size: .8rem; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.mtag.off { opacity: .55; text-decoration: line-through; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 6px 5px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); font-size: 14px; }
.chip.off { opacity: .55; }
.chip .x { border: 0; background: transparent; color: var(--muted, #888); cursor: pointer; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; }
.chip .x:hover { background: color-mix(in srgb, var(--bad, #dc2626) 14%, transparent); color: var(--bad, #dc2626); }
.add { width: 100%; }
.empty { display: flex; align-items: center; gap: 14px; margin-top: 14px; }
.empty i { font-size: 28px; color: var(--p-primary-color); }
</style>
