<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { ref } from 'vue';
import { api } from '@/api/client';
import DateRange from '@/components/DateRange.vue';
import { useNotify } from '@/composables/useNotify';
import { usePagedList } from '@/composables/usePagedList';
import { dateTime } from '@/utils/format';

const notify = useNotify();
const list = usePagedList('/api-logs', { direction: null as string | null, result: null as string | null, path: '', search: '', from: null, to: null });
const directions = [
  { v: 'IN', l: 'BROWN → POS' },
  { v: 'OUT', l: 'POS → BROWN' },
];
const results = [
  { v: 'ok', l: 'Success (2xx)' },
  { v: 'error', l: 'Errors' },
];
const statusSeverity = (s: number) => (s >= 200 && s < 300 ? 'success' : s === 0 || s >= 500 ? 'danger' : 'warn');
const statusLabel = (s: number) => (s === 0 ? 'No answer' : String(s));
const shortPath = (p: string) => p.replace(/^https?:\/\/[^/]+/, '').replace(/^\/api\/v1/, '');
const host = (p: string) => (/^https?:\/\/([^/]+)/.exec(p)?.[1] ?? '');

// ── One call
const row = ref<any>(null);
const show = ref(false);
async function open(id: string) {
  try {
    row.value = await api.get(`/api-logs/${id}`);
    show.value = true;
  } catch (e) { notify.error(e); }
}
const pretty = (v: unknown) => (v === null || v === undefined ? '(empty)' : JSON.stringify(v, null, 2));
async function copy(v: unknown, what: string) {
  try {
    await navigator.clipboard.writeText(pretty(v));
    notify.success(`${what} copied`);
  } catch { notify.error('Copy is blocked in this browser'); }
}
list.load();
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>API log</h1><div class="sub">BROWN's calls to the POS and the POS's calls to BROWN, with request and answer. Secrets and card numbers are hidden. Kept 30 days.</div></div>
    </div>
    <div class="card">
      <div class="toolbar">
        <Select v-model="list.filters.direction" :options="directions" option-label="l" option-value="v" placeholder="Both ways" show-clear data-test="log-direction" />
        <Select v-model="list.filters.result" :options="results" option-label="l" option-value="v" placeholder="All results" show-clear data-test="log-result" />
        <IconField><InputIcon class="pi pi-filter" /><InputText v-model="list.filters.path" placeholder="Path (quote, orders…)" data-test="log-path" /></IconField>
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="list.filters.search" placeholder="Order no. (BRN-…)" data-test="log-search" /></IconField>
        <DateRange v-model:from="list.filters.from" v-model:to="list.filters.to" />
      </div>
      <DataTable :value="list.rows.value" lazy paginator :rows="list.page.rows" :first="list.page.first" :total-records="list.total.value"
        :rows-per-page-options="[25, 50, 100]" :loading="list.loading.value" size="small" @page="list.onPage"
        @row-click="open($event.data.id)" :row-class="() => 'clickable'" data-test="log-table">
        <template #empty><span class="muted">No API calls found</span></template>
        <Column header="Time"><template #body="{ data }"><span class="small">{{ dateTime(data.createdAt) }}</span></template></Column>
        <Column header="Way"><template #body="{ data }"><Tag :value="data.direction === 'IN' ? 'IN' : 'OUT'" :severity="data.direction === 'IN' ? 'info' : 'secondary'" v-tooltip.top="data.direction === 'IN' ? 'BROWN called the POS' : 'The POS called BROWN'" /></template></Column>
        <Column header="Call"><template #body="{ data }">
          <span class="mono small"><b>{{ data.method }}</b> {{ shortPath(data.path) }}</span>
          <div v-if="data.direction === 'OUT'" class="small muted">{{ host(data.path) }}</div>
        </template></Column>
        <Column header="Status"><template #body="{ data }"><Tag :value="statusLabel(data.status)" :severity="statusSeverity(data.status)" /></template></Column>
        <Column header="Time taken" class="right"><template #body="{ data }"><span class="num small">{{ data.durationMs }} ms</span></template></Column>
        <Column header="Caller"><template #body="{ data }"><span class="small">{{ data.caller ?? '—' }}</span></template></Column>
        <Column header="Store"><template #body="{ data }"><span class="small">{{ data.storeCode ?? '—' }}</span></template></Column>
        <Column header="Order no."><template #body="{ data }"><span class="mono small">{{ data.orderNo ?? '—' }}</span></template></Column>
      </DataTable>
    </div>

    <Drawer v-model:visible="show" position="right" :header="row ? `${row.method} ${shortPath(row.path)}` : ''" style="width: min(760px, 100vw)">
      <div v-if="row" data-test="log-detail">
        <div class="meta">
          <Tag :value="statusLabel(row.status)" :severity="statusSeverity(row.status)" />
          <span class="small">{{ row.direction === 'IN' ? 'BROWN → POS' : 'POS → BROWN' }}</span>
          <span class="small muted">{{ dateTime(row.createdAt) }} · {{ row.durationMs }} ms</span>
          <span v-if="row.caller" class="small muted">· {{ row.caller }}</span>
          <span v-if="row.orderNo" class="small mono">· {{ row.orderNo }}</span>
        </div>
        <div class="small mono muted path">{{ row.path }}</div>
        <div v-if="row.error" class="small err"><i class="pi pi-exclamation-triangle" /> {{ row.error }}</div>

        <div class="block-head"><b>Request</b><Button label="Copy" icon="pi pi-copy" size="small" text @click="copy(row.requestBody, 'Request')" data-test="log-copy-req" /></div>
        <pre class="json" data-test="log-request">{{ pretty(row.requestBody) }}</pre>
        <div class="block-head"><b>Answer</b><Button label="Copy" icon="pi pi-copy" size="small" text @click="copy(row.responseBody, 'Answer')" /></div>
        <pre class="json" data-test="log-response">{{ pretty(row.responseBody) }}</pre>
      </div>
    </Drawer>
  </div>
</template>

<style scoped>
.meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.path { margin-top: 6px; word-break: break-all; }
.err { margin-top: 8px; color: var(--p-red-500, #dc2626); }
.block-head { display: flex; justify-content: space-between; align-items: center; margin-top: 14px; }
.json {
  margin: 4px 0 0; padding: 10px 12px; max-height: 42vh; overflow: auto; border-radius: 8px;
  background: var(--surface-2, #f4f5f7); border: 1px solid var(--border, #e5e7eb);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.45; white-space: pre-wrap; word-break: break-word;
}
</style>
