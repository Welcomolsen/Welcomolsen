/**
 * Scénarios « vrais hors ligne » : deux appareils travaillent sans réseau,
 * puis se synchronisent via le serveur. On vérifie qu'ils convergent.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { MAIN_LOCATION_ID, SEED_PRODUCTS, clientBalance, stockByVariant } from "@fordiv/shared";
import { buildApp } from "../../server/src/app";
import { SyncStore } from "../../server/src/store";
import { Store, alive } from "../src/db/store";
import { SyncEngine } from "../src/sync/engine";
import { createSale, receiveLot, recordPayment, saveClient, saveProduct, cancelSale, login, saveUser } from "../src/domain/operations";

const TOKEN = "test-token-0123456789";
const URL = "http://sync.test";
let app: FastifyInstance;
let online = true;
let n = 0;

/** fetch simulé qui passe par le vrai serveur Fastify (sans réseau). */
const fetchVia = async (input: string, init?: RequestInit): Promise<Response> => {
  if (!online) throw new TypeError("Failed to fetch");
  const res = await app.inject({
    method: (init?.method ?? "GET") as "GET" | "POST",
    url: input.replace(URL, ""),
    headers: init?.headers as Record<string, string>,
    payload: init?.body as string | undefined,
  });
  return new Response(res.body, { status: res.statusCode, headers: { "content-type": "application/json" } });
};

async function device(t0: number) {
  let t = t0;
  const store = await Store.open(`dev-${n++}`, () => (t += 10));
  const sync = new SyncEngine(store, fetchVia);
  await sync.setConfig({ url: URL, token: TOKEN, enabled: true });
  return { store, sync };
}

const yaluhu = SEED_PRODUCTS[0]!;
const variantId = yaluhu.variants[0]!.id;
const user = "u-gestionnaire";

beforeEach(async () => {
  online = true;
  app = await buildApp({ store: new SyncStore(), token: TOKEN, corsOrigins: ["*"] });
});
afterEach(() => app.close());

describe("base locale", () => {
  it("crée le catalogue au premier lancement, sans compte par défaut ni rien en file d'envoi", async () => {
    const { store } = await device(1_000);
    expect(await store.db.products.count()).toBe(SEED_PRODUCTS.length);
    expect(await store.db.users.count()).toBe(0);
    expect(await store.pendingCount()).toBe(0);
  });

  it("la gestionnaire crée son compte et son code ; le compte se synchronise", async () => {
    const A = await device(1_000_000);
    await saveUser(A.store, { name: "Mme Gestion", role: "gestionnaire", pin: "4821", active: true });
    const u = (await A.store.db.users.toArray())[0]!;
    expect(u.pinHash).not.toContain("4821");
    expect(await login(A.store, u.id, "4821")).not.toBeNull();
    expect(await login(A.store, u.id, "1234")).toBeNull();
    await A.sync.syncNow();
    const B = await device(2_000_000);
    await B.sync.syncNow();
    expect(await login(B.store, u.id, "4821")).not.toBeNull();
  });

  it("vend en FEFO, refuse la survente et l'annulation remet le stock", async () => {
    const { store } = await device(1_000);
    await receiveLot(store, { productId: yaluhu.id, variantId, code: "A", fabDate: "2026-01-01", expDate: "2027-12-01", qty: 5, locationId: MAIN_LOCATION_ID, userId: user });
    await receiveLot(store, { productId: yaluhu.id, variantId, code: "B", fabDate: "2026-01-01", expDate: "2027-03-01", qty: 5, locationId: MAIN_LOCATION_ID, userId: user });
    const sale = await createSale(store, { userId: user, clientId: null, lines: [{ variantId, qty: 7 }], mode: "especes", today: "2026-12-14" });
    expect(sale.total).toBe(7 * yaluhu.variants[0]!.price);
    expect(sale.lines[0]!.lots.map((l) => l.qty)).toEqual([5, 2]); // lot B (périme avant) d'abord
    await expect(createSale(store, { userId: user, clientId: null, lines: [{ variantId, qty: 4 }], mode: "especes", today: "2026-12-14" })).rejects.toThrow(/insuffisant/);
    await cancelSale(store, sale.id, user);
    expect(stockByVariant(await store.db.stockMoves.toArray(), MAIN_LOCATION_ID).get(variantId)).toBe(10);
  });
});

