/**
 * Scénarios « vrais hors ligne », principe GS Envol : le PC est le poste principal,
 * les téléphones s'y synchronisent par le Wi-Fi local (ici simulé), échanges chiffrés.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MAIN_LOCATION_ID, SEED_PRODUCTS, clientBalance, newPairingCode, stockByVariant } from "@fordiv/shared";
import { Store, alive } from "../src/db/store";
import { SyncEngine } from "../src/sync/engine";
import { handleLanRequest } from "../src/sync/hub";
import { cancelSale, createSale, login, receiveLot, recordPayment, saveClient, saveProduct, saveUser } from "../src/domain/operations";

let n = 0;
let wifi = true;
let code = "";
let pc: { store: Store; sync: SyncEngine };

/** Wi-Fi simulé : les requêtes du téléphone arrivent au PC principal. */
const viaWifi = async (url: string, init?: RequestInit): Promise<Response> => {
  if (!wifi) throw new TypeError("Failed to fetch");
  if (url.endsWith("/fordiv/hello")) return new Response(JSON.stringify({ app: "fordiv", name: "PC boutique" }));
  const r = await handleLanRequest(pc.sync, String(init?.body ?? ""));
  return new Response(r.body, { status: r.status });
};

async function device(t0: number, role: "hub" | "client", deviceCode = code) {
  let t = t0;
  const store = await Store.open(`dev-${n++}`, () => (t += 10));
  const sync = new SyncEngine(store, viaWifi);
  await sync.setConfig({ role, code: deviceCode, pcAddress: "192.168.1.20", deviceName: role === "hub" ? "PC boutique" : `Téléphone ${n}` });
  return { store, sync };
}

const yaluhu = SEED_PRODUCTS[0]!;
const variantId = yaluhu.variants[0]!.id;
const user = "u-test";
const lot = (store: Store, qty = 20) =>
  receiveLot(store, { productId: yaluhu.id, variantId, code: "L1", fabDate: "2026-01-01", expDate: "2027-12-01", qty, locationId: MAIN_LOCATION_ID, userId: user });
const pvStock = async (s: Store) => stockByVariant(await s.db.stockMoves.toArray(), MAIN_LOCATION_ID).get(variantId) ?? 0;

beforeEach(async () => {
  wifi = true;
  code = newPairingCode();
  pc = await device(1_000_000, "hub");
});

describe("base locale", () => {
  it("crée le catalogue au premier lancement, sans compte par défaut", async () => {
    const s = await Store.open(`dev-${n++}`);
    expect(await s.db.products.count()).toBe(SEED_PRODUCTS.length);
    expect(await s.db.users.count()).toBe(0);
    expect(await s.pendingCount()).toBe(0);
  });

  it("vend en FEFO, refuse la survente et l'annulation remet le stock", async () => {
    const { store } = await device(1_000, "client");
    await receiveLot(store, { productId: yaluhu.id, variantId, code: "A", fabDate: "2026-01-01", expDate: "2027-12-01", qty: 5, locationId: MAIN_LOCATION_ID, userId: user });
    await receiveLot(store, { productId: yaluhu.id, variantId, code: "B", fabDate: "2026-01-01", expDate: "2027-03-01", qty: 5, locationId: MAIN_LOCATION_ID, userId: user });
    const sale = await createSale(store, { userId: user, clientId: null, lines: [{ variantId, qty: 7 }], mode: "especes", today: "2026-12-14" });
    expect(sale.lines[0]!.lots.map((l) => l.qty)).toEqual([5, 2]);
    await expect(createSale(store, { userId: user, clientId: null, lines: [{ variantId, qty: 4 }], mode: "especes", today: "2026-12-14" })).rejects.toThrow(/insuffisant/);
    await cancelSale(store, sale.id, user);
    expect(await pvStock(store)).toBe(10);
  });
});

