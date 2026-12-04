// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/**
 * Prints one element (a receipt, a shift report) on its own, for 80 mm thermal printers.
 *
 * The element is copied into a hidden frame with the app's styles and printed from there, so the printer gets
 * only the receipt: no invisible POS screen behind it, no blank page after it, no wasted paper.
 * The paper size comes from the printer (80 mm roll); only the margins are set here.
 */
/**
 * The app's styles as one inline <style>, read from the sheets already loaded on the page.
 * Copying <link> tags instead makes the frame download the CSS files again, which fails offline
 * (the receipt then prints as plain unstyled text). Sheets from another site (Google Fonts) can't be
 * read; their <link> is kept, and the printout falls back to a system font if it doesn't load.
 */
function appStyles(): string {
  const links: string[] = [];
  let css = '';
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      css += Array.from(sheet.cssRules, (r) => r.cssText).join('\n') + '\n';
    } catch {
      if (sheet.href) links.push(`<link rel="stylesheet" href="${sheet.href.replace(/"/g, '&quot;')}">`);
    }
  }
  return `${links.join('\n')}<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`;
}

export function printElement(el: Element | null | undefined, widthMm = 72): void {
  if (!el) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const styles = appStyles();
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title>${styles}
<style>
  @page { margin: 2mm; }
  html, body { margin: 0; padding: 0; background: #fff !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }
  body { width: ${widthMm}mm; }
  body, body * { color: #000 !important; box-shadow: none !important; }
  .no-print { display: none !important; }
</style></head><body>${el.outerHTML}</body></html>`);
  doc.close();
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    const w = frame.contentWindow!;
    w.focus();
    w.print();
    // print() waits for the dialog in most browsers; remove the frame a little later either way
    setTimeout(() => frame.remove(), 1500);
  };
  frame.addEventListener('load', () => setTimeout(go, 50));
  setTimeout(go, 800); // in case load already fired
}