describe("synchronisation entre deux appareils", () => {
  it("fusionne les ventes faites hors ligne sur deux appareils sans rien perdre", async () => {
    const A = await device(1_000_000);
    const B = await device(1_000_000);
    await receiveLot(A.store, { productId: yaluhu.id, variantId, code: "L1", fabDate: "2026-01-01", expDate: "2027-12-01", qty: 20, locationId: MAIN_LOCATION_ID, userId: user });
    await A.sync.syncNow();
    await B.sync.syncNow();

    online = false; // coupure réseau
    await createSale(A.store, { userId: user, clientId: null, lines: [{ variantId, qty: 3 }], mode: "especes", today: "2026-12-14" });
    await createSale(B.store, { userId: user, clientId: null, lines: [{ variantId, qty: 4 }], mode: "especes", today: "2026-12-14" });
    await expect(A.sync.syncNow()).rejects.toThrow(/injoignable/);
    expect(A.sync.getState().status).toBe("offline");
    expect(await A.store.pendingCount()).toBeGreaterThan(0);

    online = true; // retour du réseau
    await A.sync.syncNow();
    await B.sync.syncNow();
    await A.sync.syncNow();

    for (const d of [A, B]) {
      expect(stockByVariant(await d.store.db.stockMoves.toArray(), MAIN_LOCATION_ID).get(variantId)).toBe(13);
      expect(await d.store.db.sales.count()).toBe(2);
      expect(await d.store.pendingCount()).toBe(0);
    }
  });

  it("modification concurrente d'un produit : la plus récente gagne partout", async () => {
    const A = await device(1_000_000);
    const B = await device(2_000_000); // B modifie plus tard
    await saveProduct(A.store, { ...yaluhu, variants: [{ ...yaluhu.variants[0]!, price: 3200 }] });
    await saveProduct(B.store, { ...yaluhu, variants: [{ ...yaluhu.variants[0]!, price: 3500 }] });
    await A.sync.syncNow();
    await B.sync.syncNow();
    await A.sync.syncNow();
    for (const d of [A, B]) expect((await d.store.db.products.get(yaluhu.id))!.variants[0]!.price).toBe(3500);
  });

  it("crédit client et paiement saisis sur des appareils différents", async () => {
    const A = await device(1_000_000);
    const B = await device(1_500_000);
    await receiveLot(A.store, { productId: yaluhu.id, variantId, code: "L1", fabDate: "2026-01-01", expDate: "2027-12-01", qty: 20, locationId: MAIN_LOCATION_ID, userId: user });
    const c = await saveClient(A.store, { name: "Mme Ngoma", phone: "", note: "" });
    await createSale(A.store, { userId: user, clientId: c.id, lines: [{ variantId, qty: 2 }], mode: "credit", paid: 1000, today: "2026-12-14" });
    await A.sync.syncNow();
    await B.sync.syncNow();
    await recordPayment(B.store, { clientId: c.id, amount: 2000, mode: "especes", userId: user });
    await B.sync.syncNow();
    await A.sync.syncNow();
    const due = 2 * yaluhu.variants[0]!.price - 1000 - 2000;
    for (const d of [A, B]) {
      expect(clientBalance(c.id, alive(await d.store.db.sales.toArray()), alive(await d.store.db.payments.toArray()))).toBe(due);
    }
  });

  it("une modification faite pendant l'envoi n'est pas perdue", async () => {
    const store = await Store.open(`dev-${n++}`);
    const c = await saveClient(store, { name: "Avant", phone: "", note: "" });
    let edited = false;
    const sync = new SyncEngine(store, async (input, init) => {
      if (!edited && input.includes("/push")) {
        edited = true;
        await saveClient(store, { ...c, name: "Après" }); // l'utilisatrice modifie pendant l'envoi
      }
      return fetchVia(input, init);
    });
    await sync.setConfig({ url: URL, token: TOKEN, enabled: true });
    await sync.syncNow();
    expect(await store.pendingCount()).toBe(0);
    const B = await device(9_000_000);
    await B.sync.syncNow();
    expect((await B.store.db.clients.get(c.id))!.name).toBe("Après");
  });

  it("un jeton invalide est signalé sans vider la file", async () => {
    const A = await device(1_000_000);
    await A.sync.setConfig({ url: URL, token: "mauvais-jeton-0000000", enabled: true });
    await saveClient(A.store, { name: "X", phone: "", note: "" });
    await expect(A.sync.syncNow()).rejects.toThrow(/refusé/);
    expect(A.sync.getState().status).toBe("error");
    expect(await A.store.pendingCount()).toBe(1);
  });
});