describe("synchronisation Wi-Fi avec le PC principal", () => {
  it("compte créé sur le PC, récupéré par le téléphone (code secret jamais en clair)", async () => {
    await saveUser(pc.store, { name: "Mme Gestion", role: "gestionnaire", pin: "4821", active: true });
    const u = (await pc.store.db.users.toArray())[0]!;
    expect(u.pinHash).not.toContain("4821");
    const tel = await device(2_000_000, "client");
    await tel.sync.syncNow();
    expect(await login(tel.store, u.id, "4821")).not.toBeNull();
    expect(await login(tel.store, u.id, "1234")).toBeNull();
  });

  it("ventes hors ligne sur le PC et sur deux téléphones : rien n'est perdu", async () => {
    await lot(pc.store, 20);
    const t1 = await device(1_000_000, "client");
    const t2 = await device(1_000_000, "client");
    await t1.sync.syncNow();
    await t2.sync.syncNow();
    expect(await pvStock(t1.store)).toBe(20);

    wifi = false;
    await createSale(pc.store, { userId: user, clientId: null, lines: [{ variantId, qty: 1 }], mode: "especes", today: "2026-12-14" });
    await createSale(t1.store, { userId: user, clientId: null, lines: [{ variantId, qty: 3 }], mode: "especes", today: "2026-12-14" });
    await createSale(t2.store, { userId: user, clientId: null, lines: [{ variantId, qty: 4 }], mode: "especes", today: "2026-12-14" });
    await expect(t1.sync.syncNow()).rejects.toThrow(/PC introuvable/);
    expect(t1.sync.getState().status).toBe("offline");
    expect(await t1.store.pendingCount()).toBeGreaterThan(0);

    wifi = true;
    await t1.sync.syncNow();
    await t2.sync.syncNow();
    await t1.sync.syncNow();
    for (const d of [pc, t1, t2]) {
      expect(await pvStock(d.store)).toBe(12);
      expect(await d.store.db.sales.count()).toBe(3);
    }
    expect(await t1.store.pendingCount()).toBe(0);
  });

  it("modification concurrente d'un prix : la plus récente gagne partout", async () => {
    const tel = await device(2_000_000, "client"); // le téléphone modifie plus tard
    await saveProduct(pc.store, { ...yaluhu, variants: [{ ...yaluhu.variants[0]!, price: 3200 }] });
    await saveProduct(tel.store, { ...yaluhu, variants: [{ ...yaluhu.variants[0]!, price: 3500 }] });
    await tel.sync.syncNow();
    for (const d of [pc, tel]) expect((await d.store.db.products.get(yaluhu.id))!.variants[0]!.price).toBe(3500);
  });

  it("crédit saisi sur le PC, paiement encaissé sur le téléphone", async () => {
    await lot(pc.store);
    const c = await saveClient(pc.store, { name: "Mme Ngoma", phone: "", note: "" });
    await createSale(pc.store, { userId: user, clientId: c.id, lines: [{ variantId, qty: 2 }], mode: "credit", paid: 1000, today: "2026-12-14" });
    const tel = await device(1_500_000, "client");
    await tel.sync.syncNow();
    await recordPayment(tel.store, { clientId: c.id, amount: 2000, mode: "especes", userId: user });
    await tel.sync.syncNow();
    const due = 2 * yaluhu.variants[0]!.price - 3000;
    for (const d of [pc, tel]) expect(clientBalance(c.id, alive(await d.store.db.sales.toArray()), alive(await d.store.db.payments.toArray()))).toBe(due);
  });

  it("un téléphone avec un autre code est refusé et garde ses modifications", async () => {
    const tel = await device(1_000_000, "client", newPairingCode());
    await saveClient(tel.store, { name: "X", phone: "", note: "" });
    await expect(tel.sync.syncNow()).rejects.toThrow(/code d'association/);
    expect(tel.sync.getState().status).toBe("error");
    expect(await tel.store.pendingCount()).toBe(1);
    expect(await pc.store.db.clients.count()).toBe(1); // client comptoir seulement
  });

  it("une modification faite pendant l'échange n'est pas perdue", async () => {
    const store = await Store.open(`dev-${n++}`);
    const c = await saveClient(store, { name: "Avant", phone: "", note: "" });
    let edited = false;
    const sync = new SyncEngine(store, async (url, init) => {
      if (!edited) {
        edited = true;
        await saveClient(store, { ...c, name: "Après" });
      }
      return viaWifi(url, init);
    });
    await sync.setConfig({ role: "client", code, pcAddress: "192.168.1.20", deviceName: "Tel" });
    await sync.syncNow();
    expect(await store.pendingCount()).toBe(0);
    expect((await pc.store.db.clients.get(c.id))!.name).toBe("Après");
  });

  it("le PC principal n'accumule pas de file d'envoi", async () => {
    await saveClient(pc.store, { name: "Y", phone: "", note: "" });
    expect(await pc.store.pendingCount()).toBe(0);
  });
});

describe("fichier d'échange chiffré", () => {
  it("transfère toutes les données d'un appareil à l'autre", async () => {
    await lot(pc.store, 9);
    await saveClient(pc.store, { name: "Mme Loubaki", phone: "", note: "" });
    const file = await pc.sync.exportExchangeFile();
    expect(file).not.toContain("Loubaki");
    const tel = await device(3_000_000, "client");
    const r = await tel.sync.importExchangeFile(file);
    expect(r.applied).toBeGreaterThan(0);
    expect(await pvStock(tel.store)).toBe(9);
    const other = await device(3_000_000, "client", newPairingCode());
    await expect(other.sync.importExchangeFile(file)).rejects.toThrow();
  });
});
