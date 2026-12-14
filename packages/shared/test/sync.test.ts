import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION, ProtocolError, validatePush, SEED_PRODUCTS } from "../src";

describe("validatePush", () => {
  const ok = { protocol: PROTOCOL_VERSION, deviceId: "dev-1234", changes: [{ entity: "products", record: SEED_PRODUCTS[0] }] };
  it("accepte une requête valide", () => expect(validatePush(ok).changes).toHaveLength(1));
  it("rejette une entité inconnue", () =>
    expect(() => validatePush({ ...ok, changes: [{ entity: "admin", record: { id: "x", hlc: "000000000000001:00000:a" } }] })).toThrow(ProtocolError));
  it("rejette un HLC invalide", () =>
    expect(() => validatePush({ ...ok, changes: [{ entity: "clients", record: { id: "x", hlc: "n'importe quoi" } }] })).toThrow(ProtocolError));
  it("rejette une autre version de protocole", () => expect(() => validatePush({ ...ok, protocol: 99 })).toThrow(ProtocolError));
});

describe("seed", () => {
  it("a des identifiants uniques et stables", () => {
    const ids = SEED_PRODUCTS.flatMap((p) => [p.id, ...p.variants.map((v) => v.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SEED_PRODUCTS[5]!.variants[0]!.id).toBe("v-pate-d-arachide-bada-1-5-kg");
  });
});
