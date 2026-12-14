<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Printers: the network receipt and kitchen printers of each store, by IP address (raw printing, port 9100).
 * The browser cannot reach a printer's IP by itself: the store's print app sends the slips to these printers.
 * Store managers manage their stores' printers; admins see every store.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { Store } from '@/api/types';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';

type Station = { id: string; name: string };
type Printer = {
  id: string; storeId: string; name: string; host: string; port: number; paperWidth: number;
  receipts: boolean; kitchen: boolean; stationIds: string[]; openDrawer: boolean; copies: number;
  isActive: boolean; note: string | null; store: { code: string; name: string };
};
type StoreFull = Store & { kitchenStations?: Station[] };

const notify = useNotify();
const app = useApp();
const printers = ref<Printer[]>([]);
const stores = ref<StoreFull[]>([]);
const loading = ref(false);
const ALL = '';
const storeFilter = ref<string>(app.currentStoreId ?? ALL);

const storeOptions = computed(() => [
  ...(stores.value.length > 1 ? [{ id: ALL, label: 'All my stores' }] : []),
  ...stores.value.map((s) => ({ id: s.id, label: `${s.code} ${s.name}` })),
]);
const stationsOf = (storeId: string) => stores.value.find((s) => s.id === storeId)?.kitchenStations ?? [];
const stationName = (storeId: string, id: string) => stationsOf(storeId).find((s) => s.id === id)?.name ?? id;

/** Printers grouped by store, with stores that have none shown too (so you can add one) */
const groups = computed(() => {
  const list = storeFilter.value ? stores.value.filter((s) => s.id === storeFilter.value) : stores.value;
  return list.map((s) => ({ store: s, printers: printers.value.filter((p) => p.storeId === s.id) }));
});
const receiptCount = (g: { printers: Printer[] }) => g.printers.filter((p) => p.isActive && p.receipts).length;

