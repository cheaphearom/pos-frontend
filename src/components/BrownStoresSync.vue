<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
// Stores page > Sync stores: reads the BROWN store list (brownpos_stores_sync), shows what would change,
// and creates / updates the ticked outlets. idoutlet = the store's BROWN id, bc_outlet_no = the store code.
import { computed, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { parseCsv } from '@/utils/csv';

type State = 'new' | 'changed' | 'same' | 'conflict';
interface Row {
  id: string; code: string; name: string; phone: string | null; address: string | null; zone: string | null;
  active: boolean; status: string; state: State;
  store: { id: string; code: string; name: string } | null;
  changes: Record<string, [unknown, unknown]>;
  problem: string | null;
}
interface Result { created: string[]; updated: string[]; skipped: { id: string; code: string; reason: string }[] }

const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ synced: [] }>();
const notify = useNotify();

const f = reactive({ mode: 'api' as 'api' | 'paste' | 'file', apiUrl: '', devKid: '', username: '', dataEnc: '', action: 'C', pasted: '' });
const defaultUrl = ref('');
/** Upload: a BROWN outlet export (.csv, e.g. gebes_outlet.csv) or a saved store list response (.json) */
const file = ref<{ name: string; response: unknown; outlets: number } | null>(null);
const FILE_COLS = ['idoutlet', 'bc_outlet_no', 'name', 'phone', 'address', 'zone_id', 'status'];

