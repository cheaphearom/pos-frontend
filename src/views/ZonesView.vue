<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Zones: stores grouped by area (e.g. Zone 21 with 4 stores). A store manager given a zone (in Users) opens every
 * store in it, including stores added later. Each store is in at most one zone. Not the same as store groups,
 * which set prices.
 */
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';
import { nameColor } from '@/utils/colors';

type ZStore = { id: string; code: string; name: string; isActive: boolean; zoneId: string | null };
type Manager = { id: string; fullName: string; isActive: boolean };
type Zone = { id: string; code: string; name: string; note: string | null; managers: Manager[]; stores: ZStore[] };

const notify = useNotify();
const app = useApp();
const zones = ref<Zone[]>([]);
const unzoned = ref<ZStore[]>([]);
const loading = ref(false);
const allStores = computed(() => [...zones.value.flatMap((z) => z.stores), ...unzoned.value].sort((a, b) => a.code.localeCompare(b.code)));
const zoneOf = (storeId: string) => zones.value.find((z) => z.stores.some((s) => s.id === storeId));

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

// ── New / edit a zone
const dlg = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', storeIds: [] as string[] });
const saving = ref(false);
const storeChoices = computed(() => allStores.value.map((s) => {
  const z = zoneOf(s.id);
  return { id: s.id, label: `${s.code} ${s.name}${z && z.id !== form.id ? ` (now in ${z.name})` : ''}` };
}));
function openZone(z?: Zone) {
  Object.assign(form, { id: z?.id ?? '', code: z?.code ?? '', name: z?.name ?? '', note: z?.note ?? '', storeIds: z ? z.stores.map((s) => s.id) : [] });
  dlg.value = true;
}
async function save(body: { code: string; name: string; note: string | null; storeIds: string[] }, id = form.id) {
  if (id) await api.patch(`/zones/${id}`, body);
  else await api.post('/zones', body);
}
async function saveZone() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. Z21');
  if (form.name.trim().length < 2) return notify.error('Type the zone name');
  const moving = form.storeIds.map(zoneOf).filter((z): z is Zone => !!z && z.id !== form.id);
  if (moving.length && !confirm(`${moving.length} store(s) will move here from ${[...new Set(moving.map((z) => z.name))].join(', ')}.\n\nTheir managers there will no longer open them through that zone.`)) return;
  saving.value = true;
  try {
    await save({ code, name: form.name.trim(), note: form.note.trim() || null, storeIds: form.storeIds });
    notify.success(form.id ? 'Zone saved' : 'Zone created', form.name.trim());
    dlg.value = false;
    await reload();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}

async function removeZone(z: Zone) {
  const who = z.managers.length ? `\n\n${z.managers.length} manager(s) will no longer open these stores, unless they were given a store one by one.` : '';
  if (!confirm(`Delete the zone "${z.name}"?\n\nIts ${z.stores.length} store(s) stay open and will be in no zone.${who}`)) return;
  try {
    await api.del(`/zones/${z.id}`);
    notify.success('Zone deleted', z.name);
    await reload();
  } catch (e) { notify.error(e); }
}

