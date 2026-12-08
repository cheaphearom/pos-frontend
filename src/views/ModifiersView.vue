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
const sections = computed(() => TYPES.map((t) => ({ ...t, list: shown.value.filter((g) => (g.type ?? 'MODIFIER') === t.value) })).filter((x) => x.list.length));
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
        <IconField><InputIcon class="pi pi-search" /><InputText v-model="q" placeholder="Search options" /></IconField>
        <Button v-if="auth.has('catalogue')" label="New option group" icon="pi pi-plus" @click="open()" />
      </div>
    </div>
    <div v-if="loading && !groups.length" class="muted">Loading…</div>
    <div v-else-if="!shown.length" class="card muted">{{ q ? 'Nothing matches your search.' : 'No option groups yet.' }}</div>
    <section v-for="sec in sections" :key="sec.value" class="og-sec" :data-test="`sec-${sec.value.toLowerCase()}`">
    <h2>{{ sec.title }} <span class="small muted">· {{ sec.hint }}</span></h2>
    <div class="og-grid">
      <article v-for="g in sec.list" :key="g.id" class="og-card" :style="{ '--c': nameColor(g.name) }">
        <header>
          <span class="ico">{{ initials(g.name) }}</span>
          <div class="t">
            <h3>{{ g.name }}</h3>
            <div class="badges">
              <span class="b type" :class="g.type?.toLowerCase()">{{ typeOf(g.type).label }}</span>
              <span class="b" :class="{ req: g.minSelect }">{{ g.minSelect ? 'Required' : 'Optional' }}</span>
              <span class="b">{{ g.maxSelect > 1 ? `up to ${g.maxSelect}` : 'choose one' }}</span>
            </div>
          </div>
          <div v-if="auth.has('catalogue')" class="acts">
            <Button icon="pi pi-pencil" text rounded size="small" aria-label="Edit" @click="open(g)" />
            <Button icon="pi pi-trash" text rounded size="small" severity="danger" aria-label="Delete" @click="remove(g)" />
          </div>
        </header>
        <div class="big"><b>{{ g._count.products }}</b> {{ g._count.products === 1 ? 'drink' : 'drinks' }} · {{ g.options.length }} {{ g.options.length === 1 ? 'option' : 'options' }}</div>
        <div class="chips">
          <span v-for="o in g.options" :key="o.id" class="chip" :class="{ def: o.isDefault }" v-tooltip.top="o.isDefault ? 'Chosen by default' : undefined">
            {{ o.name }}<b v-if="Number(o.priceDelta)" class="pd">{{ Number(o.priceDelta) > 0 ? '+' : '' }}{{ money(o.priceDelta) }}</b>
          </span>
        </div>
      </article>
    </div>
    </section>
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
.og-sec { margin-bottom: 22px; }
.og-sec h2 { font-size: 1.05rem; margin: 0 0 10px; font-weight: 750; }
.b.type { background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.b.type.addon { background: color-mix(in srgb, #d97706 16%, transparent); color: #b45309; }
.b.type.size { background: color-mix(in srgb, #7c3aed 14%, transparent); color: #6d28d9; }
.types { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.type-btn { text-align: left; display: grid; gap: 4px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 10px; padding: 10px 12px; font: inherit; cursor: pointer; }
.type-btn span { font-size: 12px; color: var(--text-2); line-height: 1.35; }
.type-btn.on { border-color: var(--p-primary-color); box-shadow: inset 0 0 0 1px var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 8%, var(--surface)); }
.type-btn:disabled { opacity: .5; cursor: not-allowed; }
@media (max-width: 560px) { .types { grid-template-columns: 1fr; } }
.og-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; align-items: start; }
.og-card { position: relative; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; box-shadow: var(--shadow); padding: 16px; overflow: hidden; transition: transform .15s ease, box-shadow .15s ease; }
.og-card::before { content: ''; position: absolute; inset: 0 0 auto; height: 4px; background: var(--c); }
.og-card:hover { transform: translateY(-2px); box-shadow: 0 6px 22px rgba(15, 23, 42, .12); }
.og-card header { display: flex; align-items: center; gap: 12px; }
.ico { flex-shrink: 0; width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; font-weight: 800; color: #fff; background: var(--c); box-shadow: 0 4px 12px color-mix(in srgb, var(--c) 35%, transparent); }
.t { min-width: 0; flex: 1; }
.t h3 { margin: 0 0 4px; font-size: 1.05rem; font-weight: 750; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badges { display: flex; gap: 4px; flex-wrap: wrap; }
.b { font-size: .72rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: var(--bg); color: var(--text-2); }
.b.req { background: color-mix(in srgb, var(--c) 15%, transparent); color: var(--c); }
.acts { display: flex; opacity: 0; transition: opacity .15s; }
.og-card:hover .acts, .acts:focus-within { opacity: 1; }
.big { margin: 12px 0 10px; color: var(--text-2); font-size: .9rem; }
.big b { font-size: 1.5rem; font-weight: 800; color: var(--text); margin-right: 2px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; align-content: flex-start; padding-top: 10px; border-top: 1px solid var(--border); }
.chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); border-radius: 999px; padding: 4px 10px; font-size: 13px; background: var(--surface); }
.chip.def { background: var(--c); border-color: var(--c); color: #fff; }
.pd { font-size: 11.5px; font-weight: 800; padding: 0 6px; border-radius: 999px; background: color-mix(in srgb, var(--c) 14%, transparent); color: var(--c); }
.chip.def .pd { background: rgba(255, 255, 255, .25); color: #fff; }
@media (hover: none) { .acts { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .og-card, .og-card:hover { transition: none; transform: none; } }
</style>
