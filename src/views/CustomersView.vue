<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { usePagedList } from '@/composables/usePagedList';
import { useApp } from '@/stores/app';
import { useAuth } from '@/stores/auth';
import { cardShort, dateTime, humanize, money, num } from '@/utils/format';
import { downloadXlsx } from '@/utils/xlsx';
import { readSheet } from '@/utils/xlsxRead';

const app = useApp();
const auth = useAuth();
const notify = useNotify();
const list = usePagedList('/customers', { search: '', typeId: '' });
list.load();

// Member types (STAFF, ISI…): they decide which member-type promotions, coupons and vouchers a member gets
const types = ref<any[]>([]);
api.get('/customer-types').then((t) => (types.value = t)).catch(() => {});
const typeFilter = computed(() => [{ id: '', label: 'All types' }, { id: 'none', label: 'No type' }, ...types.value.map((t) => ({ id: t.id, label: t.code }))]);
const typeOptions = computed(() => [{ id: null, label: 'None' }, ...types.value.filter((t) => t.isActive || t.id === form.typeId).map((t) => ({ id: t.id, label: `${t.code} · ${t.name}` }))]);
const cur = computed(() => app.currentStore?.currency ?? 'USD');
const m = (v: any) => money(v, cur.value);

const dlg = ref(false);
const form = reactive({ id: '', name: '', phone: '', email: '', code: '', isActive: true, typeId: null as string | null });
function edit(c?: any) {
  Object.assign(form, c ? { ...c, phone: c.phone ?? '', email: c.email ?? '', typeId: c.typeId ?? null } : { id: '', name: '', phone: '', email: '', code: '', isActive: true, typeId: null });
  dlg.value = true;
}
async function save() {
  try {
    const body: Record<string, any> = { name: form.name, phone: form.phone || undefined, email: form.email || undefined, code: form.code || undefined };
    if (auth.isManager) body.typeId = form.typeId; // cashiers cannot set the member type
    const c = form.id ? await api.patch(`/customers/${form.id}`, { ...body, isActive: form.isActive }) : await api.post('/customers', body);
    notify.success('Customer saved', `${c.name} · card ${c.code}`);
    dlg.value = false;
    list.load();
    if (detail.value?.id === c.id) open(c);
  } catch (e) { notify.error(e); }
}

// ── Detail
const detail = ref<any>(null);
const showDetail = ref(false);
const tab = ref<'purchases' | 'points'>('purchases');
const purchases = ref<any[]>([]);
const cards = ref<any[]>([]);
const points = ref<any[]>([]);
async function open(c: any) {
  try {
    const [d, p, h] = await Promise.all([
      api.get(`/customers/${c.id}`),
      api.get(`/customers/${c.id}/purchases`, { limit: 20 }),
      api.get(`/customers/${c.id}/points`, { limit: 30 }),
    ]);
    detail.value = d;
    cards.value = auth.isManager ? (await api.get('/wallet/cards', { customerId: c.id }).catch(() => ({ data: [] }))).data : [];
    purchases.value = p.data;
    points.value = h.data;
    showDetail.value = true;
  } catch (e) { notify.error(e); }
}

// ── Import member types from Excel / CSV: column A = phone or card number, column B = type code (empty removes it)
const impDlg = ref(false);
const impRows = ref<{ member: string; type: string }[]>([]);
const impFile = ref('');
const impResult = ref<any>(null);
const importing = ref(false);
function openImport() { impRows.value = []; impFile.value = ''; impResult.value = null; impDlg.value = true; }
async function pickFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  try {
    const rows = await readSheet(f);
    const head = (rows[0] ?? []).map((c) => c.toLowerCase());
    const body = head.some((c) => /phone|card|member/.test(c)) ? rows.slice(1) : rows;
    impRows.value = body.filter((r) => r[0]).map((r) => ({ member: String(r[0]).trim(), type: String(r[1] ?? '').trim() }));
    impFile.value = f.name;
    impResult.value = null;
    if (!impRows.value.length) notify.warn('No rows found', 'Column A: phone or card number, column B: type code.');
  } catch (err) { notify.error(err); }
}
async function runImport() {
  importing.value = true;
  try {
    impResult.value = await api.post('/customer-types/import', { rows: impRows.value });
    notify.success('Member types imported', `${impResult.value.updated} changed`);
    list.load();
  } catch (e) { notify.error(e); } finally { importing.value = false; }
}
function template() {
  downloadXlsx('member-types-import.xlsx', [{ name: 'Member types', columns: [{ key: 'member', label: 'Phone or card number', width: 24 }, { key: 'type', label: 'Type', width: 12 }],
    rows: [{ member: '012345678', type: types.value[0]?.code ?? 'STAFF' }, { member: 'M1234567842', type: '' }] }]);
}

