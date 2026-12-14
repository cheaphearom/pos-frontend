<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';

// Member types (STAFF, GSTAFF, ISI, GISI…). Promotions, coupons and gift vouchers can be limited to chosen types;
// a member gets their type in Customers (store managers), by import, or from the BROWN App.
const notify = useNotify();
const rows = ref<any[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { rows.value = await api.get('/customer-types'); } catch (e) { notify.error(e); } finally { loading.value = false; }
}
load();

const dlg = ref(false);
const saving = ref(false);
const form = reactive({ id: '', code: '', name: '', note: '', isActive: true });
function edit(t?: any) {
  Object.assign(form, t ? { id: t.id, code: t.code, name: t.name, note: t.note ?? '', isActive: t.isActive } : { id: '', code: '', name: '', note: '', isActive: true });
  dlg.value = true;
}
async function save() {
  saving.value = true;
  try {
    const body = { code: form.code.trim(), name: form.name.trim(), note: form.note.trim() || undefined, isActive: form.isActive };
    const t = form.id ? await api.patch(`/customer-types/${form.id}`, body) : await api.post('/customer-types', body);
    notify.success('Member type saved', `${t.code} · ${t.name}`);
    dlg.value = false;
    load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function remove(t: any) {
  if (!confirm(`Delete member type ${t.code}?`)) return;
  try {
    await api.del(`/customer-types/${t.id}`);
    notify.success(`${t.code} deleted`);
    load();
  } catch (e) { notify.error(e); }
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Member types</h1><div class="sub">Give members a type (e.g. STAFF) and limit promotions, coupons and gift vouchers to chosen types</div></div>
      <div class="actions"><Button label="New member type" icon="pi pi-plus" data-test="mt-new" @click="edit()" /></div>
    </div>
    <div class="card">
      <DataTable :value="rows" :loading="loading" size="small" data-key="id" @row-click="edit($event.data)" :row-class="() => 'clickable'">
        <template #empty><span class="muted">No member types</span></template>
        <Column header="Code"><template #body="{ data }"><b class="mono">{{ data.code }}</b> <Tag v-if="!data.isActive" value="off" severity="secondary" /></template></Column>
        <Column field="name" header="Name" />
        <Column header="Note"><template #body="{ data }"><span class="small muted">{{ data.note }}</span></template></Column>
        <Column header="Members" class="right"><template #body="{ data }"><RouterLink :to="`/customers`" class="num" data-test="mt-members">{{ data.members }}</RouterLink></template></Column>
        <Column class="right" style="width: 60px">
          <template #body="{ data }"><Button icon="pi pi-trash" text rounded severity="danger" size="small" v-tooltip="'Delete (only when unused)'" @click.stop="remove(data)" /></template>
        </Column>
      </DataTable>
      <p class="small muted mt">A member has one type. Store managers set it in <RouterLink to="/customers">Customers</RouterLink> (one by one or with
        <b>Import member types</b>), and the BROWN App can send it with an order. A deal limited to types applies only when a member of that type is on the sale.
        A type that is switched off gives no deals. A type in use cannot be deleted: switch it off instead.</p>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit member type' : 'New member type'" modal :style="{ width: '440px' }" :breakpoints="{ '480px': '96vw' }">
      <form class="form" @submit.prevent="save">
        <div class="form-2">
          <div class="field"><label>Code *</label><InputText v-model="form.code" required maxlength="20" placeholder="STAFF" style="text-transform: uppercase" data-test="mt-code" /></div>
          <div class="field"><label>Name *</label><InputText v-model="form.name" required maxlength="100" placeholder="Staff" data-test="mt-name" /></div>
        </div>
        <div class="field"><label>Note</label><InputText v-model="form.note" maxlength="300" /></div>
        <label class="row"><ToggleSwitch v-model="form.isActive" /> Active</label>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="mt-save" /></div>
      </form>
    </Dialog>
  </div>
</template>
