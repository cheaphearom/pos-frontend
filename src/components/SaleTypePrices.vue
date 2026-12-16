<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. -->
<!-- Proprietary and confidential: see the LICENSE file. -->
<!--
  Price by sale type: in a store group, the product's price for dine-in and take-away, with its size and add-on prices
  (e.g. dine-in $2.50, take-away $2.40). An empty box = the group's walk-in price (shown grey). The BROWN APP column
  is the same in every store group (the BROWN APP price group); empty = the store's price. The product dialog calls
  save() after saving the group prices.
-->
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { api } from '@/api/client';
import { money } from '@/utils/format';

type SaleType = 'DINE_IN' | 'TAKEAWAY' | 'APP';
type Prices = { price: number | null; sizes: Record<string, number | null> | null; addons: Record<string, number | null> };
interface View {
  saleTypes: { id: SaleType; name: string }[];
  sizes: { id: string; name: string }[];
  addons: { id: string; name: string; options: { id: string; name: string }[] }[];
  groups: { groupId: string; code: string; name: string; stores: number; walkIn: Prices & { price: number }; rows: Record<SaleType, Prices | null> }[];
  /** BROWN APP: one row for every store (walkIn: the normal prices) */
  app?: { priceGroupId: string; code: string; name: string; walkIn: Prices & { price: number }; row: Prices | null };
}
const APP = 'APP|*';
type Cell = { price: number | null; sizes: Record<string, number | null>; addons: Record<string, number | null>; was: string };

const props = defineProps<{ productId: string; currency: string; hereGroupId?: string | null }>();
const view = ref<View | null>(null);
const failed = ref(false);
const groupId = ref<string | null>(null);
const cells = reactive<Record<string, Cell>>({});
const key = (t: SaleType, g: string) => `${t}|${g}`;
const sig = (c: Omit<Cell, 'was'>) => JSON.stringify([c.price, c.sizes, c.addons]);

function init(v: View) {
  view.value = v;
  for (const k of Object.keys(cells)) delete cells[k];
  for (const g of v.groups) for (const t of v.saleTypes) {
    const r = g.rows[t.id];
    const c = {
      price: r?.price ?? null,
      sizes: Object.fromEntries(v.sizes.map((s) => [s.id, r?.sizes?.[s.id] ?? null])),
      addons: Object.fromEntries(v.addons.flatMap((a) => a.options.map((o) => [o.id, r?.addons?.[o.id] ?? null]))),
    };
    cells[key(t.id, g.groupId)] = { ...c, was: sig(c) };
  }
  if (v.app) {
    const r = v.app.row;
    const c = {
      price: r?.price ?? null,
      sizes: Object.fromEntries(v.sizes.map((s) => [s.id, r?.sizes?.[s.id] ?? null])),
      addons: Object.fromEntries(v.addons.flatMap((a) => a.options.map((o) => [o.id, r?.addons?.[o.id] ?? null]))),
    };
    cells[APP] = { ...c, was: sig(c) };
  }
  if (!v.groups.some((g) => g.groupId === groupId.value)) groupId.value = v.groups.find((g) => g.groupId === props.hereGroupId)?.groupId ?? v.groups[0]?.groupId ?? null;
}
async function load() {
  failed.value = false;
  try { init(await api.get<View>(`/sale-type-prices/products/${props.productId}`)); } catch { failed.value = true; view.value = null; }
}
watch(() => props.productId, load, { immediate: true });

const group = computed(() => view.value?.groups.find((g) => g.groupId === groupId.value) ?? null);
const sized = computed(() => (view.value?.sizes.length ?? 0) > 0);
/** The columns: the group's sale types, then BROWN APP (the same in every group) */
const cols = computed(() => [...(view.value?.saleTypes ?? []), ...(view.value?.app ? [{ id: 'APP' as SaleType, name: view.value.app.name }] : [])]);
const cell = (t: SaleType) => (t === 'APP' ? cells[APP] : cells[key(t, groupId.value!)]);
/** The grey price of an empty box: the group's walk-in price, or for BROWN APP the normal price */
const wIn = (t: SaleType) => (t === 'APP' ? view.value!.app!.walkIn : group.value!.walkIn);
/** Groups with their own sale type prices get a dot in the group picker */
const hasOwn = (gid: string) => view.value!.saleTypes.filter((t) => t.id !== 'APP').some((t) => { const c = cells[key(t.id, gid)]; return c && (c.price !== null || Object.values(c.sizes).some((x) => x !== null) || Object.values(c.addons).some((x) => x !== null)); });
const changed = computed(() => Object.values(cells).some((c) => sig(c) !== c.was));
const wa = (n: number | null | undefined) => (n === null || n === undefined ? '—' : money(n, props.currency));
const plus = (n: number | null | undefined) => (n === null || n === undefined ? '—' : '+' + Number(n).toFixed(2));

/** Saves the changed sale types (empty boxes = the walk-in price). Returns true when something was saved. */
async function save(): Promise<boolean> {
  if (!view.value || !changed.value) return false;
  const v = view.value;
  const rows: Record<string, unknown>[] = v.groups.flatMap((g) => v.saleTypes.map((t) => ({ g, t, c: cells[key(t.id, g.groupId)] })))
    .filter((x) => x.c && sig(x.c) !== x.c.was)
    .map(({ g, t, c }) => ({
      saleType: t.id, groupId: g.groupId,
      ...(sized.value ? { sizes: v.sizes.map((s) => ({ optionId: s.id, price: c.sizes[s.id] ?? null })) } : { price: c.price }),
      ...(v.addons.length && { addons: v.addons.flatMap((a) => a.options.map((o) => ({ optionId: o.id, price: c.addons[o.id] ?? null }))) }),
    }));
  const a = cells[APP];
  // BROWN APP: no store group
  if (a && sig(a) !== a.was) rows.push({
    saleType: 'APP',
    ...(sized.value ? { sizes: v.sizes.map((s) => ({ optionId: s.id, price: a.sizes[s.id] ?? null })) } : { price: a.price }),
    ...(v.addons.length && { addons: v.addons.flatMap((g) => g.options.map((o) => ({ optionId: o.id, price: a.addons[o.id] ?? null }))) }),
  });
  init(await api.put<View>(`/sale-type-prices/products/${props.productId}`, { rows }));
  return true;
}
defineExpose({ save, changed });
</script>

