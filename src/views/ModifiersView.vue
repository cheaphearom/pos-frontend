<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useConfirm } from 'primevue/useconfirm';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { useAuth } from '@/stores/auth';
import { money } from '@/utils/format';
import { initials, nameColor } from '@/utils/colors';

const auth = useAuth();
const notify = useNotify();
const confirm = useConfirm();
const groups = ref<any[]>([]);
const loading = ref(false);
async function load() {
  loading.value = true;
  try { groups.value = (await api.get('/modifiers')).filter((g: any) => g.isActive); } catch (e) { notify.error(e); } finally { loading.value = false; }
}

const q = ref('');
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return s ? groups.value.filter((g) => g.name.toLowerCase().includes(s) || g.options.some((o: any) => o.name.toLowerCase().includes(s))) : groups.value;
});
const totalOptions = computed(() => groups.value.reduce((n, g) => n + g.options.length, 0));

/** The three kinds of option group, in the order the till shows them */
const TYPES = [
  { value: 'SIZE', label: 'Size', title: 'Size', hint: 'The drink\'s size. Its prices are set per store group and delivery partner on the Products page. Only one size group.' },
  { value: 'MODIFIER', label: 'Modifier', title: 'Modifiers · no price', hint: 'How the drink is made: sugar, ice, temperature. Never changes the price.' },
  { value: 'ADDON', label: 'Add-on', title: 'Add-ons · extra charge', hint: 'Extras the customer pays for: milk, extra shot, syrup, toppings.' },
] as const;
const typeOf = (v: string) => TYPES.find((t) => t.value === v) ?? TYPES[1];
const typeFilter = ref('ALL');
const typeFilters = computed(() => [{ l: `All ${groups.value.length}`, v: 'ALL' }, ...TYPES.map((t) => ({ l: `${t.label}s ${groups.value.filter((g) => (g.type ?? 'MODIFIER') === t.value).length}`, v: t.value }))]);
/** Table rows: sizes first, then modifiers, then add-ons (the order the till shows them) */
const listRows = computed(() => TYPES.flatMap((t) => (typeFilter.value === 'ALL' || typeFilter.value === t.value ? shown.value.filter((g) => (g.type ?? 'MODIFIER') === t.value) : [])));
const sizeTaken = computed(() => groups.value.some((g) => g.type === 'SIZE' && g.id !== form.id));

