<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Printers: the network receipt and kitchen printers of each store, by IP address (raw printing, port 9100).
 * The browser cannot reach a printer's IP by itself: the store's print app sends the slips to these printers.
 * Store managers manage their stores' printers; admins see every store.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import type { Store } from '@/api/types';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';

type Station = { id: string; name: string };
type Printer = {
  id: string; storeId: string; name: string; host: string; port: number; paperWidth: number;
  receipts: boolean; kitchen: boolean; stationIds: string[]; openDrawer: boolean; copies: number;
  isActive: boolean; note: string | null; store: { code: string; name: string };
  reachable: boolean | null; lastCheckAt: string | null; lastError: string | null; lastPrintAt: string | null;
};
type Agent = { id: string; storeId: string; name: string; version: string | null; os: string | null; lastSeenAt: string | null; lastIp: string | null; online: boolean; receiptPrinterId: string | null };
type Job = {
  id: string; storeId: string; printerId: string; kind: string; status: 'QUEUED' | 'SENT' | 'PRINTED' | 'FAILED'; title: string | null;
  copies: number; attempts: number; error: string | null; createdAt: string; doneAt: string | null; printer: { name: string; host: string; port: number };
};
type StoreFull = Store & { kitchenStations?: Station[] };

const notify = useNotify();
const app = useApp();
const printers = ref<Printer[]>([]);
const agents = ref<Agent[]>([]);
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

async function load(quiet = false) {
  if (!quiet) loading.value = true;
  try {
    const q = storeFilter.value ? `?storeId=${storeFilter.value}` : '';
    const [p, s, a] = await Promise.all([
      api.get<Printer[]>(`/printers${q}`),
      api.get<StoreFull[]>('/stores'),
      api.get<Agent[]>(`/printers/agents${q}`).catch(() => [] as Agent[]),
    ]);
    printers.value = p;
    agents.value = a;
    stores.value = s.filter((x) => x.isActive || p.some((pr) => pr.storeId === x.id)).sort((a, b) => a.code.localeCompare(b.code));
    if (storeFilter.value && !stores.value.some((x) => x.id === storeFilter.value)) storeFilter.value = ALL;
  } catch (e) { notify.error(e); } finally { loading.value = false; }
}
watch(storeFilter, () => load());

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

// ── Print app (LOK Print): status, connect code, unlink
const agentsOf = (storeId: string) => agents.value.filter((a) => a.storeId === storeId);
/** The same PC name linked twice in a store, one of them offline (install run again): suggest unlinking the old one */
const dupNames = (storeId: string) => {
  const list = agentsOf(storeId);
  return list.some((a) => !a.online && list.some((b) => b !== a && b.name === a.name));
};
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString();
};
const pair = reactive({ open: false, storeId: '', storeCode: '', code: '', expiresAt: 0, left: 0, linked: '', known: [] as string[] });
let pairTimer: ReturnType<typeof setInterval> | undefined;
let pairPoll = 0;
async function connectApp(store: StoreFull) {
  try {
    const r = await api.post<{ code: string; expiresAt: string; storeCode: string }>('/printers/pair-code', { storeId: store.id });
    Object.assign(pair, { open: true, storeId: store.id, storeCode: r.storeCode, code: r.code, expiresAt: new Date(r.expiresAt).getTime(), linked: '', known: agentsOf(store.id).map((a) => a.id) });
    tickPair();
    clearInterval(pairTimer);
    pairPoll = 0;
    pairTimer = setInterval(tickPair, 1000);
  } catch (e) { notify.error(e); }
}
async function tickPair() {
  pair.left = Math.max(0, Math.round((pair.expiresAt - Date.now()) / 1000));
  if (!pair.open || pair.linked) return stopPair();
  if (++pairPoll % 3 !== 0) return;
  try {
    const a = await api.get<Agent[]>(`/printers/agents?storeId=${pair.storeId}`);
    const fresh = a.find((x) => !pair.known.includes(x.id));
    if (fresh) {
      pair.linked = fresh.name;
      notify.success('Print app connected', `${fresh.name} · ${pair.storeCode}`);
      stopPair();
      load(true);
    }
  } catch { /* keep trying */ }
}
function stopPair() { clearInterval(pairTimer); pairTimer = undefined; }
watch(() => pair.open, (o) => { if (!o) stopPair(); });
const mmss = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

