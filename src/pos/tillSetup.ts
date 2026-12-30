// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/**
 * PIN sign-in: this device set up as a till for one store.
 *
 * A manager signs in with email once and taps "Set up as till". The server gives the device a secret token; from then
 * on the login page shows the PIN screen for that store: the cashier taps their name and types their 4-digit PIN.
 * A manager can remove the till in the portal (Tills page); the token then stops working and the device goes back to
 * the email sign-in.
 */
import { ref } from 'vue';
import { api } from '@/api/client';
import { tillId } from './till';

export interface TillSetup {
  token: string;
  tillId: string;
  name: string;
  code: string;
  store: { id: string; code: string; name: string };
}

const KEY = 'pos.tillSetup';
const read = (): TillSetup | null => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };

/** This device's till setup, or null when it is not a till */
export const tillSetup = ref<TillSetup | null>(read());

export function forgetTill() {
  tillSetup.value = null;
  try { localStorage.removeItem(KEY); } catch { /* private window */ }
}

/** A manager sets this device up as a till for the store (needs a manager session). */
export async function setUpTill(storeId: string, name: string) {
  const id = await tillId();
  const r = await api.post<{ token: string; till: { id: string; code: string; name: string }; store: TillSetup['store'] }>('/tills/setup', { tillId: id, storeId, name });
  const s: TillSetup = { token: r.token, tillId: r.till.id, name: r.till.name, code: r.till.code, store: r.store };
  tillSetup.value = s;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window */ }
  return s;
}

/** Minutes without a tap or key press before a till locks back to the PIN screen */
export const AUTO_LOCK_MINUTES = 5;
