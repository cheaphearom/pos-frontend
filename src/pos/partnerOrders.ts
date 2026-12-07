// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/**
 * The same delivery partner order must not be rung up twice. Online, the server refuses a used order number; offline
 * it cannot be asked, so the till also checks the sales waiting to upload and the partner orders it made recently.
 */
import { api } from '@/api/client';
import { online } from './network';
import { loadQueue, queue } from './queue';

const KEY = 'pos.partnerOrders';
const KEEP_DAYS = 3;
type Recent = { partnerId: string; no: string; receiptNo: string; at: string };

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

function readRecent(): Recent[] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Recent[];
    const since = Date.now() - KEEP_DAYS * 86_400_000;
    return Array.isArray(rows) ? rows.filter((r) => Date.parse(r.at) >= since) : [];
  } catch {
    return [];
  }
}

/** Remember a partner order this till made (online or offline). */
export function rememberPartnerOrder(partnerId: string, no: string, receiptNo: string) {
  try {
    const rows = [...readRecent(), { partnerId, no: no.trim(), receiptNo, at: new Date().toISOString() }].slice(-300);
    localStorage.setItem(KEY, JSON.stringify(rows));
  } catch { /* storage full or blocked: the server still checks online */ }
}

/** Forget an order (voided, or its offline sale deleted), so its number can be used again. */
export function forgetPartnerOrder(receiptNo: string) {
  try { localStorage.setItem(KEY, JSON.stringify(readRecent().filter((r) => r.receiptNo !== receiptNo))); } catch { /* ignore */ }
}

/** Only this device: the sales waiting to upload, then the partner orders made here recently. */
export async function localPartnerOrder(partnerId: string, no: string): Promise<string | null> {
  await loadQueue();
  const q = queue.value.find((x) => x.body?.partnerId === partnerId && same(x.body?.partnerOrderNo, no));
  if (q) return q.receipt?.receiptNo ?? 'an offline sale';
  return readRecent().reverse().find((r) => r.partnerId === partnerId && same(r.no, no))?.receiptNo ?? null;
}

/**
 * The receipt number of a sale that already has this partner order number, or null.
 * Online, the server's sales count (voided ones do not); this device's own records are checked either way.
 */
export async function findPartnerOrder(partnerId: string, no: string, storeId?: string): Promise<string | null> {
  if (online.value) {
    try {
      const qs = new URLSearchParams({ partnerId, search: no.trim(), limit: '10', ...(storeId && { storeId }) });
      const page = await api.get<{ data: any[] }>(`/sales?${qs}`);
      const hit = page.data.find((s) => same(s.partnerOrderNo, no) && s.status !== 'VOIDED');
      if (hit) return hit.receiptNo;
      return (await loadQueue(), queue.value.find((x) => x.body?.partnerId === partnerId && same(x.body?.partnerOrderNo, no))?.receipt?.receiptNo) ?? null;
    } catch { /* the connection dropped: check this device only */ }
  }
  return localPartnerOrder(partnerId, no);
}
