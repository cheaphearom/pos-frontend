// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/**
 * Printing slips (customer receipt, cashier copy, kitchen ticket) to named printers through QZ Tray, a small
 * program installed on the till computer (https://qz.io). Each slip is drawn as a picture of what is on screen, so
 * Khmer text and the store's look print exactly, then sent to the chosen printer without a print window.
 *
 * The server signs every request (GET /print/qz-certificate, POST /print/qz-sign), so QZ Tray does not ask
 * "Allow?" once its certificate is trusted. Without QZ Tray the slips go to the browser's normal printing
 * (the default printer), one after the other.
 *
 * Which printer is which is kept on this computer only (each till has its own printers), also the printer of each
 * kitchen station (Bar, Kitchen…) when the store prints kitchen tickets per station.
 *
 * Stores with network printers (admin → Printers, printed by the store's LOK Print app) come first: each slip is sent
 * to the server as a print job (POST /printers/jobs) and LOK Print prints it on the store's printer by IP. A slip
 * with no network printer for it (e.g. a kitchen ticket in a store with only a receipt printer) still goes the
 * QZ Tray / browser way.
 */
import { ref } from 'vue';
import qz from 'qz-tray';
import { toPng } from 'html-to-image';
import { api } from '@/api/client';
import { printElement } from '@/utils/print';

export type QzState = 'off' | 'connecting' | 'on' | 'missing';
export const qzState = ref<QzState>('off');

const KEY = 'pos.printers';
export interface TillPrinters { receipt: string | null; kitchen: string | null; stations: Record<string, string | null> }
export function loadPrinters(): TillPrinters {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return { receipt: v?.receipt ?? null, kitchen: v?.kitchen ?? null, stations: v?.stations && typeof v.stations === 'object' ? v.stations : {} };
  } catch { return { receipt: null, kitchen: null, stations: {} }; }
}
export function savePrinters(p: TillPrinters) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private window */ }
}

let securitySet = false;
function setupSecurity() {
  if (securitySet) return;
  securitySet = true;
  // The certificate and each signature come from the server; if it has none, QZ Tray prints but asks "Allow?".
  qz.security.setCertificatePromise((resolve: (c?: string) => void) => {
    api.get<string>('/print/qz-certificate').then((c) => resolve(typeof c === 'string' && c.includes('BEGIN') ? c : undefined), () => resolve());
  });
  qz.security.setSignatureAlgorithm('SHA512');
  qz.security.setSignaturePromise((toSign: string) => (resolve: (s?: string) => void) => {
    api.post<string>('/print/qz-sign', { request: toSign }).then((s) => resolve(typeof s === 'string' ? s : undefined), () => resolve());
  });
}

/** Connects to QZ Tray on this computer. Returns false (and qzState 'missing') when it is not installed or not running. */
export async function connectQz(): Promise<boolean> {
  if (qz.websocket.isActive()) { qzState.value = 'on'; return true; }
  setupSecurity();
  qzState.value = 'connecting';
  try {
    await qz.websocket.connect({ retries: 0, delay: 0 });
    qzState.value = 'on';
    qz.websocket.setClosedCallbacks(() => (qzState.value = 'off'));
    return true;
  } catch {
    qzState.value = 'missing';
    return false;
  }
}

export async function listPrinters(): Promise<string[]> {
  if (!(await connectQz())) return [];
  const found = await qz.printers.find();
  return Array.isArray(found) ? found : [found];
}

/** A picture of the slip, 2× sharp, white background. */
async function slipImage(el: HTMLElement): Promise<string> {
  const png = await toPng(el, { pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true });
  return png.slice(png.indexOf(',') + 1);
}

/** Prints one slip on a named printer (80 mm roll, 72 mm printable). */
export async function printSlipTo(printer: string, el: HTMLElement) {
  const data = await slipImage(el);
  const config = qz.configs.create(printer, { units: 'mm', size: { width: 72 }, margins: 0, scaleContent: true, colorType: 'grayscale', interpolation: 'nearest-neighbor' });
  await qz.print(config, [{ type: 'pixel', format: 'image', flavor: 'base64', data }]);
}

// ── Network printers (LOK Print)
export type NetPrinter = { id: string; name: string; receipts: boolean; kitchen: boolean; stationIds: string[]; isActive: boolean };