const dlg = ref(false);
const saving = ref(false);
const form = reactive({ id: '', name: '', type: 'MODIFIER' as string, required: true, multiple: false, maxSelect: 1, options: [] as { id?: string; name: string; priceDelta: number; isDefault: boolean }[] });
function open(g?: any) {
  if (g) Object.assign(form, { id: g.id, name: g.name, type: g.type ?? 'MODIFIER', required: g.minSelect > 0, multiple: g.maxSelect > 1, maxSelect: g.maxSelect, options: g.options.map((o: any) => ({ id: o.id, name: o.name, priceDelta: Number(o.priceDelta), isDefault: o.isDefault })) });
  else Object.assign(form, { id: '', name: '', type: 'MODIFIER', required: true, multiple: false, maxSelect: 1, options: [{ name: '', priceDelta: 0, isDefault: true }] });
  dlg.value = true;
}
/** Choosing a type on a new group sets the usual choice rules (they can still be changed) */
function pickType(t: string) {
  form.type = t;
  if (t === 'MODIFIER') form.options.forEach((o) => (o.priceDelta = 0));
  if (form.id) return;
  if (t === 'ADDON') Object.assign(form, { required: false, multiple: true, maxSelect: Math.max(form.maxSelect, 3) });
  else Object.assign(form, { required: true, multiple: false, maxSelect: 1 });
}
function setDefault(i: number) {
  if (!form.multiple) form.options.forEach((o, j) => (o.isDefault = j === i ? !o.isDefault : false));
  else form.options[i].isDefault = !form.options[i].isDefault;
}
async function save() {
  saving.value = true;
  try {
    const body = {
      name: form.name, type: form.type, minSelect: form.required ? 1 : 0, maxSelect: form.multiple ? Math.max(2, form.maxSelect) : 1,
      sortOrder: groups.value.findIndex((g) => g.id === form.id) >= 0 ? undefined : groups.value.length + 1,
      options: form.options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim(), priceDelta: form.type === 'MODIFIER' ? 0 : o.priceDelta })),
    };
    if (form.id) await api.put(`/modifiers/${form.id}`, body);
    else await api.post('/modifiers', body);
    notify.success('Saved', form.name);
    dlg.value = false;
    load();
  } catch (e) { notify.error(e); } finally { saving.value = false; }
}
function remove(g: any) {
  confirm.require({
    header: 'Delete option group', message: `Remove "${g.name}" from all ${g._count.products} drinks?`,
    acceptProps: { label: 'Delete', severity: 'danger' }, rejectProps: { label: 'Cancel', text: true, severity: 'secondary' },
    accept: async () => { try { await api.del(`/modifiers/${g.id}`); load(); } catch (e) { notify.error(e); } },
  });
}
onMounted(load);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div><h1>Drink options</h1><div class="sub"><b>{{ groups.length }}</b> option groups · <b>{{ totalOptions }}</b> options · attach them to drinks on the Products page</div></div>
      <div class="actions">
        <Button v-if="auth.has('catalogue')" label="New option group" icon="pi pi-plus" @click="open()" />
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="q" placeholder="Search options" /></IconField>
        <SelectButton v-model="typeFilter" :options="typeFilters" option-label="l" option-value="v" :allow-empty="false" data-test="type-filter" />
      </div>
      <DataTable :value="listRows" :loading="loading" data-key="id" size="small" striped-rows :row-class="() => (auth.has('catalogue') ? 'clickable' : '')"
        @row-click="(e: any) => auth.has('catalogue') && !(e.originalEvent.target as HTMLElement).closest('button') && open(e.data)">
        <template #empty><span class="muted">{{ q ? 'Nothing matches your search.' : 'No option groups yet.' }}</span></template>
        <Column header="Option group">
          <template #body="{ data }">
            <span class="gname" :style="{ '--c': nameColor(data.name) }" :data-test="`og-row-${(data.type ?? 'MODIFIER').toLowerCase()}`">
              <span class="ico">{{ initials(data.name) }}</span><b class="og-name">{{ data.name }}</b>
            </span>
          </template>
        </Column>
        <Column header="Type"><template #body="{ data }"><span class="b type" :class="data.type?.toLowerCase()" v-tooltip.top="typeOf(data.type).hint">{{ typeOf(data.type).label }}</span></template></Column>
        <Column header="Choice">
          <template #body="{ data }"><span class="b" :class="{ req: data.minSelect }">{{ data.minSelect ? 'Required' : 'Optional' }}</span> <span class="small muted">{{ data.maxSelect > 1 ? `up to ${data.maxSelect}` : 'choose one' }}</span></template>
        </Column>
        <Column header="Options">
          <template #body="{ data }">
            <div class="chips" :style="{ '--c': nameColor(data.name) }">
              <span v-for="o in data.options" :key="o.id" class="chip" :class="{ def: o.isDefault }" v-tooltip.top="o.isDefault ? 'Chosen by default' : undefined">
                {{ o.name }}<b v-if="Number(o.priceDelta)" class="pd">{{ Number(o.priceDelta) > 0 ? '+' : '' }}{{ money(o.priceDelta) }}</b>
              </span>
            </div>
          </template>
        </Column>
        <Column header="Drinks" class="right"><template #body="{ data }"><span class="count" :class="{ zero: !data._count.products }">{{ data._count.products }}</span></template></Column>
        <Column v-if="auth.has('catalogue')" class="right" style="width: 110px">
          <template #body="{ data }">
            <Button icon="pi pi-pencil" text rounded aria-label="Edit" @click="open(data)" />
            <Button icon="pi pi-trash" text rounded severity="danger" aria-label="Delete" @click="remove(data)" />
          </template>
        </Column>
      </DataTable>
    </div>
    <Dialog v-model:visible="dlg" :header="form.id ? 'Edit option group' : 'New option group'" modal :style="{ width: '560px' }" :breakpoints="{ '600px': '98vw' }">
      <form class="form" @submit.prevent="save">
        <div class="field"><label>Name *</label><InputText v-model="form.name" required maxlength="60" placeholder="e.g. Size, Sugar, Toppings" /></div>
        <div class="field">
          <label>Type</label>
          <div class="types" role="radiogroup" aria-label="Type">
            <button v-for="t in TYPES" :key="t.value" type="button" role="radio" class="type-btn" :class="{ on: form.type === t.value }" :aria-checked="form.type === t.value"
              :disabled="t.value === 'SIZE' && sizeTaken" :data-test="`type-${t.value.toLowerCase()}`" @click="pickType(t.value)">
              <b>{{ t.label }}</b><span>{{ t.value === 'SIZE' && sizeTaken ? 'There is already a size group.' : t.hint }}</span>
            </button>
          </div>
        </div>
        <div class="row" style="gap: 24px; flex-wrap: wrap">
          <label class="row"><ToggleSwitch v-model="form.required" /> Customer must choose</label>
          <label class="row"><ToggleSwitch v-model="form.multiple" /> Can choose several</label>
          <span v-if="form.multiple" class="row small">up to <InputNumber v-model="form.maxSelect" :min="2" :max="20" :input-style="{ width: '60px' }" /></span>
        </div>
        <div class="field">
          <label>Options <span class="hint">(★ = selected by default{{ form.type === 'MODIFIER' ? '; modifiers have no price' : '' }})</span></label>
          <div v-for="(o, i) in form.options" :key="i" class="row" style="gap: 8px">
            <Button :icon="o.isDefault ? 'pi pi-star-fill' : 'pi pi-star'" text rounded size="small" :aria-label="'Default'" @click="setDefault(i)" />
            <InputText v-model="o.name" placeholder="Option name" style="flex: 1" />
            <InputNumber v-if="form.type !== 'MODIFIER'" v-model="o.priceDelta" :min-fraction-digits="2" :max-fraction-digits="2" prefix="+ " :input-style="{ width: '90px' }" />
            <Button icon="pi pi-times" text rounded severity="secondary" size="small" aria-label="Remove" @click="form.options.splice(i, 1)" />
          </div>
          <Button label="Add option" icon="pi pi-plus" text size="small" style="justify-self: start" @click="form.options.push({ name: '', priceDelta: 0, isDefault: false })" />
        </div>
        <div class="row" style="justify-content: flex-end"><Button type="submit" label="Save" icon="pi pi-check" :loading="saving" /></div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.b { font-size: .72rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: var(--bg); color: var(--text-2); white-space: nowrap; }
