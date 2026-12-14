/**
 * Protocole de synchronisation entre appareils (téléphone ⇄ PC principal).
 *
 * Principe (« base locale = source de vérité ») :
 *  1. Chaque écriture locale met à jour la base de l'appareil ET ajoute une entrée
 *     dans la file d'envoi (outbox), dans la même transaction.
 *  2. PUSH : l'appareil envoie les entrées de sa file. Le serveur applique chaque
 *     enregistrement seulement si son HLC est plus récent que celui qu'il a déjà
 *     (dernier écrit gagne). Renvoyer deux fois la même entrée est sans effet (idempotent).
 *  3. PULL : l'appareil demande tout ce qui a changé depuis son curseur (numéro de
 *     séquence serveur) et applique ce qui est plus récent que sa version locale.
 *
 * Le « serveur » est l'application Windows du PC principal (Wi-Fi local, voir pairing.ts) :
 * l'application fonctionne entièrement sans lui.
 */

import { type AnyRecord, type EntityName, isEntityName } from "./model";
import { parseHlc } from "./hlc";

export const PROTOCOL_VERSION = 1;

/** Un enregistrement complet, tel qu'il circule entre appareils. */
export interface Change {
  entity: EntityName;
  record: AnyRecord;
}

export interface PushRequest {
  protocol: number;
  deviceId: string;
  changes: Change[];
}

export interface PushResponse {
  /** Nombre d'enregistrements appliqués (plus récents que la version serveur). */
  applied: number;
  /** Nombre d'enregistrements ignorés car le serveur avait déjà une version égale ou plus récente. */
  skipped: number;
  /** HLC le plus récent connu du serveur, pour recaler l'horloge de l'appareil. */
  serverHlc: string | null;
}

export interface PulledChange extends Change {
  seq: number;
}

export interface PullResponse {
  changes: PulledChange[];
  /** Curseur à renvoyer au prochain pull. */
  cursor: number;
  hasMore: boolean;
}

export const MAX_PUSH_BATCH = 500;
export const MAX_PULL_BATCH = 500;
/** Taille max d'un enregistrement sérialisé (les photos sont compressées côté client). */
export const MAX_RECORD_BYTES = 400_000;

export class ProtocolError extends Error {}

/** Validation défensive d'une requête PUSH (côté serveur). */
export function validatePush(body: unknown): PushRequest {
  if (!body || typeof body !== "object") throw new ProtocolError("Corps de requête manquant");
  const b = body as Record<string, unknown>;
  if (b.protocol !== PROTOCOL_VERSION) throw new ProtocolError(`Version de protocole non prise en charge : ${String(b.protocol)}`);
  if (typeof b.deviceId !== "string" || !/^[A-Za-z0-9_-]{4,64}$/.test(b.deviceId)) throw new ProtocolError("deviceId invalide");
  if (!Array.isArray(b.changes)) throw new ProtocolError("changes doit être une liste");
  if (b.changes.length > MAX_PUSH_BATCH) throw new ProtocolError(`Lot trop gros (max ${MAX_PUSH_BATCH})`);
  const changes = b.changes.map((c, i) => validateChange(c, i));
  return { protocol: PROTOCOL_VERSION, deviceId: b.deviceId, changes };
}

/** Validation défensive d'une liste de changements reçus d'un autre appareil. */
export function validateChanges(list: unknown): Change[] {
  if (!Array.isArray(list)) throw new ProtocolError("changes doit être une liste");
  if (list.length > MAX_PUSH_BATCH) throw new ProtocolError(`Lot trop gros (max ${MAX_PUSH_BATCH})`);
  return list.map((c, i) => validateChange(c, i));
}

function validateChange(c: unknown, i: number): Change {
  if (!c || typeof c !== "object") throw new ProtocolError(`changes[${i}] invalide`);
  const { entity, record } = c as Record<string, unknown>;
  if (!isEntityName(entity)) throw new ProtocolError(`changes[${i}].entity inconnue`);
  if (!record || typeof record !== "object") throw new ProtocolError(`changes[${i}].record manquant`);
  const r = record as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length < 1 || r.id.length > 100) throw new ProtocolError(`changes[${i}].record.id invalide`);
  if (typeof r.hlc !== "string") throw new ProtocolError(`changes[${i}].record.hlc manquant`);
  try {
    parseHlc(r.hlc);
  } catch {
    throw new ProtocolError(`changes[${i}].record.hlc invalide`);
  }
  if (JSON.stringify(r).length > MAX_RECORD_BYTES) throw new ProtocolError(`changes[${i}] trop volumineux`);
  return { entity, record: r as unknown as AnyRecord };
}
