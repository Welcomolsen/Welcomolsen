/** Hachage des codes PIN (PBKDF2-SHA256 via WebCrypto, disponible navigateur, Android WebView et Node). */

const ITERATIONS = 120_000;

const hex = (buf: ArrayBuffer | Uint8Array) =>
  Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export function newSalt(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error("Le code PIN doit contenir 4 à 6 chiffres");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: ITERATIONS },
    key,
    256,
  );
  return hex(bits);
}

export async function verifyPin(pin: string, salt: string, expected: string): Promise<boolean> {
  if (!/^\d{4,6}$/.test(pin)) return false;
  const h = await hashPin(pin, salt);
  // comparaison à temps constant
  let diff = h.length ^ expected.length;
  for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
  return diff === 0;
}