// ── Add / take out one store straight from a card
const pick = reactive<Record<string, string | null>>({});
const addOptions = (z: Zone) => allStores.value.filter((s) => s.zoneId !== z.id).map((s) => {
  const from = zoneOf(s.id);
  return { id: s.id, label: `${s.code} ${s.name}${from ? ` (in ${from.name})` : ''}` };
});
const body = (z: Zone, storeIds: string[]) => ({ code: z.code, name: z.name, note: z.note, storeIds });
async function addStore(z: Zone, storeId: string | null) {
  if (!storeId) return;
  const s = allStores.value.find((x) => x.id === storeId)!;
  const from = zoneOf(storeId);
  if (from && !confirm(`Move ${s.code} from "${from.name}" to "${z.name}"?`)) { pick[z.id] = null; return; }
  try {
    await save(body(z, [...z.stores.map((x) => x.id), storeId]), z.id);
    notify.success(`${s.code} added`, z.name);
    await reload();
  } catch (e) { notify.error(e); } finally { pick[z.id] = null; }
}
async function takeOut(z: Zone, s: ZStore) {
  if (!confirm(`Take ${s.code} out of "${z.name}"?${z.managers.length ? `\n\nThe zone's managers will no longer open ${s.code}, unless they were given it one by one.` : ''}`)) return;
  try {
    await save(body(z, z.stores.filter((x) => x.id !== s.id).map((x) => x.id)), z.id);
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
      <div><b>No zones yet.</b> Create one (e.g. "Zone 21"), add its stores, then give it to store managers in Users.</div>
    </div>

    <div class="zones">
      <div v-for="z in zones" :key="z.id" class="card zone" data-test="zone-card">
        <div class="z-head">
          <span class="z-ico" :style="{ '--c': nameColor(z.name) }"><i class="pi pi-map" /></span>
          <div class="z-title">
            <b class="z-name">{{ z.name }}</b> <span class="z-code" data-test="zone-code">{{ z.code }}</span>
            <div class="small muted">{{ z.stores.length }} store(s)<template v-if="z.note"> · {{ z.note }}</template></div>
          </div>
          <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit zone" v-tooltip.top="'Code, name, note, stores'" data-test="zone-edit" @click="openZone(z)" />
          <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete zone" v-tooltip.top="'Delete zone'" data-test="zone-del" @click="removeZone(z)" />
        </div>
        <div class="chips">
          <span v-for="s in z.stores" :key="s.id" class="chip" :class="{ off: !s.isActive }" data-test="zone-store">
            <b>{{ s.code }}</b> {{ s.name }}
            <button type="button" class="x" :aria-label="`Take ${s.code} out`" @click="takeOut(z, s)"><i class="pi pi-times" /></button>
          </span>
          <span v-if="!z.stores.length" class="muted small">No stores yet</span>
        </div>
        <div class="managers" data-test="zone-managers">
          <span class="small muted"><i class="pi pi-user" /> Managers:</span>
          <span v-for="m in z.managers" :key="m.id" class="mtag" :class="{ off: !m.isActive }">{{ m.fullName }}</span>
          <span v-if="!z.managers.length" class="small muted">none yet: give the zone to a store manager in Users</span>
        </div>
        <Select :model-value="pick[z.id] ?? null" :options="addOptions(z)" option-label="label" option-value="id" placeholder="+ Add a store" filter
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

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit zone' : 'New zone'" modal :style="{ width: '480px' }" :breakpoints="{ '540px': '95vw' }">
      <form class="form" @submit.prevent="saveZone">
        <div class="field"><label for="z-code">Code *</label><InputText id="z-code" v-model="form.code" maxlength="20" placeholder="e.g. Z21" class="code-in" autofocus @input="form.code = form.code.toUpperCase()" /></div>
        <div class="field"><label for="z-name">Name *</label><InputText id="z-name" v-model="form.name" maxlength="80" placeholder="e.g. Zone 21" /></div>
        <div class="field"><label for="z-note">Note</label><InputText id="z-note" v-model="form.note" maxlength="200" placeholder="e.g. Toul Kork and Sen Sok" /></div>
        <div class="field">
          <label>Stores</label>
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
.z-code { font: 600 12px/1 ui-monospace, monospace; padding: 3px 6px; border-radius: 6px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); vertical-align: 2px; }
.managers { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.mtag { font-size: .8rem; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.mtag.off { opacity: .55; text-decoration: line-through; }
.code-in { text-transform: uppercase; font-family: ui-monospace, monospace; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 6px 5px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); font-size: 14px; }
.chip.off { opacity: .55; }
.chip .x { border: 0; background: transparent; color: var(--muted, #888); cursor: pointer; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; }
.chip .x:hover { background: color-mix(in srgb, var(--bad, #dc2626) 14%, transparent); color: var(--bad, #dc2626); }
.add { width: 100%; }
.empty { display: flex; align-items: center; gap: 14px; margin-top: 14px; }
.empty i { font-size: 28px; color: var(--p-primary-color); }
</style>
