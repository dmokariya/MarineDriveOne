// src/utils/positionBook.ts
// Canonical Shadow-vs-Broker position classification.
//
// `isPaper` means "this position sits in a paper broker account" — it is NOT a
// synonym for a simulated Shadow position. Broker-synced paper positions carry
// `mode: 'LIVE'` + `isPaper: true`, so classifying on `isPaper` alone wrongly
// files real broker positions into the Shadow book (and duplicates them on
// sync). Shadow membership is defined by simulation provenance instead.

export interface PositionBookFields {
  mode?: string;
  isPaper?: boolean;
  orderId?: string;
}

/** True only for simulated Shadow positions (never for broker-held positions). */
export function isShadowBookPosition(p: PositionBookFields): boolean {
  if (p.mode === 'SHADOW') return true;
  const id = String(p.orderId || '');
  if (id.startsWith('SHADOW-') || id.startsWith('SHD_') || id.startsWith('paper-ord-')) return true;
  // Legacy fallback: a paper position that is not a LIVE broker position was a
  // simulation. LIVE positions (broker-held) are excluded regardless of isPaper.
  return p.mode !== 'LIVE' && p.isPaper === true;
}
