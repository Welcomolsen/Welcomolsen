/**
 * Synchronisation sans serveur internet (même principe que GS Envol / Mbongo) :
 *  - le PC (application Windows) est le poste principal et répond sur le Wi-Fi local ;
 *  - le téléphone est associé une fois avec un CODE D'ASSOCIATION de 16 caractères ;
 *  - tous les échanges (Wi-Fi ou fichier d'échange) sont chiffrés en AES-256-GCM
 *    avec une clé dérivée de ce code. Sans le code, rien n'est lisible ni accepté.
 */

import type { Change, PulledChange } from "./sync";

/** Port du PC sur le réseau local. */
export const LAN_PORT = 47820;
export const LAN_PATH = "/fordiv/sync";
export const LAN_HELLO_PATH = "/fordiv/hello";
export const LAN_PROTOCOL = 1;

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // sans 0/O, 1/I/L
export const PAIRING_CODE_LENGTH = 16;
const MAGIC = "FDSYNC1:";
const SALT = "fordiv-synchro-v1";
const ITERATIONS = 100_000;

export function newPairingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PAIRING_CODE_LENGTH));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** Code nettoyé (majuscules, sans espaces ni tirets), ou null s'il est invalide. */
export function normalizePairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== PAIRING_CODE_LENGTH) return null;
  return [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

/** « ABCD-EFGH-JKMN-PQRS » */
export function formatPairingCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

export class PairingError extends Error {
  constructor(message = "Code d'association différent sur les deux appareils") {
    super(message);
  }
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function deriveKey(code: string): Promise<CryptoKey> {
  let k = keyCache.get(code);
  if (!k) {
    k = (async () => {
      const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
      return crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(SALT), iterations: ITERATIONS },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })();
    keyCache.set(code, k);
  }
  return k;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Chiffre une valeur JSON : « FDSYNC1: » + base64(nonce · texte chiffré authentifié). */
export async function sealJson(code: string, value: unknown): Promise<string> {
  const key = await deriveKey(code);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return MAGIC + toBase64(all);
}

/** Déchiffre ; lève PairingError si le code ne correspond pas ou si le message a été modifié. */
export async function openJson<T>(code: string, message: string): Promise<T> {
  if (!message.startsWith(MAGIC)) throw new PairingError("Ce n'est pas un message de synchronisation FORDIV");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64(message.slice(MAGIC.length).trim());
  } catch {
    throw new PairingError("Message de synchronisation abîmé");
  }
  const key = await deriveKey(code);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    throw new PairingError();
  }
}

/** Requête du téléphone vers le PC (chiffrée). */
export interface LanRequest {
  protocol: number;
  deviceId: string;
  deviceName: string;
  /** Modifications du téléphone pas encore envoyées. */
  changes: Change[];
  /** Curseur : dernière modification du PC déjà reçue. */
  since: number;
}

/** Réponse du PC (chiffrée). */
export interface LanResponse {
  applied: number;
  changes: PulledChange[];
  cursor: number;
  hasMore: boolean;
  hubName: string;
  hubHlc: string | null;
}

/** Fichier d'échange (`.fordiv`) : instantané complet chiffré. */
export interface ExchangeFile {
  app: "fordiv";
  version: 1;
  deviceId: string;
  deviceName: string;
  exportedAt: string;
  changes: Change[];
}