<template>
  <div class="field" data-test="sale-type-prices">
    <label>Price by sale type <span class="hint">(dine-in, take-away, BROWN App orders; empty = the walk-in price in grey)</span></label>
    <div v-if="failed" class="small muted">Could not load the sale type prices. <a href="#" @click.prevent="load">Try again</a></div>
    <div v-else-if="!view" class="small muted">Loading…</div>
    <div v-else-if="!view.groups.length" class="small muted">Make a store group first: sale type prices are set per store group.</div>
    <template v-else>
      <SelectButton v-if="view.groups.length > 1" v-model="groupId" :options="view.groups" option-value="groupId" :allow-empty="false" class="st-groups" data-test="st-group">
        <template #option="{ option }"><span>{{ option.name }}</span><span v-if="hasOwn(option.groupId)" class="dot" title="Has its own sale type prices" /></template>
      </SelectButton>
      <div v-if="group" class="gp">
        <table>
          <thead>
            <tr><th>{{ group.name }} <span class="small muted">{{ group.stores }} store(s)</span></th><th class="r">Walk-in</th><th v-for="t in cols" :key="t.id" class="r" :class="{ app: t.id === 'APP' }" :data-test="`st-h-${t.id}`">{{ t.name }}<div v-if="t.id === 'APP'" class="small muted">every store</div></th></tr>
          </thead>
          <tbody>
            <tr v-if="!sized" data-test="st-row-price">
              <td>Price</td><td class="r muted">{{ wa(group.walkIn.price) }}</td>
              <td v-for="t in cols" :key="t.id" class="r" :class="{ app: t.id === 'APP' }"><InputNumber v-model="cell(t.id).price" :placeholder="wa(wIn(t.id).price)" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :aria-label="`${t.name} price`" :input-id="`st-${t.id}-price`" /></td>
            </tr>
            <tr v-for="s in (sized ? view.sizes : [])" :key="s.id" :data-test="`st-row-${s.name}`">
              <td>{{ s.name }}</td><td class="r muted">{{ wa(group.walkIn.sizes?.[s.id]) }}</td>
              <td v-for="t in cols" :key="t.id" class="r" :class="{ app: t.id === 'APP' }">
                <InputNumber v-if="wIn(t.id).sizes?.[s.id] != null" v-model="cell(t.id).sizes[s.id]" :placeholder="wa(wIn(t.id).sizes?.[s.id])" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :aria-label="`${t.name} ${s.name}`" :input-id="`st-${t.id}-${s.name}`" />
                <span v-else class="muted small" title="Not sold in this group">not sold</span>
              </td>
            </tr>
            <template v-for="a in view.addons" :key="a.id">
              <tr class="addon-h"><td :colspan="2 + cols.length">{{ a.name }} <span class="small muted">add-on · extra charge</span></td></tr>
              <tr v-for="o in a.options" :key="o.id" class="addon-r" :data-test="`st-row-${o.name}`">
                <td>{{ o.name }}</td><td class="r muted">{{ plus(group.walkIn.addons[o.id]) }}</td>
                <td v-for="t in cols" :key="t.id" class="r" :class="{ app: t.id === 'APP' }">
                  <InputNumber v-if="wIn(t.id).addons[o.id] != null" v-model="cell(t.id).addons[o.id]" :placeholder="plus(wIn(t.id).addons[o.id])" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" prefix="+" input-class="gp-in" :aria-label="`${t.name} ${o.name}`" :input-id="`st-${t.id}-${o.name}`" />
                  <span v-else class="muted small">not sold</span>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <span class="hint">The POS uses the price of the order type (Dine-in / Take-away). BROWN App orders use the BROWN APP price in every store (empty = the store's price; grey = the normal price). Delivery partner orders keep the partner's price. Sugar, ice and other modifiers are always free.</span>
    </template>
  </div>
</template>

<style scoped>
.gp { border: 1px solid var(--border); border-radius: 10px; overflow: auto; }
.gp table { width: 100%; border-collapse: collapse; }
.gp th { text-align: left; font-size: 13px; padding: 6px 10px; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--p-primary-color) 6%, var(--surface)); }
.gp th.r, .gp td.r { text-align: right; }
.gp td { padding: 5px 10px; border-bottom: 1px solid var(--border); }
.gp tr:last-child td { border-bottom: 0; }
.gp :deep(.gp-in) { width: 84px; text-align: right; }
.gp tr.addon-h td { font-weight: 600; font-size: 13px; background: color-mix(in srgb, var(--p-primary-color) 3%, transparent); }
.gp tr.addon-r td:first-child { padding-left: 22px; }
.st-groups { margin-bottom: 8px; flex-wrap: wrap; }
.gp th.app, .gp td.app { background: color-mix(in srgb, var(--p-primary-color) 4%, transparent); }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--p-primary-color); margin-left: 6px; vertical-align: middle; }
</style>
