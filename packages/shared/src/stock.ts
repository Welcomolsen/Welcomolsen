/**
 * Calculs métier purs (sans base de données) : stock, FEFO, péremption, crédits.
 * Le stock n'est jamais stocké : il est toujours recalculé depuis les mouvements,
 * ce qui rend la fusion de deux appareils hors ligne sans conflit possible.
 */

import type { Lot, Payment, Sale, StockMove } from "./model";

/** Clé de stock : lot × lieu. */
export const stockKey = (lotId: string, locationId: string) => `${lotId}@${locationId}`;

/** Quantité par lot et par lieu. */
export function stockByLot(moves: Iterable<StockMove>): Map<string, number> {
  const m = new Map<string, number>();
  for (const mv of moves) {
    if (mv.deleted) continue;
    const k = stockKey(mv.lotId, mv.locationId);
    m.set(k, (m.get(k) ?? 0) + mv.delta);
  }
  return m;
}

/** Quantité par variante (tous lots), éventuellement limitée à un lieu. */
export function stockByVariant(moves: Iterable<StockMove>, locationId?: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const mv of moves) {
    if (mv.deleted || (locationId && mv.locationId !== locationId)) continue;
    m.set(mv.variantId, (m.get(mv.variantId) ?? 0) + mv.delta);
  }
  return m;
}

export interface Allocation {
  lotId: string;
  qty: number;
}

export class InsufficientStockError extends Error {
  constructor(
    readonly requested: number,
    readonly available: number,
  ) {
    super(`Stock insuffisant : ${available} disponible(s), ${requested} demandé(s)`);
  }
}

/**
 * Répartit une quantité entre les lots d'une variante, « premier périmé, premier sorti » (FEFO).
 * Les lots déjà périmés sont exclus.
 */
export function allocateFefo(
  qty: number,
  lots: Lot[],
  stock: Map<string, number>,
  locationId: string,
  today: string,
): Allocation[] {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("Quantité invalide");
  const candidates = lots
    .filter((l) => !l.deleted && l.expDate >= today)
    .map((l) => ({ lot: l, avail: stock.get(stockKey(l.id, locationId)) ?? 0 }))
    .filter((c) => c.avail > 0)
    .sort((a, b) => a.lot.expDate.localeCompare(b.lot.expDate) || a.lot.code.localeCompare(b.lot.code));
  const total = candidates.reduce((s, c) => s + c.avail, 0);
  if (total < qty) throw new InsufficientStockError(qty, total);
  const out: Allocation[] = [];
  let rest = qty;
  for (const c of candidates) {
    if (rest === 0) break;
    const take = Math.min(rest, c.avail);
    out.push({ lotId: c.lot.id, qty: take });
    rest -= take;
  }
  return out;
}

/** Nombre de jours entre aujourd'hui et une date AAAA-MM-JJ (négatif si passée). */
export function daysUntil(date: string, today: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export type ExpiryLevel = "perime" | "urgent" | "bientot" | "ok";

/** Niveau d'alerte de péremption : périmé, ≤ 30 j, ≤ 60 j, sinon ok. */
export function expiryLevel(expDate: string, today: string): ExpiryLevel {
  const d = daysUntil(expDate, today);
  if (d < 0) return "perime";
  if (d <= 30) return "urgent";
  if (d <= 60) return "bientot";
  return "ok";
}

/** Solde dû par un client : ventes valides non payées − paiements reçus. */
export function clientBalance(clientId: string, sales: Iterable<Sale>, payments: Iterable<Payment>): number {
  let due = 0;
  for (const s of sales) if (!s.deleted && s.status === "valide" && s.clientId === clientId) due += s.total - s.paid;
  for (const p of payments) if (!p.deleted && p.clientId === clientId) due -= p.amount;
  return due;
}

/** Date du jour locale (AAAA-MM-JJ). */
export function localDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addMonths(date: string, months: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1 + months, +date.slice(8, 10)));
  return d.toISOString().slice(0, 10);
}

/** Format monétaire : « 12 500 FCFA ». */
export function fcfa(n: number): string {
  const s = Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${n < 0 ? "−" : ""}${s} FCFA`;
}
