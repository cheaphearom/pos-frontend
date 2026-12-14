// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/**
 * Read the first sheet of an Excel file (.xlsx) or a CSV file into rows of text, with no extra library.
 * An .xlsx is a ZIP: the central directory lists the parts, which are stored or deflated; the browser's
 * DecompressionStream('deflate-raw') unpacks them. Only what an import needs: cell text, numbers and shared strings.
 */

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The files in a ZIP, by name (only the ones asked for are unpacked). */
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean) {
  const b = new Uint8Array(buf);
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not an Excel (.xlsx) file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('The Excel file looks damaged');
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = b.subarray(start, start + size);
    out.set(name, method === 0 ? raw : await inflate(raw));
  }
  return out;
}

const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const text = (el: Element | null) => (el ? [...el.getElementsByTagName('t')].map((t) => t.textContent ?? '').join('') : '');

async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const xml = (name: string) => { const f = files.get(name); return f ? new DOMParser().parseFromString(new TextDecoder().decode(f), 'application/xml') : null; };
  const shared = [...(xml('xl/sharedStrings.xml')?.getElementsByTagName('si') ?? [])].map((si) => text(si));
  // the first sheet in the workbook's order
  let sheet = 'xl/worksheets/sheet1.xml';
  const wb = xml('xl/workbook.xml'), rels = xml('xl/_rels/workbook.xml.rels');
  const first = wb?.getElementsByTagName('sheet')[0];
  const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const target = rid && [...(rels?.getElementsByTagName('Relationship') ?? [])].find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
  if (target) sheet = 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '');
  const doc = xml(sheet) ?? xml('xl/worksheets/sheet1.xml');
  if (!doc) throw new Error('No sheet found in the Excel file');
  return [...doc.getElementsByTagName('row')].map((row) => {
    const cells: string[] = [];
    for (const c of row.getElementsByTagName('c')) {
      const t = c.getAttribute('t');
      const val = c.getElementsByTagName('v')[0]?.textContent ?? '';
      const s = t === 's' ? shared[Number(val)] ?? '' : t === 'inlineStr' ? text(c.getElementsByTagName('is')[0]) : val;
      cells[colIndex(c.getAttribute('r') ?? 'A')] = s.trim();
    }
    return Array.from(cells, (x) => x ?? '');
  });
}

function readCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';') { row.push(cur.trim()); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cur.trim()); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c));
}

/** Rows of the first sheet (an .xlsx) or of a .csv file; the first row is usually the header. */
export async function readSheet(file: File): Promise<string[][]> {
  if (/\.csv$/i.test(file.name)) return readCsv((await file.text()).replace(/^﻿/, ''));
  return readXlsx(await file.arrayBuffer());
}