// ── Which cashier printer each POS (print app PC) uses: the till on that PC finds it by itself
const savingApp = ref<Record<string, boolean>>({});
const cashierOptions = (g: { printers: Printer[] }) => {
  const rec = g.printers.filter((p) => p.receipts && p.isActive);
  return [{ id: null as string | null, name: `Not set (store's first: ${rec[0]?.name ?? '-'})` }, ...rec.map((p) => ({ id: p.id as string | null, name: p.name }))];
};
const stationNames = (g: { printers: Printer[] }) => g.printers.filter((p) => p.kitchen && p.isActive).map((p) => p.name).join(', ');
async function setCashier(a: Agent, printerId: string | null) {
  savingApp.value[a.id] = true;
  try {
    await api.patch(`/printers/agents/${a.id}`, { receiptPrinterId: printerId });
    a.receiptPrinterId = printerId;
    const name = cashierOptions({ printers: printers.value.filter((p) => p.storeId === a.storeId) }).find((o) => o.id === printerId)?.name;
    notify.success(`${a.name} prints receipts on ${printerId ? name : "the store's first receipt printer"}`, 'The till on that PC picks this up within a minute');
  } catch (e) { notify.error(e); } finally { savingApp.value[a.id] = false; }
}

async function unlinkApp(a: Agent) {
  if (!confirm(`Unlink the print app "${a.name}"? It stops printing for this store until it is connected again.`)) return;
  try {
    await api.del(`/printers/agents/${a.id}`);
    notify.success('Print app unlinked', a.name);
    await load(true);
  } catch (e) { notify.error(e); }
}

// ── Test print: queues a test page, then watches it for about 20 seconds
const testing = ref<Record<string, boolean>>({});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function testPrint(p: Printer) {
  testing.value[p.id] = true;
  try {
    const j = await api.post<Job & { agentOnline: boolean }>(`/printers/${p.id}/test`, {});
    if (!j.agentOnline) {
      notify.warn('Test print queued', `The print app of ${p.store.code} is offline. It prints when the app is back online.`);
      return;
    }
    notify.info('Test print sent', p.name);
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const s = await api.get<Job>(`/printers/jobs/${j.id}`);
      if (s.status === 'PRINTED') { notify.success('Test page printed', p.name); break; }
      if (s.status === 'FAILED') { notify.error(`Test print failed: ${s.error ?? 'printer not reachable'}`); break; }
    }
    await load(true);
  } catch (e) { notify.error(e); } finally { testing.value[p.id] = false; }
}
/** Short reason from the print app's error, e.g. "cannot reach 1.2.3.4:9100: i/o timeout" -> "timed out" */
function shortReason(err: string | null): string {
  if (!err) return '';
  const e = err.toLowerCase();
  if (e.includes('timeout') || e.includes('timed out')) return 'timed out';
  if (e.includes('refused')) return 'connection refused';
  if (e.includes('no route') || e.includes('unreachable')) return 'no route to printer';
  return err.replace(/^cannot reach\s+\S+:\s*/i, '');
}
const statusOf = (p: Printer) =>
  p.reachable === true ? { cls: 'ok', text: 'Reachable', full: '' }
  : p.reachable === false ? { cls: 'bad', text: shortReason(p.lastError) ? `Cannot reach (${shortReason(p.lastError)})` : 'Cannot reach', full: p.lastError ?? '' }
  : { cls: 'idle', text: 'Not checked yet', full: '' };

// ── Print jobs of a store, with reprint
const jobs = reactive({ open: false, storeId: '', title: '', rows: [] as Job[], loading: false });
async function openJobs(store: StoreFull) {
  Object.assign(jobs, { open: true, storeId: store.id, title: `${store.code} ${store.name}`, rows: [] });
  await loadJobs();
}
async function loadJobs() {
  jobs.loading = true;
  try { jobs.rows = await api.get<Job[]>(`/printers/jobs?storeId=${jobs.storeId}&limit=100`); }
  catch (e) { notify.error(e); } finally { jobs.loading = false; }
}
async function reprint(j: Job) {
  try {
    await api.post(`/printers/jobs/${j.id}/reprint`, {});
    notify.success('Sent to print again', j.printer.name);
    await loadJobs();
  } catch (e) { notify.error(e); }
}
const KIND: Record<string, string> = { RECEIPT: 'Receipt', CASHIER_COPY: 'Cashier copy', KITCHEN: 'Kitchen', REPORT: 'Report', TEST: 'Test page' };
const STATUS: Record<string, string> = { QUEUED: 'info', SENT: 'warn', PRINTED: 'success', FAILED: 'danger' };

