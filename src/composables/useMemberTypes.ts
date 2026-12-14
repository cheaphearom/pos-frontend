// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
import { computed, ref } from 'vue';
import { api } from '@/api/client';

/** Member types (STAFF, ISI…) for the "For member types" field of promotions, coupons and gift vouchers. Loaded once. */
const types = ref<{ id: string; code: string; name: string; isActive: boolean }[]>([]);
let loading: Promise<void> | null = null;

export function useMemberTypes() {
  if (!loading) loading = api.get('/customer-types').then((t) => { types.value = t; }).catch(() => { loading = null; });
  const options = computed(() => types.value.map((t) => ({ id: t.id, label: `${t.code} · ${t.name}${t.isActive ? '' : ' (off)'}` })));
  /** "STAFF, ISI" for a list of ids; empty = everyone */
  const typesText = (ids?: string[] | null, empty = 'Everyone') =>
    ids?.length ? ids.map((id) => types.value.find((t) => t.id === id)?.code ?? '?').join(', ') : empty;
  return { types, options, typesText };
}