// This till's own cashier printer. Nobody sets it on the till: the till asks the LOK Print app on the same PC who it is
// (http://127.0.0.1:17800/whoami), and the Printers page says which cashier printer that PC uses (POS 1 → Cashier 1).
export type LocalPrintApp = { agentId: string; storeCode: string; name: string; version: string };
let localApp: { at: number; app: LocalPrintApp | null } | null = null;
/** The LOK Print app running on this PC (null when none answers; asked again every 2 minutes) */
export async function localPrintApp(): Promise<LocalPrintApp | null> {
  if (localApp && Date.now() - localApp.at < 120_000) return localApp.app;
  let app: LocalPrintApp | null = null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('http://127.0.0.1:17800/whoami', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(t);
    const j = r.ok ? await r.json() : null;
    app = j && typeof j.agentId === 'string' && j.agentId ? j : null;
  } catch { app = null; }
  localApp = { at: Date.now(), app };
  return app;
}
export type TillPrintApp = { id: string; storeId: string; name: string; receiptPrinter: { id: string; name: string } | null };
const tillCache = new Map<string, { at: number; v: TillPrintApp | null }>();
/** This till's PC (its print app) and that PC's cashier printer, for this store; null when the till isn't on a linked PC */
export async function tillPrintApp(storeId: string): Promise<TillPrintApp | null> {
  const c = tillCache.get(storeId);
  if (c && Date.now() - c.at < 60_000) return c.v;
  const app = await localPrintApp();
  let v: TillPrintApp | null = null;
  if (app) {
    try {
      const a = await api.get<TillPrintApp>(`/printers/agents/${app.agentId}/till`);
      v = a.storeId === storeId ? a : null;
    } catch { v = c?.v ?? null; }
  }
  tillCache.set(storeId, { at: Date.now(), v });
  return v;
}
/** Forget what the till knows about its PC (after the store changes or the Printers page is saved) */
export function resetTillPrintApp() { localApp = null; tillCache.clear(); }
const netCache = new Map<string, { at: number; list: NetPrinter[] }>();
/** The store's switched-on network printers (cached 1 minute; none when the list can't be read) */
export async function networkPrinters(storeId: string): Promise<NetPrinter[]> {
  const c = netCache.get(storeId);
  if (c && Date.now() - c.at < 60_000) return c.list;
  try {
    const list = (await api.get<NetPrinter[]>('/printers', { storeId })).filter((p) => p.isActive);
    netCache.set(storeId, { at: Date.now(), list });
    return list;
  } catch { return c?.list ?? []; }
}
/** Does a network printer take this slip? */
function netTakes(s: Pick<Slip, 'kind' | 'station'>, list: NetPrinter[]) {
  if (s.kind !== 'kitchen') return list.some((p) => p.receipts);
  return list.some((p) => p.kitchen && (!p.stationIds.length || (!!s.station && p.stationIds.includes(s.station))));
}
const JOB_KIND = { customer: 'RECEIPT', cashier: 'CASHIER_COPY', kitchen: 'KITCHEN' } as const;

/** `station`: a kitchen ticket for one kitchen station (its printer, else the kitchen printer, else the receipt printer). */
export interface Slip { kind: 'customer' | 'cashier' | 'kitchen'; el: HTMLElement; station?: string | null }

/** The printer a slip goes to on this till (null = browser printing). */
export function printerFor(s: Pick<Slip, 'kind' | 'station'>, printers: TillPrinters = loadPrinters()): string | null {
  if (s.kind !== 'kitchen') return printers.receipt;
  return (s.station ? printers.stations[s.station] : null) ?? printers.kitchen ?? printers.receipt;
}

/**
 * Prints the slips: the kitchen ticket on the kitchen printer, the others on the receipt printer.
 * With QZ Tray off or no printer chosen, those slips go to the browser's printing instead (default printer).
 * Returns what went where, for a message to the cashier.
 */
export interface NetOptions {
  storeId: string;
  /** The sale (id / receipt number): the same slip sent twice after a network error prints once */
  key?: string;
  /** A cash sale: the receipt printer opens the cash drawer if it is set to */
  cash?: boolean;
  title?: string;
}
export async function printSlips(slips: Slip[], net?: NetOptions): Promise<{ direct: number; browser: number; network: number; offline: boolean }> {
  const printers = loadPrinters();
  const browser: HTMLElement[] = [];
  let direct = 0, network = 0, offline = false;
  // 1. network printers (LOK Print)
  const list = net?.storeId ? await networkPrinters(net.storeId) : [];
  const rest: Slip[] = [];
  const counts: Record<string, number> = {};
  // receipts, copies and the drawer: the cashier printer of this till's PC (set on the Printers page), else the store's first
  const tillApp = net?.storeId && list.some((p) => p.receipts) ? await tillPrintApp(net.storeId) : null;
  for (const s of slips) {
    if (!net || !netTakes(s, list)) { rest.push(s); continue; }
    const n = (counts[s.kind + (s.station ?? '')] = (counts[s.kind + (s.station ?? '')] ?? 0) + 1);
    const key = net.key ? `${net.key}:${s.kind}:${s.station ?? '-'}:${n}`.replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 60) : undefined;
    try {
      const r = await api.post<{ agentOnline: boolean }>('/printers/jobs', {
        storeId: net.storeId, kind: JOB_KIND[s.kind], image: await slipImage(s.el), stationId: s.station ?? undefined,
        agentId: s.kind === 'kitchen' ? undefined : tillApp?.id,
        openDrawer: s.kind === 'customer' && !!net.cash, clientKey: key, title: net.title,
      });
      network++;
      if (!r.agentOnline) offline = true;
    } catch (e: any) {
      if (e?.status === 409) rest.push(s); // no printer for it after all: the old way
      else throw e;
    }
  }
  // 2. QZ Tray, else the browser
  const on = rest.length && rest.some((s) => printerFor(s, printers)) ? await connectQz() : false;
  for (const s of rest) {
    const target = printerFor(s, printers);
    if (on && target) {
      await printSlipTo(target, s.el);
      direct++;
    } else browser.push(s.el);
  }
  if (browser.length) {
    // one print job, a page per slip
    const box = document.createElement('div');
    browser.forEach((el, i) => {
      const page = document.createElement('div');
      page.style.breakAfter = i < browser.length - 1 ? 'page' : 'auto';
      page.innerHTML = el.outerHTML;
      box.appendChild(page);
    });
    printElement(box);
  }
  return { direct, browser: browser.length, network, offline };
}