/** A BROWN outlet CSV as the store list response the sync reads: { code: "100", result: { items: [...] } } */
function outletsFromCsv(text: string) {
  const rows = parseCsv(text);
  const missing = ['idoutlet', 'bc_outlet_no', 'name'].filter((c) => rows.length && !(c in rows[0]));
  if (!rows.length) throw new Error('The CSV file has no rows.');
  if (missing.length) throw new Error(`The CSV file has no ${missing.join(', ')} column. Export the BROWN outlet table (gebes_outlet) with its header row.`);
  const items = rows.filter((r) => r.idoutlet?.trim()).map((r) => Object.fromEntries(FILE_COLS.map((c) => [c, (r[c] ?? '').trim()])));
  return { code: '100', result: { items } };
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const picked = input.files?.[0];
  input.value = '';
  if (!picked) return;
  error.value = '';
  file.value = null;
  try {
    const text = await picked.text();
    const response: any = /\.csv$/i.test(picked.name) || !/^\s*[\[{]/.test(text) ? outletsFromCsv(text) : JSON.parse(text);
    const list = response?.result?.items ?? response?.result ?? response?.items;
    const outlets = Array.isArray(list) ? list.length : 0;
    if (!outlets) throw new Error('No outlets found in the file.');
    file.value = { name: picked.name, response, outlets };
  } catch (err: any) {
    error.value = err instanceof SyntaxError ? 'That .json file is not a whole store list response.' : err?.message ?? String(err);
  }
}
const busy = ref(false);
const error = ref('');
const rows = ref<Row[] | null>(null);
const picked = ref<Set<string>>(new Set());
const result = ref<Result | null>(null);
const filter = ref<'todo' | State | 'all'>('todo');

const STATE_LABEL: Record<State, string> = { new: 'New', changed: 'Changed', same: 'Same', conflict: 'Problem' };
const STATE_SEV: Record<State, string> = { new: 'success', changed: 'info', same: 'secondary', conflict: 'danger' };
const FIELD_LABEL: Record<string, string> = { code: 'Code', name: 'Name', phone: 'Phone', address: 'Address', zone: 'Zone', isActive: 'Open', externalId: 'BROWN id' };

const count = (s: State) => rows.value?.filter((r) => r.state === s).length ?? 0;
const shown = computed(() => (rows.value ?? []).filter((r) => filter.value === 'all' || (filter.value === 'todo' ? r.state === 'new' || r.state === 'changed' : r.state === filter.value)));
const filters = computed(() => [
  { l: `To sync ${count('new') + count('changed')}`, v: 'todo' },
  { l: `New ${count('new')}`, v: 'new' },
  { l: `Changed ${count('changed')}`, v: 'changed' },
  { l: `Same ${count('same')}`, v: 'same' },
  { l: `Problem ${count('conflict')}`, v: 'conflict' },
  { l: `All ${rows.value?.length ?? 0}`, v: 'all' },
]);
const selectable = (r: Row) => r.state === 'new' || r.state === 'changed';
const shownSelectable = computed(() => shown.value.filter(selectable));
const allShownPicked = computed(() => shownSelectable.value.length > 0 && shownSelectable.value.every((r) => picked.value.has(r.id)));
function toggle(id: string) {
  const s = new Set(picked.value);
  s.has(id) ? s.delete(id) : s.add(id);
  picked.value = s;
}
function toggleAll() {
  const s = new Set(picked.value);
  const on = !allShownPicked.value;
  for (const r of shownSelectable.value) on ? s.add(r.id) : s.delete(r.id);
  picked.value = s;
}
const fmt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : v === true ? 'yes' : v === false ? 'no' : String(v));
const changeText = (r: Row) => Object.entries(r.changes).map(([k, [a, b]]) => `${FIELD_LABEL[k] ?? k}: ${fmt(a)} → ${fmt(b)}`);

function onShow() {
  error.value = '';
  result.value = null;
  if (!defaultUrl.value) api.get<{ storesUrl?: string }>('/stores/brown-sync/settings').then((r) => (defaultUrl.value = r.storesUrl ?? '')).catch(() => {});
}
function source(): Record<string, unknown> | null {
  if (f.mode === 'file') {
    if (!file.value) { error.value = 'Choose a .csv or .json file first.'; return null; }
    return { response: file.value.response };
  }
  if (f.mode === 'paste') {
    try { return { response: JSON.parse(f.pasted) }; } catch { error.value = 'That is not the whole response: it must start with { and end with } (copy it again from Postman).'; return null; }
  }
  return { apiUrl: f.apiUrl.trim() || undefined, devKid: f.devKid.trim(), username: f.username.trim(), dataEnc: f.dataEnc.trim(), action: f.action.trim() || 'C' };
}
async function preview() {
  error.value = '';
  result.value = null;
  const body = source();
  if (!body) return;
  busy.value = true;
  try {
    const r = await api.post<{ rows: Row[]; total: number }>('/stores/brown-stores/preview', body);
    rows.value = r.rows;
    picked.value = new Set(r.rows.filter(selectable).map((x) => x.id));
    filter.value = 'todo';
  } catch (e: any) {
    error.value = e?.message ?? String(e);
  } finally { busy.value = false; }
}
async function runSync() {
  const body = source();
  if (!body || !picked.value.size) return;
  error.value = '';
  busy.value = true;
  try {
    const r = await api.post<Result>('/stores/brown-stores/sync', { ...body, ids: [...picked.value] });
    result.value = r;
    notify.success('Stores synced', `${r.created.length} new, ${r.updated.length} updated`);
    emit('synced');
    await preview();
    result.value = r;
  } catch (e: any) {
    error.value = e?.message ?? String(e);
  } finally { busy.value = false; }
}
function back() {
  rows.value = null;
  result.value = null;
  error.value = '';
}
</script>

<template>
  <Dialog v-model:visible="visible" header="Sync stores from BROWN" modal :style="{ width: rows ? '980px' : '560px' }" :breakpoints="{ '1020px': '96vw' }" @show="onShow">
    <form v-if="!rows" class="form" data-test="bs-form" @submit.prevent="preview">
      <div class="small muted">Reads the BROWN store list and shows what would change before anything is saved. Each BROWN outlet is matched by its <b>idoutlet</b> (the store's BROWN id); <b>bc_outlet_no</b> becomes the store code. Status 3 = open, 2 and 1 = closed; zone_id 24 = "Zone 24".</div>
      <SelectButton v-model="f.mode" :options="[{ l: 'From the BROWN API', v: 'api' }, { l: 'Paste a response', v: 'paste' }, { l: 'Upload a file', v: 'file' }]" data-test="bs-mode" option-label="l" option-value="v" :allow-empty="false" />
      <template v-if="f.mode === 'api'">
        <div class="field">
          <label>API URL <span class="hint">(optional)</span></label>
          <InputText v-model="f.apiUrl" type="url" autocomplete="off" class="mono small" :placeholder="defaultUrl ? `Default: ${defaultUrl}` : 'Leave empty for the default address'" />
          <span class="hint">The POS server calls this address, so the server must be able to reach it. An office address such as 192.168.x.x only works when the POS server is in the same office.</span>
        </div>
        <div class="grid2">
          <div class="field"><label>dev_kid *</label><InputText v-model="f.devKid" required inputmode="numeric" autocomplete="off" data-test="bs-devkid" /></div>
          <div class="field"><label>username *</label><InputText v-model="f.username" required autocomplete="off" data-test="bs-username" /></div>
          <div class="field"><label>data_encryption *</label><InputText v-model="f.dataEnc" required autocomplete="off" class="mono small" data-test="bs-dataenc" /></div>
          <div class="field"><label>action</label><InputText v-model="f.action" maxlength="20" autocomplete="off" /></div>
        </div>
        <span class="hint">Sent as { dev_kid, username, datas: { data_encryption, action } }. Nothing here is saved: type it each time.</span>
      </template>
      <div v-else-if="f.mode === 'file'" class="field">
        <label>Outlet file *</label>
        <div class="row" style="gap: 10px; align-items: center">
          <Button type="button" label="Choose .csv or .json" icon="pi pi-upload" outlined size="small" data-test="bs-file-pick" @click="($refs.fileInput as HTMLInputElement).click()" />
          <span v-if="file" class="small" data-test="bs-file"><b>{{ file.name }}</b> · {{ file.outlets }} outlets</span>
          <span v-else class="small muted">No file chosen</span>
        </div>
        <input ref="fileInput" type="file" accept=".csv,.json,text/csv,application/json" hidden data-test="bs-file-input" @change="onFile" />
        <span class="hint">A BROWN outlet export (.csv such as gebes_outlet.csv, with the columns idoutlet, bc_outlet_no, name, phone, address, zone_id, status), or a saved store list response (.json). Only those columns are sent.</span>
      </div>
      <div v-else class="field">
        <label>Store list response *</label>
        <Textarea v-model="f.pasted" required rows="8" spellcheck="false" class="mono small" data-test="bs-paste" placeholder='Paste the whole Postman response: { "code": "100", "name": "Success", "description": "C31", "result": [ ... ] }' />
        <span class="hint">Use this when the POS server cannot reach the BROWN API</span>
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="row" style="justify-content: flex-end">
        <Button label="Close" text @click="visible = false" />
        <Button type="submit" label="Preview" icon="pi pi-eye" :loading="busy" data-test="bs-preview" />
      </div>
    </form>

    <div v-else class="form">
      <div class="row bs-head">
        <Button label="Back" icon="pi pi-arrow-left" text size="small" @click="back" />
        <SelectButton v-model="filter" :options="filters" option-label="l" option-value="v" :allow-empty="false" class="bs-filter" />
      </div>
      <div class="bs-table" data-test="bs-table">
        <div class="bs-row bs-th">
          <Checkbox :model-value="allShownPicked" binary :disabled="!shownSelectable.length" aria-label="Tick all shown" @update:model-value="toggleAll" />
          <span>State</span><span>Code</span><span>BROWN outlet</span><span>Zone</span><span>Open</span><span>What changes</span>
        </div>
        <div v-if="!shown.length" class="muted small bs-empty">Nothing here.</div>
        <label v-for="r in shown" :key="r.id" class="bs-row" :class="{ off: !selectable(r) }" :data-test="`bs-row-${r.code || r.id}`">
          <Checkbox :model-value="picked.has(r.id)" binary :disabled="!selectable(r)" @update:model-value="toggle(r.id)" />
          <Tag :value="STATE_LABEL[r.state]" :severity="STATE_SEV[r.state]" />
          <b class="mono">{{ r.code || '—' }}</b>
          <span class="ell"><b>{{ r.name }}</b><br /><span class="small muted mono">{{ r.id }}</span><span v-if="r.store && r.store.code !== r.code" class="small muted"> · now {{ r.store.code }}</span></span>
          <span class="small">{{ r.zone ?? '—' }}</span>
          <span><i :class="r.active ? 'pi pi-check good' : 'pi pi-times muted'" v-tooltip.top="`BROWN status ${r.status}`" /></span>
          <span class="small">
            <template v-if="r.problem"><span class="bad">{{ r.problem }}</span></template>
            <template v-else-if="r.state === 'new'"><span class="muted">New store{{ r.address ? ` · ${r.address}` : '' }}</span></template>
            <template v-else-if="r.state === 'same'"><span class="muted">Nothing to change</span></template>
            <template v-else><div v-for="c in changeText(r)" :key="c">{{ c }}</div></template>
          </span>
        </label>
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <Message v-if="result" severity="success" :closable="false" data-test="bs-result">
        <b>{{ result.created.length }} new</b>, <b>{{ result.updated.length }} updated</b><template v-if="result.skipped.length">, {{ result.skipped.length }} skipped</template>.
        <div v-for="s in result.skipped" :key="s.id" class="small">{{ s.code || s.id }}: {{ s.reason }}</div>
      </Message>
      <div class="row" style="justify-content: space-between">
        <span class="small muted">{{ picked.size }} ticked. New stores sell every active product; set tax, KHQR and printers on each store afterwards.</span>
        <div class="row">
          <Button label="Close" text @click="visible = false" />
          <Button :label="`Sync ${picked.size} stores`" icon="pi pi-sync" :disabled="!picked.size" :loading="busy" data-test="bs-sync" @click="runSync" />
        </div>
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
@media (max-width: 560px) { .grid2 { grid-template-columns: 1fr; } }
.bs-head { justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.bs-filter :deep(.p-togglebutton) { font-size: .8rem; }
.bs-table { border: 1px solid var(--border); border-radius: 10px; max-height: 56vh; overflow: auto; }
.bs-row { display: grid; grid-template-columns: 28px 84px 76px minmax(160px, 1.3fr) 76px 44px minmax(180px, 1.6fr); gap: 10px; align-items: center; padding: 8px 12px; border-top: 1px solid var(--border); cursor: pointer; }
.bs-row.off { cursor: default; }
.bs-th { position: sticky; top: 0; z-index: 1; background: var(--bg); border-top: 0; font-size: .78rem; font-weight: 700; color: var(--text-2); cursor: default; }
.bs-empty { padding: 14px; }
.ell { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.good { color: var(--good); }
.bad { color: var(--bad); }
@media (max-width: 720px) {
  .bs-row { grid-template-columns: 28px 76px 1fr; }
  .bs-row > :nth-child(3), .bs-row > :nth-child(5), .bs-row > :nth-child(6) { display: none; }
  .bs-row > :nth-child(7) { grid-column: 2 / -1; }
  .bs-th > :nth-child(7) { display: none; }
}
</style>
