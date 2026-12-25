<!-- Copyright (c) 2026 Chea Phearom. All rights reserved. Proprietary and confidential: see the LICENSE file. -->
<script setup lang="ts">
// Products page > Sync from BROWN: paste or upload BROWN's list_item_menu_full response or its items response
// ({ "@odata.count", value: [...] }), pick the price group its prices are for, see what would change, then sync.
// Products are matched by SKU (BROWN item_id / item number). The items response is large (about 10 MB for 800 items),
// so only the fields the sync uses are sent.
import { computed, reactive, ref } from 'vue';
import { api } from '@/api/client';
import { useNotify } from '@/composables/useNotify';
import { money } from '@/utils/format';

interface PriceGroup { id: string; code: string; name: string; kind: 'STORE' | 'ALL' | 'PARTNER'; stores: number }
interface Result {
  preview: boolean;
  priceGroup: { id: string; code: string; name: string; kind: string };
  items: number; categoriesCreated: number; productsCreated: number; productsUpdated: number;
  pricesChanged: number; pricesSame: number;
  stores: { code: string; name: string }[]; addedToStores: number;
  optionsUpdated: number; pointsUpdated: number;
  /** Items response: items with no itemPrices row (not sold in this price group), and the ones removed from it */
  notSold?: number; removed?: { sku: string; name: string }[]; unlistedFromStores?: number;
  newProducts: { sku: string; name: string; price: number }[];
  priceChanges: { sku: string; name: string; old: number | null; new: number }[];
}

const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ synced: [] }>();
const notify = useNotify();

const KIND_NOTE: Record<PriceGroup['kind'], string> = {
  STORE: 'walk-in prices of its store groups',
  ALL: 'stores with no store group, and the fallback',
  PARTNER: 'delivery partner orders, every store',
};
const groups = ref<PriceGroup[]>([]);
const f = reactive({ priceGroupId: null as string | null, pasted: '' });
/** An uploaded response file (used instead of the pasted text) */
const file = ref<{ name: string; size: number; text: string } | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
/** The server takes up to 2 MB per request */
const MAX_BODY = 1_900_000;
const busy = ref(false);
const error = ref('');
const preview = ref<Result | null>(null);
const done = ref<Result | null>(null);
const tab = ref<'prices' | 'new' | 'removed'>('prices');
const picked = computed(() => groups.value.find((g) => g.id === f.priceGroupId) ?? null);
const groupOptions = computed(() => groups.value.map((g) => ({ ...g, label: `${g.code} · ${g.name}`, note: KIND_NOTE[g.kind] })));

function onShow() {
  error.value = '';
  preview.value = null;
  done.value = null;
  api.get<PriceGroup[]>('/price-groups').then((r) => {
    groups.value = r;
    if (!f.priceGroupId) f.priceGroupId = r.find((g) => g.kind === 'ALL')?.id ?? null;
  }).catch((e) => (error.value = e?.message ?? String(e)));
}
/** The fields of a BROWN items response the sync uses (the response is mostly price lists and ids it does not use) */
function trimItems(r: any) {
  const pick = (o: any, keys: string[]) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
  return {
    value: (r.value as any[]).map((it) => ({
      ...pick(it, ['number', 'displayName', 'displayName2', 'itemCategoryCode', 'blocked', 'unitPrice', 'unitRedeem', 'lastModifiedDateTime']),
      // the price in this price group (unitPriceInclVAT of the row in effect); none = not sold in it
      itemPrices: (Array.isArray(it?.itemPrices) ? it.itemPrices : []).map((r: any) => pick(r, ['startingDate', 'endingDate', 'unitPriceInclVAT', 'unitPrice'])),
      itemModifiers: (Array.isArray(it?.itemModifiers) ? it.itemModifiers : []).map((m: any) => ({
        itemSubModifiers: (Array.isArray(m?.itemSubModifiers) ? m.itemSubModifiers : []).map((g: any) => ({
          ...pick(g, ['description', 'infocodePrompt']),
          infocodeSubCodes: (Array.isArray(g?.infocodeSubCodes) ? g.infocodeSubCodes : []).map((o: any) => pick(o, ['description', 'triggerCode', 'totalAmount'])),
        })),
      })),
    })),
  };
}
const isItems = (r: any) => Array.isArray(r?.value) && r.value.some((x: any) => x && typeof x === 'object' && 'number' in x && ('itemPrices' in x || 'unitPrice' in x));
const mb = (n: number) => `${(n / 1_000_000).toFixed(1)} MB`;

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const picked = input.files?.[0];
  input.value = '';
  if (!picked) return;
  error.value = '';
  file.value = { name: picked.name, size: picked.size, text: await picked.text() };
}
function body() {
  if (!f.priceGroupId) { error.value = 'Pick the price group the prices are for.'; return null; }
  let response: any;
  try { response = JSON.parse(file.value?.text ?? f.pasted); } catch {
    error.value = file.value
      ? `${file.value.name} is not a whole JSON response: save the response again from Postman.`
      : 'That is not the whole response: it must start with { and end with } (copy it again from Postman).';
    return null;
  }
  if (isItems(response)) response = trimItems(response);
  const size = JSON.stringify(response).length;
  if (size > MAX_BODY) {
    error.value = `The response is too large to send (${mb(size)}, at most ${mb(MAX_BODY)}). Sync it in parts, e.g. one category at a time.`;
    return null;
  }
  return { priceGroupId: f.priceGroupId, response };
}
async function runPreview() {
  error.value = '';
  done.value = null;
  const b = body();
  if (!b) return;
  busy.value = true;
  try {
    preview.value = await api.post<Result>('/products/brown-sync/preview', b);
    tab.value = preview.value.pricesChanged ? 'prices' : 'new';
  } catch (e: any) {
    error.value = e?.message ?? String(e);
  } finally { busy.value = false; }
}
async function runSync() {
  const b = body();
  if (!b) return;
  error.value = '';
  busy.value = true;
  try {
    done.value = await api.post<Result>('/products/brown-sync', b);
    preview.value = null;
    notify.success('Products synced', `${done.value.items} items into ${done.value.priceGroup.code}`);
    emit('synced');
  } catch (e: any) {
    error.value = e?.message ?? String(e);
  } finally { busy.value = false; }
}
function back() {
  preview.value = null;
  done.value = null;
  error.value = '';
}
const storesText = (r: Result) => (r.stores.length ? r.stores.map((s) => s.code).join(', ') : 'none (not a store\'s own prices)');
</script>

