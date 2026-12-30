<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/** Devices set up as tills (PIN sign-in), with Remove for lost or replaced devices. */
import { onMounted, ref, watch } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { useApp } from '@/stores/app';
import { tillSetup, forgetTill } from '@/pos/tillSetup';
import { dateTime } from '@/utils/format';

interface Row { id: string; code: string; name: string | null; store: { id: string; code: string; name: string }; setUpAt: string | null; setUpByName: string | null; lastSeenAt: string; lastUserName: string | null }
const app = useApp();
const notify = useNotify();
const storeId = ref<string | null>(app.currentStoreId);
const rows = ref<Row[]>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try { rows.value = await api.get<Row[]>('/tills/setup', storeId.value ? { storeId: storeId.value } : {}); } catch (e) { notify.error(e); } finally { loading.value = false; }
}
async function remove(r: Row) {
  if (!confirm(`Remove till "${r.name ?? r.code}" (${r.store.code})? It stops showing the PIN screen at once; it can be set up again later.`)) return;
  try {
    await api.post(`/tills/${r.id}/remove`);
    if (tillSetup.value?.tillId === r.id) forgetTill();
    notify.success('Till removed', r.name ?? r.code);
    load();
  } catch (e) { notify.error(e); }
}
watch(storeId, load);
onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Tills</h1>
        <p class="muted">PCs and tablets set up for PIN sign-in: cashiers tap their name and type their 4-digit PIN. To add one, open the POS on the device as a manager and tap <b>Set up as till</b>. Set PINs on the Users page.</p>
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <Select v-model="storeId" :options="app.stores" option-label="name" option-value="id" placeholder="All stores" show-clear />
        <Button icon="pi pi-refresh" text rounded aria-label="Refresh" @click="load" />
      </div>
      <DataTable :value="rows" :loading="loading" size="small" data-test="tills-table">
        <template #empty><span class="muted">No tills set up yet.</span></template>
        <Column header="Till"><template #body="{ data }"><b>{{ data.name ?? data.code }}</b> <span class="muted small">{{ data.code }}</span><Tag v-if="tillSetup?.tillId === data.id" value="this device" severity="info" class="ml" /></template></Column>
        <Column header="Store"><template #body="{ data }">{{ data.store.code }} <span class="muted small">{{ data.store.name }}</span></template></Column>
        <Column header="Last used"><template #body="{ data }">{{ dateTime(data.lastSeenAt) }}<div class="small muted">{{ data.lastUserName ?? '' }}</div></template></Column>
        <Column header="Set up"><template #body="{ data }">{{ dateTime(data.setUpAt) }}<div class="small muted">{{ data.setUpByName ?? '' }}</div></template></Column>
        <Column style="width: 1%"><template #body="{ data }"><Button label="Remove" icon="pi pi-trash" severity="danger" text size="small" data-test="till-remove" @click="remove(data)" /></template></Column>
      </DataTable>
    </div>
  </div>
</template>

<style scoped>
.ml { margin-left: 6px; }
</style>