.b.req { background: color-mix(in srgb, #15803d 14%, transparent); color: #15803d; }
.b.type { background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.b.type.addon { background: color-mix(in srgb, #d97706 16%, transparent); color: #b45309; }
.b.type.size { background: color-mix(in srgb, #7c3aed 14%, transparent); color: #6d28d9; }
.types { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.type-btn { text-align: left; display: grid; gap: 4px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 10px; padding: 10px 12px; font: inherit; cursor: pointer; }
.type-btn span { font-size: 12px; color: var(--text-2); line-height: 1.35; }
.type-btn.on { border-color: var(--p-primary-color); box-shadow: inset 0 0 0 1px var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 8%, var(--surface)); }
.type-btn:disabled { opacity: .5; cursor: not-allowed; }
@media (max-width: 560px) { .types { grid-template-columns: 1fr; } }
.gname { display: inline-flex; align-items: center; gap: 10px; }
.ico { flex-shrink: 0; width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; font-weight: 800; font-size: .85rem; color: #fff; background: var(--c); }
.chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); border-radius: 999px; padding: 2px 9px; font-size: 12.5px; background: var(--surface); }
.chip.def { background: var(--c); border-color: var(--c); color: #fff; }
.pd { font-size: 11px; font-weight: 800; padding: 0 5px; border-radius: 999px; background: color-mix(in srgb, var(--c) 14%, transparent); color: var(--c); }
.chip.def .pd { background: rgba(255, 255, 255, .25); color: #fff; }
.count { font-weight: 700; }
.count.zero { color: var(--text-3); font-weight: 500; }
:deep(tr.clickable) { cursor: pointer; }
</style>