const adjDlg = ref(false);
const adj = reactive({ points: 0, reason: '' });
async function adjust() {
  try {
    await api.post(`/customers/${detail.value.id}/points/adjust`, { points: adj.points, reason: adj.reason });
    adjDlg.value = false;
    notify.success('Points updated');
    open(detail.value);
    list.load();
  } catch (e) { notify.error(e); }
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Customers</h1><div class="sub">Loyalty members, shared by all stores</div></div>
      <div class="actions">
        <Button v-if="auth.isManager" label="Import member types" icon="pi pi-upload" severity="secondary" data-test="cust-import" @click="openImport" />
        <Button label="New customer" icon="pi pi-user-plus" @click="edit()" />
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="list.filters.search" placeholder="Name, phone, email or card" /></IconField>
        <Select v-model="list.filters.typeId" :options="typeFilter" option-label="label" option-value="id" data-test="cust-type-filter" style="min-width: 150px" />
      </div>
      <DataTable :value="list.rows.value" lazy paginator :rows="list.page.rows" :first="list.page.first" :total-records="list.total.value"
        :loading="list.loading.value" size="small" @page="list.onPage" @row-click="open($event.data)" :row-class="() => 'clickable'">
        <template #empty><span class="muted">No customers</span></template>
        <Column header="Card"><template #body="{ data }"><span class="mono">{{ data.code }}</span></template></Column>
        <Column header="Name"><template #body="{ data }">{{ data.name }} <Tag v-if="!data.isActive" value="inactive" severity="secondary" /> <Tag v-if="data.appJoinedAt" value="app" severity="info" v-tooltip="'Uses the member app'" /> <Tag v-if="data.brownMemberId" value="BROWN" severity="warn" v-tooltip="`BROWN App member ${data.brownMemberId}`" data-test="cust-brown" /></template></Column>
        <Column field="phone" header="Phone" />
        <Column header="Type"><template #body="{ data }"><Tag v-if="data.type" :value="data.type.code" :severity="data.type.isActive ? 'info' : 'secondary'" v-tooltip="data.type.name" data-test="cust-type-cell" /><span v-else class="muted">—</span></template></Column>
        <Column header="Points" class="right"><template #body="{ data }"><b class="num">{{ num(data.points) }}</b></template></Column>
        <Column header="Total spent" class="right"><template #body="{ data }">{{ m(data.totalSpent) }}</template></Column>
        <Column header="Visits" class="right"><template #body="{ data }">{{ data.visitCount }}</template></Column>
      </DataTable>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit customer' : 'New customer'" modal :style="{ width: '480px' }">
      <form class="form" @submit.prevent="save">
        <div class="field"><label>Name *</label><InputText v-model="form.name" required /></div>
        <div class="form-2">
          <div class="field"><label>Phone</label><InputText v-model="form.phone" /></div>
          <div class="field"><label>Email</label><InputText v-model="form.email" type="email" /></div>
        </div>
        <div class="field"><label>Member card number</label><InputText v-model="form.code" :disabled="!!form.id" placeholder="Leave empty to generate" /></div>
        <div v-if="auth.isManager" class="field" data-test="cust-type">
          <label>Member type</label>
          <Select v-model="form.typeId" :options="typeOptions" option-label="label" option-value="id" placeholder="None" />
          <small class="muted">Promotions, coupons and gift vouchers can be limited to member types.</small>
        </div>
        <label v-if="form.id" class="row"><ToggleSwitch v-model="form.isActive" /> Active</label>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" /></div>
      </form>
    </Dialog>

    <Drawer v-model:visible="showDetail" position="right" :header="detail?.name" style="width: min(560px, 100vw)">
      <template v-if="detail">
        <div class="grid" style="grid-template-columns: repeat(3, 1fr)">
          <div class="card"><div class="small muted">Points</div><div style="font-size: 22px; font-weight: 650">{{ num(detail.points) }}</div><div class="small muted">worth {{ m(detail.pointsValue) }}</div></div>
          <div class="card"><div class="small muted">Total spent</div><div style="font-size: 22px; font-weight: 650">{{ m(detail.totalSpent) }}</div></div>
          <div class="card"><div class="small muted">Visits</div><div style="font-size: 22px; font-weight: 650">{{ detail.visitCount }}</div></div>
        </div>
        <dl class="kv mt">
          <dt>Card</dt><dd class="mono">{{ detail.code }}</dd>
          <dt>Phone</dt><dd>{{ detail.phone ?? '—' }}</dd>
          <dt>Member type</dt><dd>{{ detail.type ? `${detail.type.code} · ${detail.type.name}` : '—' }}<Tag v-if="detail.type && !detail.type.isActive" value="off" severity="secondary" class="ml" /></dd>
          <dt>Email</dt><dd>{{ detail.email ?? '—' }}</dd>
          <dt>Member since</dt><dd>{{ dateTime(detail.createdAt) }}</dd>
        </dl>
        <div v-for="w in cards" :key="w.id" class="row mt small" style="justify-content: space-between">
          <span><i class="pi pi-credit-card" /> Wallet <RouterLink class="mono" :to="`/wallet-cards`">{{ cardShort(w.cardNumber) }}</RouterLink> · {{ humanize(w.status) }}</span>
          <b>{{ m(w.balance) }}</b>
        </div>
        <div class="row mt">
          <Button label="Edit" icon="pi pi-pencil" size="small" severity="secondary" @click="edit(detail)" />
          <Button v-if="auth.isManager" label="Adjust points" icon="pi pi-star" size="small" severity="secondary" @click="Object.assign(adj, { points: 0, reason: '' }); adjDlg = true" />
        </div>
        <SelectButton v-model="tab" class="mt" :options="[{ l: 'Purchases', v: 'purchases' }, { l: 'Points history', v: 'points' }]" option-label="l" option-value="v" :allow-empty="false" />
        <DataTable v-if="tab === 'purchases'" :value="purchases" size="small" class="mt">
          <template #empty><span class="muted">No purchases yet</span></template>
          <Column header="Receipt"><template #body="{ data }"><RouterLink class="mono" :to="`/sales?receipt=${data.receiptNo}`">{{ data.receiptNo }}</RouterLink></template></Column>
          <Column header="Date"><template #body="{ data }">{{ dateTime(data.createdAt) }}</template></Column>
          <Column header="Total" class="right"><template #body="{ data }">{{ m(data.total) }}</template></Column>
          <Column header="Points" class="right"><template #body="{ data }">+{{ data.pointsEarned }}<span v-if="data.pointsRedeemed" class="neg"> −{{ data.pointsRedeemed }}</span></template></Column>
        </DataTable>
        <DataTable v-else :value="points" size="small" class="mt">
          <template #empty><span class="muted">No points activity</span></template>
          <Column header="Date"><template #body="{ data }">{{ dateTime(data.createdAt) }}</template></Column>
          <Column header="Type"><template #body="{ data }">{{ humanize(data.type) }}<div v-if="data.note" class="small muted">{{ data.note }}</div></template></Column>
          <Column header="Points" class="right"><template #body="{ data }"><span :class="data.points > 0 ? 'pos' : 'neg'">{{ data.points > 0 ? '+' : '' }}{{ data.points }}</span></template></Column>
          <Column header="Balance" class="right"><template #body="{ data }">{{ num(data.balanceAfter) }}</template></Column>
        </DataTable>
      </template>
    </Drawer>

    <Dialog v-model:visible="impDlg" header="Import member types" modal :style="{ width: '520px' }" :breakpoints="{ '560px': '96vw' }">
      <div class="form">
        <p class="small muted" style="margin: 0">An Excel (.xlsx) or CSV file: column A the member's <b>phone or card number</b>, column B the <b>type code</b>
          ({{ types.map((t) => t.code).join(', ') }}). An empty type removes it. Members must already be registered.</p>
        <div class="row">
          <label class="p-button p-button-secondary p-button-sm" style="cursor: pointer"><i class="pi pi-file-excel" />&nbsp;Choose file
            <input type="file" accept=".xlsx,.csv" hidden data-test="cust-import-file" @change="pickFile" /></label>
          <Button label="Template" icon="pi pi-download" size="small" text @click="template" />
        </div>
        <div v-if="impFile" class="small" data-test="cust-import-count"><b>{{ impFile }}</b>: {{ impRows.length }} row(s)</div>
        <div v-if="impResult" class="small" data-test="cust-import-result">
          <div><b>{{ impResult.updated }}</b> changed · {{ impResult.unchanged }} already set</div>
          <div v-if="impResult.notFound.length" class="neg">Not found: {{ impResult.notFound.join(', ') }}</div>
          <div v-if="impResult.unknownType.length" class="neg">Unknown type: {{ impResult.unknownType.join(', ') }}</div>
        </div>
        <div class="row" style="justify-content: flex-end"><Button label="Import" icon="pi pi-check" :disabled="!impRows.length" :loading="importing" data-test="cust-import-run" @click="runImport" /></div>
      </div>
    </Dialog>

    <Dialog v-model:visible="adjDlg" header="Adjust points" modal :style="{ width: '400px' }">
      <form class="form" @submit.prevent="adjust">
        <div class="field"><label>Points (negative to remove)</label><InputNumber v-model="adj.points" show-buttons fluid /></div>
        <div class="field"><label>Reason *</label><InputText v-model="adj.reason" required placeholder="Promotion, complaint…" /></div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" :disabled="!adj.points" /></div>
      </form>
    </Dialog>
  </div>
</template>
