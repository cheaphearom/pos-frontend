<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
/**
 * Delivery partners (Grab, foodpanda, Nham24...): the cashier enters their orders at the POS with the partner's
 * order number. Each partner can have its own prices per store group (set on the product screen).
 */
import { onMounted, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { nameColor } from '@/utils/colors';

type Partner = { id: string; code: string; name: string; isActive: boolean; sortOrder: number; sales: number; prices: number };

const notify = useNotify();
const partners = ref<Partner[]>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try { partners.value = await api.get<Partner[]>('/delivery-partners'); } catch (e) { notify.error(e); } finally { loading.value = false; }
}

const dlg = ref(false);
const form = reactive({ id: '', code: '', name: '', sortOrder: 0 });
const saving = ref(false);
function open(p?: Partner) {
  Object.assign(form, { id: p?.id ?? '', code: p?.code ?? '', name: p?.name ?? '', sortOrder: p?.sortOrder ?? partners.value.length });
  dlg.value = true;
}
async function save() {
  const code = form.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) return notify.error('Type a short code: letters or digits, e.g. GRAB');
  if (form.name.trim().length < 2) return notify.error('Type the partner name');
  saving.value = true;
  try {
    const body = { code, name: form.name.trim(), sortOrder: form.sortOrder || 0 };
    if (form.id) await api.patch(`/delivery-partners/${form.id}`, body);
    else await api.post('/delivery-partners', body);
    notify.success(form.id ? 'Partner saved' : 'Partner added', `${code} · ${body.name}`);
    dlg.value = false;
    await load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
async function toggle(p: Partner) {
  try {
    await api.patch(`/delivery-partners/${p.id}`, { isActive: !p.isActive });
    notify.success(`${p.code} ${p.isActive ? 'turned off' : 'turned on'}`, p.isActive ? 'Cashiers can no longer pick it. Its prices are kept.' : 'Cashiers can pick it at the POS.');
    await load();
  } catch (e) { notify.error(e); }
}
async function remove(p: Partner) {
  if (p.sales) return notify.error(`${p.code} has ${p.sales} order(s): turn it off instead`);
  if (!confirm(`Delete ${p.code} "${p.name}" and its ${p.prices} price(s)?`)) return;
  try {
    await api.del(`/delivery-partners/${p.id}`);
    notify.success('Partner deleted', p.code);
    await load();
  } catch (e) { notify.error(e); }
}
onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Delivery partners</h1>
        <div class="sub">Grab, foodpanda… The cashier picks the partner and types its order number at the POS; the partner pays and settles later.
          Set each partner's prices per store group on the product screen.</div>
      </div>
      <div class="actions"><Button label="New partner" icon="pi pi-plus" data-test="partner-new" @click="open()" /></div>
    </div>

    <div v-if="!partners.length && !loading" class="card empty">
      <i class="pi pi-car" />
      <div><b>No delivery partners yet.</b> Add one (e.g. GRAB · Grab), then set its prices on the product screen.</div>
    </div>

    <div class="list">
      <div v-for="p in partners" :key="p.id" class="card partner" :class="{ off: !p.isActive }" data-test="partner-card">
        <span class="ico" :style="{ '--c': nameColor(p.code) }"><i class="pi pi-car" /></span>
        <div class="title">
          <div><span class="code">{{ p.code }}</span> <b>{{ p.name }}</b> <Tag v-if="!p.isActive" value="Off" severity="secondary" /></div>
          <div class="small muted">{{ p.prices }} partner price(s) · {{ p.sales }} order(s)</div>
        </div>
        <ToggleSwitch :model-value="p.isActive" :aria-label="`${p.code} on`" v-tooltip.top="p.isActive ? 'On: cashiers can pick it' : 'Off'" data-test="partner-on" @update:model-value="toggle(p)" />
        <Button icon="pi pi-pencil" text rounded severity="secondary" aria-label="Edit" v-tooltip.top="'Code, name, order'" data-test="partner-edit" @click="open(p)" />
        <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete" :disabled="p.sales > 0" v-tooltip.top="p.sales ? 'Has orders: turn it off instead' : 'Delete'" @click="remove(p)" />
      </div>
    </div>

    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit delivery partner' : 'New delivery partner'" modal :style="{ width: '440px' }" :breakpoints="{ '500px': '95vw' }">
      <form class="form" @submit.prevent="save">
        <div class="field"><label for="p-code">Code *</label><InputText id="p-code" v-model="form.code" maxlength="20" placeholder="e.g. GRAB" class="code-in" autofocus @input="form.code = form.code.toUpperCase()" /></div>
        <div class="field"><label for="p-name">Name *</label><InputText id="p-name" v-model="form.name" maxlength="80" placeholder="e.g. Grab" /></div>
        <div class="field"><label for="p-order">Order on the POS</label><InputNumber input-id="p-order" v-model="form.sortOrder" :min="0" :max="9999" show-buttons /></div>
        <div class="row" style="justify-content: flex-end">
          <Button label="Cancel" text severity="secondary" @click="dlg = false" />
          <Button type="submit" label="Save" icon="pi pi-check" :loading="saving" data-test="partner-save" />
        </div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.list { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; margin-top: 14px; }
.partner { display: flex; align-items: center; gap: 10px; }
.partner.off { opacity: .65; }
.ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; background: color-mix(in srgb, var(--c, var(--p-primary-color)) 16%, transparent); color: var(--c, var(--p-primary-color)); }
.title { flex: 1; min-width: 0; }
.code { font: 700 12px/1 ui-monospace, monospace; padding: 3px 6px; border-radius: 6px; background: color-mix(in srgb, var(--p-primary-color) 12%, transparent); color: var(--p-primary-color); vertical-align: 1px; }
.code-in { text-transform: uppercase; font-family: ui-monospace, monospace; }
.empty { display: flex; align-items: center; gap: 14px; margin-top: 14px; }
.empty i { font-size: 28px; color: var(--p-primary-color); }
@media (max-width: 480px) { .list { grid-template-columns: 1fr; } }
</style>
