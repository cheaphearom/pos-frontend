// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.

/** Longest side 800 px, WebP (JPEG where WebP is not available): a few dozen KB instead of a phone's 3-5 MB. */
export async function resizeImage(file: Blob, max = 800): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const toBlob = (type: string, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q));
  const webp = await toBlob('image/webp', 0.85);
  if (webp && webp.type === 'image/webp') return webp;
  ctx.globalCompositeOperation = 'destination-over'; // JPEG has no transparency: white behind
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  const jpg = await toBlob('image/jpeg', 0.85);
  if (!jpg) throw new Error('resize failed');
  return jpg;
}
