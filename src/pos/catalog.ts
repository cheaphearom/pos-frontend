// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
import type { OwnOption } from './options';
import { ref, shallowRef } from 'vue';
import { api } from '@/api/client';
import { idb } from './idb';

export interface CatalogItem {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  nameKm?: string | null;
  unit: string;
  price: string;
  taxable: boolean;
  trackStock: boolean;
  isActive: boolean;
  categoryId: string | null;
  stock: string;
  imageUrl?: string | null;
  /** Sizes of one drink share a base code (BROWN FD-0836-1S/-2S/-3S): one tile with a size picker */
  baseCode?: string | null;
  /** The tile's name for the sizes of the base code */
  baseName?: string | null;
  /** This product's size: Small / Medium / Large */
  sizeName?: string | null;
  /** Kitchen station that makes it, by name (e.g. Hot Drink); else its category's station */
  kitchenStation?: string | null;
  /** Drink option groups (Size, Sugar...) in order */
  modifierGroupIds?: string[];
  /** This store's own options and prices for the product (sizes, BROWN options) */
  optionPrices?: OwnOption[];
  /** Delivery partner orders: the DP-P price (price null = the walk-in price) and own size / option rows; null = none */
  partnerPrice?: ChannelPrice | null;
  /** Sold out for delivery partner orders in this store (kept for walk-in customers) */
  partnerSoldOut?: boolean;
  /** Delivery partners that do not sell it in this store's group (hidden on their orders) */
  partnerUnlisted?: string[];
}

/** A product's price in DP-P (the same in every store) */
export interface ChannelPrice { price: string | null; optionPrices: OwnOption[] }

/** A delivery partner (Grab, foodpanda...) the cashier can take orders for */
export interface Partner {
  id: string; code: string; name: string; isActive: boolean;
  /** This store sells on the partner (false: the till does not offer it) */
  available?: boolean;
}

interface Saved { serverTime: string; products: CatalogItem[]; partners?: Partner[] }

/**
 * The store's whole product list kept in memory and in IndexedDB.
 * First load downloads everything; later syncs only fetch changes since the last sync.
 */
export function useCatalog(storeId: string) {
  const key = `catalog:${storeId}`;
  const items = shallowRef<CatalogItem[]>([]);
  const byCode = new Map<string, CatalogItem>();
  const lastSync = ref<string | null>(null);
  const partners = shallowRef<Partner[]>([]);
  const syncing = ref(false);

  function index(list: CatalogItem[]) {
    byCode.clear();
    for (const p of list) {
      byCode.set(p.sku.toLowerCase(), p);
      if (p.barcode) byCode.set(p.barcode.toLowerCase(), p);
    }
    items.value = list;
  }

  async function loadLocal() {
    const saved = await idb.get<Saved>(key).catch(() => undefined);
    if (saved) {
      index(saved.products);
      partners.value = saved.partners ?? [];
      lastSync.value = saved.serverTime;
    }
    return !!saved;
  }

  async function sync() {
    if (syncing.value) return;
    syncing.value = true;
    try {
      type Res = { serverTime: string; full: boolean; total?: number; products: CatalogItem[]; partners?: Partner[] };
      const get = (since: string | null) => api.get<Res>('/products/catalog', { storeId, since: since ?? undefined });
      let res = await get(lastSync.value);
      let list: CatalogItem[] = [];
      if (!res.full) {
        const map = new Map(items.value.map((p) => [p.id, p]));
        for (const p of res.products) {
          if (p.isActive) map.set(p.id, p);
          else map.delete(p.id);
        }
        list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
        // products deleted on the server never come back as changes: holding more than the store sells means some
        // are gone, so download the whole list again
        if (typeof res.total === 'number' && list.length > res.total) res = await get(null);
      }
      if (res.full) list = res.products;
      index(list);
      if (res.partners) partners.value = res.partners;
      lastSync.value = res.serverTime;
      await idb.set(key, { serverTime: res.serverTime, products: list, partners: partners.value }).catch(() => undefined);
    } finally {
      syncing.value = false;
    }
  }

  /** Exact barcode / SKU match (what a scanner sends). */
  const findCode = (code: string) => byCode.get(code.trim().toLowerCase());

  /** categoryId: one category, or a list (a group and its categories) */
  function search(q: string, categoryId?: string | string[] | null, limit = 60) {
    const s = q.trim().toLowerCase();
    const out: CatalogItem[] = [];
    const ids = categoryId ? new Set(Array.isArray(categoryId) ? categoryId : [categoryId]) : null;
    for (const p of items.value) {
      if (ids && !ids.has(p.categoryId ?? '')) continue;
      if (s && !p.name.toLowerCase().includes(s) && !p.sku.toLowerCase().includes(s) && p.barcode !== s) continue;
      out.push(p);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Keep displayed stock roughly right after a sale, until the next sync. */
  function deduct(productId: string, qty: number) {
    const p = items.value.find((x) => x.id === productId);
    if (p && p.trackStock) p.stock = String(Number(p.stock) - qty);
  }

  /** Sold out for delivery partners, switched at this till: shown at once and kept on this device (offline too). */
  async function setPartnerSoldOut(productId: string, soldOut: boolean) {
    const list = items.value.map((p) => (p.id === productId ? { ...p, partnerSoldOut: soldOut } : p));
    index(list);
    if (lastSync.value) await idb.set(key, { serverTime: lastSync.value, products: list, partners: partners.value }).catch(() => undefined);
  }

  return { items, partners, lastSync, syncing, loadLocal, sync, findCode, search, deduct, setPartnerSoldOut };
}