async function load() {
  loading.value = true;
  try {
    const [p, s] = await Promise.all([
      api.get<Printer[]>(storeFilter.value ? `/printers?storeId=${storeFilter.value}` : '/printers'),
      api.get<StoreFull[]>('/stores'),
    ]);
    printers.value = p;
    stores.value = s.filter((x) => x.isActive || p.some((pr) => pr.storeId === x.id)).sort((a, b) => a.code.localeCompare(b.code));
    if (storeFilter.value && !stores.value.some((x) => x.id === storeFilter.value)) storeFilter.value = ALL;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}
watch(storeFilter, load);

// ── New / edit a printer
const blank = () => ({
  id: '', storeId: '', name: '', host: '', port: 9100, paperWidth: 80, receipts: true, kitchen: false,
  stationIds: [] as string[], openDrawer: false, copies: 1, isActive: true, note: '',
});
const dlg = ref(false);
const form = reactive(blank());
const saving = ref(false);
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOST = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const hostError = computed(() => {
  const h = form.host.trim();
  if (!h) return '';
  const ok = /^[\d.]+$/.test(h) ? IPV4.test(h) : HOST.test(h);
  return ok ? '' : 'Four numbers from 0 to 255, like 192.168.1.50 (or a host name such as printer-1.local)';
});
const formStations = computed(() => stationsOf(form.storeId));
const papers = [{ v: 58, l: '58 mm' }, { v: 80, l: '80 mm' }];

function openPrinter(p?: Printer, storeId?: string) {
  Object.assign(form, blank(), p ? { ...p, note: p.note ?? '' } : { storeId: storeId ?? storeFilter.value ?? '' });
  if (!form.storeId && stores.value.length === 1) form.storeId = stores.value[0].id;
  dlg.value = true;
}
watch(() => form.receipts, (r) => { if (!r) form.openDrawer = false; });
watch(() => form.kitchen, (k) => { if (!k) form.stationIds = []; });

async function savePrinter() {
  if (!form.storeId) return notify.error('Choose the store');
  if (!form.name.trim()) return notify.error('Give the printer a name, e.g. Front receipt');
  if (!form.host.trim() || hostError.value) return notify.error(hostError.value || 'Type the printer\'s IP address');
  if (!form.receipts && !form.kitchen) return notify.error('Choose what it prints: receipts, kitchen tickets or both');
  const body = {
    name: form.name.trim(), host: form.host.trim(), port: form.port, paperWidth: form.paperWidth, receipts: form.receipts,
    kitchen: form.kitchen, stationIds: form.kitchen ? form.stationIds : [], openDrawer: form.receipts && form.openDrawer,
    copies: form.copies, isActive: form.isActive, note: form.note.trim(),
  };
  saving.value = true;
  try {
    if (form.id) await api.patch(`/printers/${form.id}`, body);
    else await api.post('/printers', { ...body, storeId: form.storeId });
    notify.success(form.id ? 'Printer saved' : 'Printer added', `${body.name} · ${body.host}:${body.port}`);
    dlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}

async function toggleActive(p: Printer) {
  try {
    await api.patch(`/printers/${p.id}`, { isActive: !p.isActive });
    notify.success(p.isActive ? 'Printer switched off' : 'Printer switched on', p.name);
    await load();
  } catch (e) { notify.error(e); }
}

async function removePrinter(p: Printer) {
  if (!confirm(`Remove the printer "${p.name}" (${p.host}:${p.port}) from ${p.store.code}?`)) return;
  try {
    await api.del(`/printers/${p.id}`);
    notify.success('Printer removed', p.name);
    await load();
  } catch (e) { notify.error(e); }
}

const usedFor = (p: Printer) => [
  ...(p.receipts ? ['Receipts'] : []),
  ...(p.kitchen ? (p.stationIds.length ? p.stationIds.map((s) => `Kitchen: ${stationName(p.storeId, s)}`) : ['Kitchen: all tickets']) : []),
];

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Printers</h1>
        <div class="sub">Network receipt and kitchen printers of each store, by IP address. Give each printer a fixed IP on the store's router.</div>
      </div>
      <div class="actions">
        <Select v-model="storeFilter" :options="storeOptions" option-label="label" option-value="id" filter class="store-filter" data-test="printer-store-filter" />
        <Button label="New printer" icon="pi pi-plus" data-test="printer-new" @click="openPrinter()" />
      </div>
    </div>

    <Message severity="info" class="note" :closable="false">
      <b>How these printers are used:</b> the browser cannot reach a printer's IP by itself, so the store's
      <b>LOK Print</b> app sends receipts and kitchen tickets to them. Until it is installed, the POS keeps printing
      through the browser on the till's own printer.
    </Message>

    <div class="groups">
      <section v-for="g in groups" :key="g.store.id" class="card group" data-test="printer-group">
        <div class="g-head">
          <span class="g-ico"><i class="pi pi-building" /></span>
          <div class="g-title">
            <b>{{ g.store.code }}</b> {{ g.store.name }}
            <div class="small muted">{{ g.printers.length }} printer(s)</div>
          </div>
          <Tag v-if="g.printers.length && !receiptCount(g)" severity="warn" value="No receipt printer" />
          <Button icon="pi pi-plus" text rounded :aria-label="`Add a printer to ${g.store.code}`" v-tooltip.top="'Add a printer'" data-test="printer-add-here" @click="openPrinter(undefined, g.store.id)" />
        </div>

        <div v-if="!g.printers.length" class="empty small muted">No printers yet. The till prints through the browser.</div>
        <div v-for="p in g.printers" :key="p.id" class="printer" :class="{ off: !p.isActive }" data-test="printer-row">
          <span class="p-ico" :class="{ kitchen: p.kitchen && !p.receipts }"><i :class="p.receipts ? 'pi pi-print' : 'pi pi-shop'" /></span>
          <div class="p-main">
            <div class="p-name"><b data-test="printer-name">{{ p.name }}</b> <span v-if="!p.isActive" class="off-tag">off</span></div>
            <div class="p-addr mono" data-test="printer-addr">{{ p.host }}:{{ p.port }}</div>
            <div class="tags">
              <span v-for="u in usedFor(p)" :key="u" class="tag">{{ u }}</span>
              <span class="tag soft">{{ p.paperWidth }} mm</span>
              <span v-if="p.copies > 1" class="tag soft">{{ p.copies }} copies</span>
              <span v-if="p.openDrawer" class="tag soft"><i class="pi pi-inbox" /> Cash drawer</span>
            </div>
            <div v-if="p.note" class="small muted">{{ p.note }}</div>
          </div>
          <div class="p-actions">
            <ToggleSwitch :model-value="p.isActive" :aria-label="p.isActive ? 'Switch off' : 'Switch on'" v-tooltip.top="p.isActive ? 'On' : 'Off'" data-test="printer-active" @update:model-value="toggleActive(p)" />
            <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit printer" data-test="printer-edit" @click="openPrinter(p)" />
            <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Remove printer" data-test="printer-del" @click="removePrinter(p)" />
          </div>
        </div>
      </section>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit printer' : 'New printer'" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '95vw' }">
      <form class="form" @submit.prevent="savePrinter">
        <div class="field">
          <label>Store *</label>
          <Select v-model="form.storeId" :options="stores.map((s) => ({ id: s.id, label: `${s.code} ${s.name}` }))" option-label="label" option-value="id"
            placeholder="Choose the store" filter :disabled="!!form.id" data-test="printer-store" />
        </div>
        <div class="field">
          <label for="pr-name">Name *</label>
          <InputText id="pr-name" v-model="form.name" maxlength="60" placeholder="e.g. Front receipt, Kitchen, Bar" data-test="printer-name-input" />
        </div>
        <div class="grid2">
          <div class="field">
            <label for="pr-host">IP address *</label>
            <InputText id="pr-host" v-model="form.host" maxlength="253" placeholder="192.168.1.50" class="mono" :invalid="!!hostError" data-test="printer-host" />
            <small v-if="hostError" class="err">{{ hostError }}</small>
            <small v-else class="muted">Print the printer's self-test page to see it.</small>
          </div>
          <div class="field">
            <label for="pr-port">Port</label>
            <InputNumber v-model="form.port" input-id="pr-port" :min="1" :max="65535" :use-grouping="false" data-test="printer-port" />
            <small class="muted">Almost always 9100.</small>
          </div>
        </div>
        <div class="grid2">
          <div class="field">
            <label>Paper</label>
            <SelectButton v-model="form.paperWidth" :options="papers" option-label="l" option-value="v" :allow-empty="false" data-test="printer-paper" />
          </div>
          <div class="field">
            <label for="pr-copies">Copies of each slip</label>
            <InputNumber v-model="form.copies" input-id="pr-copies" :min="1" :max="3" show-buttons button-layout="horizontal" :step="1" class="copies" />
          </div>
        </div>

        <div class="field">
          <label>Prints</label>
          <label class="check"><Checkbox v-model="form.receipts" binary data-test="printer-receipts" /> Customer receipts and cashier copies</label>
          <label class="check"><Checkbox v-model="form.kitchen" binary data-test="printer-kitchen" /> Kitchen tickets</label>
          <div v-if="form.kitchen" class="sub-field">
            <MultiSelect v-if="formStations.length" v-model="form.stationIds" :options="formStations" option-label="name" option-value="id"
              placeholder="Every kitchen ticket" display="chip" data-test="printer-stations" />
            <small class="muted">{{ formStations.length ? 'Leave empty to print every kitchen ticket.' : 'This store has one kitchen ticket (no stations set in Stores).' }}</small>
          </div>
          <label class="check" :class="{ dim: !form.receipts }"><Checkbox v-model="form.openDrawer" binary :disabled="!form.receipts" data-test="printer-drawer" /> Open the cash drawer plugged into it after a cash sale</label>
        </div>

        <div class="field">
          <label for="pr-note">Note</label>
          <InputText id="pr-note" v-model="form.note" maxlength="200" placeholder="e.g. Epson TM-T82III by the counter" />
        </div>
        <label class="check"><ToggleSwitch v-model="form.isActive" /> On (an off printer gets no slips)</label>

        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="printer-save" /></div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.store-filter { min-width: 220px; }
.note { margin-top: 14px; }
.groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 14px; margin-top: 14px; align-items: start; }
@media (max-width: 480px) { .groups { grid-template-columns: 1fr; } }
.group { display: grid; gap: 10px; }
.g-head { display: flex; align-items: center; gap: 10px; }
.g-ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.g-title { flex: 1; min-width: 0; }
.empty { padding: 10px 2px; }
.printer { display: flex; align-items: flex-start; gap: 12px; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); transition: opacity .2s, border-color .2s; }
.printer:hover { border-color: color-mix(in srgb, var(--p-primary-color) 40%, var(--border)); }
.printer.off { opacity: .55; }
.p-ico { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, #16a34a 14%, transparent); color: #16a34a; }
.p-ico.kitchen { background: color-mix(in srgb, #ea580c 14%, transparent); color: #ea580c; }
.p-main { flex: 1; min-width: 0; display: grid; gap: 4px; }
.p-name { display: flex; align-items: center; gap: 6px; }
.p-addr { font-size: 13px; color: var(--text-2); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.off-tag { font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 1px 7px; border-radius: 999px; background: var(--border); color: var(--text-2); }
.tags { display: flex; flex-wrap: wrap; gap: 5px; }
.tag { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.tag.soft { background: var(--bg); color: var(--text-2); }
.p-actions { display: flex; align-items: center; gap: 2px; flex: none; }
.grid2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.grid2 .field { min-width: 0; }
.grid2 :deep(.p-inputnumber), .grid2 :deep(.p-inputnumber-input), .grid2 :deep(.p-inputtext) { width: 100%; min-width: 0; }
.grid2 :deep(.p-selectbutton .p-togglebutton) { white-space: nowrap; }
@media (max-width: 480px) { .grid2 { grid-template-columns: 1fr; } }
.check { display: flex; align-items: center; gap: 8px; font-weight: 500; cursor: pointer; }
.check.dim { opacity: .55; }
.sub-field { display: grid; gap: 4px; margin: 0 0 4px 28px; }
.err { color: var(--bad, #dc2626); }
.copies { width: 100%; }
</style>