// Refresh status every 15 s while the page is open
let refresh: ReturnType<typeof setInterval> | undefined;
onMounted(() => { load(); refresh = setInterval(() => { if (!document.hidden && !dlg.value) load(true); }, 15000); });
onBeforeUnmount(() => { clearInterval(refresh); stopPair(); });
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
      <b>LOK Print</b> app sends receipts and kitchen tickets to them. Install it on one Windows PC in the store
      (run <span class="mono">install.bat</span> as administrator), then click <b>Connect print app</b> on the store and type the code.
      Until it is connected, the POS keeps printing through the browser on the till's own printer.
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
          <Button icon="pi pi-list" text rounded severity="secondary" :aria-label="`Print jobs of ${g.store.code}`" v-tooltip.top="'Print jobs'" data-test="printer-jobs" @click="openJobs(g.store)" />
          <Button icon="pi pi-plus" text rounded :aria-label="`Add a printer to ${g.store.code}`" v-tooltip.top="'Add a printer'" data-test="printer-add-here" @click="openPrinter(undefined, g.store.id)" />
        </div>

        <div class="app-line" data-test="print-app">
          <div class="app-head">
            <i class="pi pi-desktop" />
            <b class="small">Print apps<template v-if="agentsOf(g.store.id).length"> ({{ agentsOf(g.store.id).filter((a) => a.online).length }}/{{ agentsOf(g.store.id).length }} online)</template></b>
            <Button :label="agentsOf(g.store.id).length ? 'Connect another' : 'Connect print app'" icon="pi pi-link" size="small" outlined class="app-connect" data-test="print-app-connect" @click="connectApp(g.store)" />
          </div>
          <span v-if="!agentsOf(g.store.id).length" class="muted small" data-test="print-app-none">Print app not connected</span>
          <div v-if="agentsOf(g.store.id).length" class="apps">
            <div v-for="(a, i) in agentsOf(g.store.id)" :key="a.id" class="app" :class="{ off: !a.online }" data-test="print-app-agent">
              <div class="app-top">
                <span class="pos-no">POS {{ i + 1 }}</span>
                <span class="small app-state" :class="a.online ? 'ok' : 'idle'" data-test="print-app-state"><span class="dot" :class="a.online ? 'ok' : 'idle'" /> {{ a.online ? 'online' : `offline, last seen ${ago(a.lastSeenAt)}` }}<template v-if="a.version"> · v{{ a.version }}</template></span>
                <Button icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="`Unlink ${a.name}`" v-tooltip.top="'Unlink'" data-test="print-app-unlink" @click="unlinkApp(a)" />
              </div>
              <b class="app-name" data-test="print-app-name">{{ a.name }}</b>
              <label class="small app-label" :for="`cash-${a.id}`">Cashier printer (receipts, cash drawer)</label>
              <Select :input-id="`cash-${a.id}`" :model-value="a.receiptPrinterId" :options="cashierOptions(g)" option-label="name" option-value="id" size="small" class="w-full"
                :disabled="savingApp[a.id]" :loading="savingApp[a.id]" data-test="print-app-cashier" @update:model-value="(v) => setCashier(a, v)" />
              <span v-if="!a.receiptPrinterId && cashierOptions(g).length > 2" class="small warn-text" data-test="print-app-cashier-warn">Not set: prints on {{ cashierOptions(g)[1]?.name }}</span>
              <span class="small muted app-kitchen">Kitchen and drink tickets: {{ stationNames(g) || 'none' }}</span>
            </div>
          </div>
          <span v-if="dupNames(g.store.id)" class="small warn-text" data-test="print-app-dup">The same PC is linked twice: unlink the offline one.</span>
        </div>

        <div v-if="!g.printers.length" class="empty small muted">No printers yet. The till prints through the browser.</div>
        <div v-for="p in g.printers" :key="p.id" class="printer" :class="{ off: !p.isActive }" data-test="printer-row">
          <div class="p-top">
          <span class="p-ico" :class="{ kitchen: p.kitchen && !p.receipts }"><i :class="p.receipts ? 'pi pi-print' : 'pi pi-shop'" /></span>
          <div class="p-head">
            <div class="p-name"><b data-test="printer-name">{{ p.name }}</b> <span v-if="!p.isActive" class="off-tag">off</span></div>
            <div class="p-addr mono" data-test="printer-addr">{{ p.host }}:{{ p.port }}</div>
          </div>
          <div class="p-actions">
            <Button icon="pi pi-print" text rounded severity="secondary" aria-label="Test print" v-tooltip.top="'Test print'" :loading="testing[p.id]" :disabled="!p.isActive" data-test="printer-test" @click="testPrint(p)" />
            <ToggleSwitch :model-value="p.isActive" :aria-label="p.isActive ? 'Switch off' : 'Switch on'" v-tooltip.top="p.isActive ? 'On' : 'Off'" data-test="printer-active" @update:model-value="toggleActive(p)" />
            <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit printer" data-test="printer-edit" @click="openPrinter(p)" />
            <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Remove printer" data-test="printer-del" @click="removePrinter(p)" />
          </div>
          </div>
          <div class="p-main">
            <div class="p-status small" :class="statusOf(p).cls" :title="statusOf(p).full || undefined" data-test="printer-status">
              <span class="dot" :class="statusOf(p).cls" />
              <span>{{ statusOf(p).text }}<span v-if="p.lastPrintAt" class="muted"> · last print {{ ago(p.lastPrintAt) }}</span></span>
            </div>
            <div class="tags">
              <span v-for="u in usedFor(p)" :key="u" class="tag">{{ u }}</span>
              <span class="tag soft">{{ p.paperWidth }} mm</span>
              <span v-if="p.copies > 1" class="tag soft">{{ p.copies }} copies</span>
              <span v-if="p.openDrawer" class="tag soft"><i class="pi pi-inbox" /> Cash drawer</span>
            </div>
            <div v-if="p.note" class="small muted">{{ p.note }}</div>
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
    <Dialog v-model:visible="pair.open" header="Connect the print app" modal :style="{ width: '460px' }" :breakpoints="{ '500px': '95vw' }">
      <div class="pair" data-test="pair-dialog">
        <template v-if="!pair.linked">
          <p>On a Windows PC in <b>{{ pair.storeCode }}</b>, on the same network as the printers:</p>
          <ol>
            <li>Unzip <b>LOK Print</b> and right-click <span class="mono">install.bat</span> → <b>Run as administrator</b>.</li>
            <li>When it asks for the code, type:</li>
          </ol>
          <div class="code mono" :class="{ gone: !pair.left }" data-test="pair-code">{{ pair.code }}</div>
          <div class="small muted center" data-test="pair-left">{{ pair.left ? `Expires in ${mmss(pair.left)} · waiting for the app…` : 'This code has expired.' }}</div>
          <div class="row" style="justify-content: center"><Button v-if="!pair.left" label="New code" icon="pi pi-refresh" text @click="connectApp(stores.find((s) => s.id === pair.storeId)!)" /></div>
        </template>
        <div v-else class="linked" data-test="pair-linked">
          <i class="pi pi-check-circle" />
          <div><b>{{ pair.linked }}</b> is connected to {{ pair.storeCode }}.</div>
          <div class="small muted">Use <b>Test print</b> on a printer to check it.</div>
          <Button label="Done" @click="pair.open = false" />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:visible="jobs.open" :header="`Print jobs · ${jobs.title}`" modal :style="{ width: '820px' }" :breakpoints="{ '860px': '96vw' }">
      <div class="row" style="justify-content: space-between; margin-bottom: 8px">
        <span class="small muted">Slips of the last 7 days, newest first.</span>
        <Button icon="pi pi-refresh" text rounded aria-label="Refresh" :loading="jobs.loading" @click="loadJobs" />
      </div>
      <DataTable :value="jobs.rows" :loading="jobs.loading" size="small" scrollable scroll-height="60vh" data-test="jobs-table">
        <template #empty><span class="muted">No print jobs yet.</span></template>
        <Column header="Time"><template #body="{ data }"><span class="nowrap">{{ new Date(data.createdAt).toLocaleString() }}</span></template></Column>
        <Column header="Printer"><template #body="{ data }">{{ data.printer.name }}</template></Column>
        <Column header="Slip"><template #body="{ data }">{{ KIND[data.kind] ?? data.kind }}<div v-if="data.title" class="small muted">{{ data.title }}</div></template></Column>
        <Column header="Status"><template #body="{ data }">
          <Tag :severity="STATUS[data.status]" :value="data.status.toLowerCase()" data-test="job-status" />
          <div v-if="data.error" class="small err">{{ data.error }}</div>
        </template></Column>
        <Column style="width: 60px"><template #body="{ data }">
          <Button v-if="data.status === 'PRINTED' || data.status === 'FAILED'" icon="pi pi-replay" text rounded size="small" aria-label="Print again" v-tooltip.top="'Print again'" data-test="job-reprint" @click="reprint(data)" />
        </template></Column>
      </DataTable>
    </Dialog>
  </div>
