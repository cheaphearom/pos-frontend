// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
/** BROWN App order number of a sale (channel BROWN): from its clientRef "brown-<no>" or its note "BROWN App #<no>" */
export function brownNo(s: { clientRef?: string | null; note?: string | null }): string | null {
  if (s.clientRef?.startsWith('brown-')) return s.clientRef.slice(6);
  return /BROWN App #([A-Za-z0-9._-]+)/.exec(s.note ?? '')?.[1] ?? null;
}
