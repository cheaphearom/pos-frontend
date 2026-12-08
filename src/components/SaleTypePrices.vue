<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. -->
<!-- Proprietary and confidential: see the LICENSE file. -->
<!--
  Price by sale type: in a store group, the product's price for dine-in, take-away and app orders, with its size and
  add-on prices (e.g. dine-in $2.50, take-away $2.40, app $2.60). An empty box = the group's walk-in price (shown
  grey). The product dialog calls save() after saving the group prices.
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
}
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
  if (!v.groups.some((g) => g.groupId === groupId.value)) groupId.value = v.groups.find((g) => g.groupId === props.hereGroupId)?.groupId ?? v.groups[0]?.groupId ?? null;
}
async function load() {
  failed.value = false;
  try { init(await api.get<View>(`/sale-type-prices/products/${props.productId}`)); } catch { failed.value = true; view.value = null; }
}
watch(() => props.productId, load, { immediate: true });

const group = computed(() => view.value?.groups.find((g) => g.groupId === groupId.value) ?? null);
const sized = computed(() => (view.value?.sizes.length ?? 0) > 0);
const cell = (t: SaleType) => cells[key(t, groupId.value!)];
/** Groups with their own sale type prices get a dot in the group picker */
const hasOwn = (gid: string) => view.value!.saleTypes.some((t) => { const c = cells[key(t.id, gid)]; return c && (c.price !== null || Object.values(c.sizes).some((x) => x !== null) || Object.values(c.addons).some((x) => x !== null)); });
const changed = computed(() => Object.values(cells).some((c) => sig(c) !== c.was));
const wa = (n: number | null | undefined) => (n === null || n === undefined ? '—' : money(n, props.currency));
const plus = (n: number | null | undefined) => (n === null || n === undefined ? '—' : '+' + Number(n).toFixed(2));

/** Saves the changed sale types (empty boxes = the walk-in price). Returns true when something was saved. */
async function save(): Promise<boolean> {
  if (!view.value || !changed.value) return false;
  const v = view.value;
  const rows = v.groups.flatMap((g) => v.saleTypes.map((t) => ({ g, t, c: cells[key(t.id, g.groupId)] })))
    .filter((x) => x.c && sig(x.c) !== x.c.was)
    .map(({ g, t, c }) => ({
      saleType: t.id, groupId: g.groupId,
      ...(sized.value ? { sizes: v.sizes.map((s) => ({ optionId: s.id, price: c.sizes[s.id] ?? null })) } : { price: c.price }),
      ...(v.addons.length && { addons: v.addons.flatMap((a) => a.options.map((o) => ({ optionId: o.id, price: c.addons[o.id] ?? null }))) }),
    }));
  init(await api.put<View>(`/sale-type-prices/products/${props.productId}`, { rows }));
  return true;
}
defineExpose({ save, changed });
</script>

<template>
  <div class="field" data-test="sale-type-prices">
    <label>Price by sale type <span class="hint">(dine-in, take-away, app orders; empty = the walk-in price in grey)</span></label>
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
            <tr><th>{{ group.name }} <span class="small muted">{{ group.stores }} store(s)</span></th><th class="r">Walk-in</th><th v-for="t in view.saleTypes" :key="t.id" class="r" :data-test="`st-h-${t.id}`">{{ t.name }}</th></tr>
          </thead>
          <tbody>
            <tr v-if="!sized" data-test="st-row-price">
              <td>Price</td><td class="r muted">{{ wa(group.walkIn.price) }}</td>
              <td v-for="t in view.saleTypes" :key="t.id" class="r"><InputNumber v-model="cell(t.id).price" :placeholder="wa(group.walkIn.price)" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :aria-label="`${t.name} price`" :input-id="`st-${t.id}-price`" /></td>
            </tr>
            <tr v-for="s in (sized ? view.sizes : [])" :key="s.id" :data-test="`st-row-${s.name}`">
              <td>{{ s.name }}</td><td class="r muted">{{ wa(group.walkIn.sizes?.[s.id]) }}</td>
              <td v-for="t in view.saleTypes" :key="t.id" class="r">
                <InputNumber v-if="group.walkIn.sizes?.[s.id] != null" v-model="cell(t.id).sizes[s.id]" :placeholder="wa(group.walkIn.sizes?.[s.id])" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" input-class="gp-in" :aria-label="`${t.name} ${s.name}`" :input-id="`st-${t.id}-${s.name}`" />
                <span v-else class="muted small" title="Not sold in this group">not sold</span>
              </td>
            </tr>
            <template v-for="a in view.addons" :key="a.id">
              <tr class="addon-h"><td :colspan="2 + view.saleTypes.length">{{ a.name }} <span class="small muted">add-on · extra charge</span></td></tr>
              <tr v-for="o in a.options" :key="o.id" class="addon-r" :data-test="`st-row-${o.name}`">
                <td>{{ o.name }}</td><td class="r muted">{{ plus(group.walkIn.addons[o.id]) }}</td>
                <td v-for="t in view.saleTypes" :key="t.id" class="r">
                  <InputNumber v-if="group.walkIn.addons[o.id] != null" v-model="cell(t.id).addons[o.id]" :placeholder="plus(group.walkIn.addons[o.id])" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" prefix="+" input-class="gp-in" :aria-label="`${t.name} ${o.name}`" :input-id="`st-${t.id}-${o.name}`" />
                  <span v-else class="muted small">not sold</span>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <span class="hint">The POS uses the price of the order type (Dine-in / Take-away); app orders use the App price. Delivery partner orders keep the partner's price. Sugar, ice and other modifiers are always free.</span>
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
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--p-primary-color); margin-left: 6px; vertical-align: middle; }
</style>