<template>
  <Dialog v-model:visible="visible" header="Sync products from BROWN" modal :style="{ width: preview ? '860px' : '600px' }" :breakpoints="{ '900px': '96vw' }" @show="onShow">
    <form v-if="!preview && !done" class="form" data-test="bm-form" @submit.prevent="runPreview">
      <div class="small muted">Paste or upload BROWN's <b>list_item_menu_full</b> response or its <b>items</b> response (<code>{ "value": [ … ] }</code>). Products are matched by SKU (BROWN item_id or item number): names, pictures and categories are updated, new items are created. The prices go into the price group you pick; other price groups keep theirs.</div>
      <div class="field">
        <label>Price group *</label>
        <Select v-model="f.priceGroupId" :options="groupOptions" option-label="label" option-value="id" placeholder="The price group these prices are for" data-test="bm-group">
          <template #option="{ option }"><div><b>{{ option.label }}</b><div class="small muted">{{ option.note }}<template v-if="option.kind === 'STORE'"> · {{ option.stores }} stores</template></div></div></template>
        </Select>
        <span v-if="picked" class="hint">{{ KIND_NOTE[picked.kind] }}. Its stores sell every synced item.</span>
      </div>
      <div class="field">
        <label>Menu or items response *</label>
        <div v-if="file" class="row bm-file" data-test="bm-file">
          <i class="pi pi-file" />
          <span><b>{{ file.name }}</b> · {{ mb(file.size) }}</span>
          <Button label="Remove" icon="pi pi-times" text size="small" data-test="bm-file-remove" @click="file = null" />
        </div>
        <template v-else>
          <Textarea v-model="f.pasted" rows="10" spellcheck="false" class="mono small" data-test="bm-paste" placeholder='Paste the whole Postman response: { "code": "100", "result": { "groups": [ ... ] } } or { "@odata.count": 793, "value": [ ... ] }' />
          <div class="row">
            <Button label="Upload .json file" icon="pi pi-upload" text size="small" data-test="bm-upload" @click="fileInput?.click()" />
            <span class="small muted">For a large response (Postman: Save response to a file).</span>
          </div>
        </template>
        <input ref="fileInput" type="file" accept=".json,application/json,text/plain" hidden data-test="bm-file-input" @change="onFile" />
        <span class="hint">Items response: the price is itemPrices unitPriceInclVAT; an item with no itemPrices row is not sold in this price group (skipped, and removed if an earlier sync put it there); each size is its own product; blocked items become inactive; an existing product keeps its category.</span>
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="row" style="justify-content: flex-end">
        <Button label="Close" text @click="visible = false" />
        <Button type="submit" label="Preview" icon="pi pi-eye" :loading="busy" data-test="bm-preview" />
      </div>
    </form>

    <div v-else-if="preview" class="form" data-test="bm-review">
      <div class="row bm-head">
        <Button label="Back" icon="pi pi-arrow-left" text size="small" @click="back" />
        <span class="small">Into <b>{{ preview.priceGroup.code }}</b> · {{ preview.priceGroup.name }}</span>
      </div>
      <div class="bm-stats">
        <div><b>{{ preview.items }}</b><span>items</span></div>
        <div><b>{{ preview.productsCreated }}</b><span>new products</span></div>
        <div><b>{{ preview.productsUpdated }}</b><span>products updated</span></div>
        <div><b>{{ preview.pricesChanged }}</b><span>prices set or changed</span></div>
        <div><b>{{ preview.pricesSame }}</b><span>prices the same</span></div>
        <div><b>{{ preview.categoriesCreated }}</b><span>new categories</span></div>
      </div>
      <div class="small">Sold in: <b>{{ storesText(preview) }}</b><template v-if="preview.addedToStores"> ({{ preview.addedToStores }} new listings)</template> · {{ preview.optionsUpdated }} items with new sizes or options · {{ preview.pointsUpdated }} with new points</div>
      <div v-if="preview.notSold" class="small" data-test="bm-not-sold">
        Not sold in {{ preview.priceGroup.code }} (no price in itemPrices): <b>{{ preview.notSold }}</b> items skipped<template v-if="preview.removed?.length">; <b>{{ preview.removed.length }}</b> of them had a price here from an earlier sync: it is removed and {{ preview.unlistedFromStores }} store listings stop</template>.
      </div>
      <SelectButton v-model="tab" :options="[{ l: `Prices ${preview.pricesChanged}`, v: 'prices' }, { l: `New products ${preview.productsCreated}`, v: 'new' }, ...(preview.removed?.length ? [{ l: `Removed ${preview.removed.length}`, v: 'removed' }] : [])]" option-label="l" option-value="v" :allow-empty="false" />
      <div class="bm-table">
        <template v-if="tab === 'prices'">
          <div class="bm-row bm-th"><span>SKU</span><span>Product</span><span class="num">Now</span><span class="num">New</span></div>
          <div v-if="!preview.priceChanges.length" class="muted small bm-empty">No price changes.</div>
          <div v-for="c in preview.priceChanges" :key="c.sku" class="bm-row" data-test="bm-price">
            <span class="mono small">{{ c.sku }}</span><span class="ell">{{ c.name }}</span>
            <span class="num muted">{{ c.old === null ? 'not set' : money(c.old) }}</span><b class="num">{{ money(c.new) }}</b>
          </div>
        </template>
        <template v-else-if="tab === 'removed'">
          <div class="bm-row bm-th"><span>SKU</span><span>Product</span><span /><span class="num">In {{ preview.priceGroup.code }}</span></div>
          <div v-for="p in preview.removed" :key="p.sku" class="bm-row" data-test="bm-removed"><span class="mono small">{{ p.sku }}</span><span class="ell">{{ p.name }}</span><span /><span class="num muted">removed</span></div>
        </template>
        <template v-else>
          <div class="bm-row bm-th"><span>SKU</span><span>Product</span><span /><span class="num">Price</span></div>
          <div v-if="!preview.newProducts.length" class="muted small bm-empty">No new products.</div>
          <div v-for="p in preview.newProducts" :key="p.sku" class="bm-row"><span class="mono small">{{ p.sku }}</span><span class="ell">{{ p.name }}</span><span /><b class="num">{{ money(p.price) }}</b></div>
        </template>
      </div>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="row" style="justify-content: flex-end">
        <Button label="Close" text @click="visible = false" />
        <Button :label="`Sync ${preview.items} items`" icon="pi pi-sync" :loading="busy" data-test="bm-sync" @click="runSync" />
      </div>
    </div>

    <div v-else-if="done" class="form">
      <Message severity="success" :closable="false" data-test="bm-result">
        <b>{{ done.items }} items</b> synced into <b>{{ done.priceGroup.code }}</b>: {{ done.productsCreated }} new, {{ done.productsUpdated }} updated,
        {{ done.pricesChanged }} prices set or changed, {{ done.categoriesCreated }} new categories. Sold in: {{ storesText(done) }}.<template v-if="done.notSold"> {{ done.notSold }} items not sold here were skipped<template v-if="done.removed?.length">, {{ done.removed.length }} removed from {{ done.priceGroup.code }}</template>.</template>
      </Message>
      <div class="row" style="justify-content: flex-end">
        <Button label="Sync another" text @click="back" />
        <Button label="Done" icon="pi pi-check" @click="visible = false" />
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.bm-head { justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.bm-file { align-items: center; gap: 8px; padding: 8px 10px; border: 1px dashed var(--p-content-border-color, #ccc); border-radius: 6px; }
.bm-stats { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
.bm-stats > div { border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; }
.bm-stats b { font-size: 1.2rem; }
.bm-stats span { font-size: .75rem; color: var(--text-2); }
@media (max-width: 720px) { .bm-stats { grid-template-columns: repeat(3, 1fr); } }
.bm-table { border: 1px solid var(--border); border-radius: 10px; max-height: 46vh; overflow: auto; }
.bm-row { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(160px, 2.4fr) 90px 90px; gap: 10px; align-items: center; padding: 7px 12px; border-top: 1px solid var(--border); }
.bm-th { position: sticky; top: 0; z-index: 1; background: var(--bg); border-top: 0; font-size: .78rem; font-weight: 700; color: var(--text-2); }
.bm-empty { padding: 14px; }
.num { text-align: right; }
.ell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