</template>

<style scoped>
.store-filter { min-width: 220px; }
.note { margin-top: 14px; }
.groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 14px; margin-top: 14px; align-items: start; }
@media (max-width: 480px) { .groups { grid-template-columns: 1fr; } }
.group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; }
.g-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.g-ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.g-title { flex: 1; min-width: 0; }
.empty { padding: 10px 2px; }
.printer { display: grid; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); transition: opacity .2s, border-color .2s; }
.printer:hover { border-color: color-mix(in srgb, var(--p-primary-color) 40%, var(--border)); }
.printer.off { opacity: .55; }
.p-ico { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, #16a34a 14%, transparent); color: #16a34a; }
.p-ico.kitchen { background: color-mix(in srgb, #ea580c 14%, transparent); color: #ea580c; }
.p-top { display: flex; align-items: center; gap: 10px; min-width: 0; }
.p-head { flex: 1; min-width: 0; }
.p-head .p-addr { white-space: nowrap; font-size: 12px; }
.p-main { min-width: 0; display: grid; gap: 6px; padding-left: 46px; }
.p-status { display: flex; align-items: flex-start; gap: 6px; overflow-wrap: anywhere; }
.p-status .dot { flex: none; margin-top: 4px; }
.p-name { display: flex; align-items: center; gap: 6px; }
.p-addr { font-size: 13px; color: var(--text-2); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.off-tag { font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 1px 7px; border-radius: 999px; background: var(--border); color: var(--text-2); }
.tags { display: flex; flex-wrap: wrap; gap: 5px; }
.tag { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); }
.tag.soft { background: var(--bg); color: var(--text-2); }
.p-actions { display: flex; align-items: center; gap: 0; flex: none; }
.p-actions :deep(.p-button) { width: 2rem; height: 2rem; }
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
.app-line { display: grid; gap: 6px; padding: 8px 10px; border-radius: 10px; background: var(--bg); min-width: 0; }
.app-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.app-head > .pi { color: var(--text-2); }
.app-connect { margin-left: auto; }
.apps { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; min-width: 0; }
.app { display: grid; gap: 6px; padding: 10px; border-radius: 10px; background: var(--surface, #fff); border: 1px solid var(--border, #e5e7eb); min-width: 0; align-content: start; }
.app.off { opacity: .8; }
.app-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pos-no { flex: none; font-weight: 700; font-size: 12px; padding: 4px 8px; border-radius: 8px; background: var(--p-primary-50, #eef2ff); color: var(--p-primary-700, #1e3a8a); }
.app-name { overflow-wrap: anywhere; }
.app-state { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; color: var(--text-2); }
.app-state.ok { color: #16a34a; }
.app-label { color: var(--text-2); margin-top: 2px; }
.app-kitchen { line-height: 1.35; }
.warn-text { color: #b45309; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; display: inline-block; background: #9ca3af; }
.dot.ok { background: #16a34a; box-shadow: 0 0 0 3px color-mix(in srgb, #16a34a 22%, transparent); }
.dot.bad { background: #dc2626; }
.p-status.ok { color: #16a34a; }
.p-status.bad { color: var(--bad, #dc2626); }
.p-status.idle { color: var(--text-2); }
.pair { display: grid; gap: 10px; }
.pair ol { margin: 0; padding-left: 20px; display: grid; gap: 4px; }
.code { font-size: 42px; font-weight: 800; letter-spacing: .3em; text-align: center; padding: 14px 0 14px .3em; border-radius: 14px; background: color-mix(in srgb, var(--p-primary-color) 10%, transparent); color: var(--p-primary-color); }
.code.gone { opacity: .35; text-decoration: line-through; }
.center { text-align: center; }
.linked { display: grid; justify-items: center; gap: 8px; text-align: center; padding: 10px 0; }
.linked .pi { font-size: 40px; color: #16a34a; }
.nowrap { white-space: nowrap; }
</style>
