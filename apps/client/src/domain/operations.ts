/**
 * Opérations métier. Chacune s'exécute dans une transaction locale unique
 * (lectures + écritures), donc reste cohérente même avec plusieurs onglets ouverts.
 */

import {
  MAIN_LOCATION_ID,
  allocateFefo,
  hashPin,
  localDay,
  newSalt,
  stockByLot,
  verifyPin,
  type Client,
  type Expense,
  type Lot,
  type PayMode,
  type Payment,
  type Product,
  type Role,
  type Sale,
  type SaleLine,
  type StockMove,
  type User,
} from "@fordiv/shared";
import { alive, type Store, type Writer } from "../db/store";

const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

async function stockFor(w: Writer, variantId: string) {
  const [lots, moves] = await Promise.all([
    w.db.lots.where("variantId").equals(variantId).toArray(),
    w.db.stockMoves.where("variantId").equals(variantId).toArray(),
  ]);
  return { lots: alive(lots), stock: stockByLot(moves) };
}

// ---------------------------------------------------------------- ventes

export interface CartLine {
  variantId: string;
  qty: number;
}

export interface NewSale {
  userId: string;
  clientId: string | null;
  lines: CartLine[];
  mode: PayMode;
  /** Montant encaissé. Ignoré (= total) pour espèces / mobile. */
  paid?: number;
  locationId?: string;
  today?: string;
}

export async function createSale(store: Store, input: NewSale): Promise<Sale> {
  if (!input.lines.length) throw new Error("Le panier est vide");
  if (input.mode === "credit" && !input.clientId) throw new Error("Choisissez un client pour une vente à crédit");
  const number = await store.nextSaleNumber();
  const locationId = input.locationId ?? MAIN_LOCATION_ID;
  const today = input.today ?? localDay();
  return store.write(async (w) => {
    const products = alive(await w.db.products.toArray());
    const saleId = uuid();
    const at = nowIso();
    const lines: SaleLine[] = [];
    for (const { variantId, qty } of input.lines) {
      const product = products.find((p) => p.variants.some((v) => v.id === variantId));
      const variant = product?.variants.find((v) => v.id === variantId);
      if (!product || !variant) throw new Error("Produit introuvable");
      const { lots, stock } = await stockFor(w, variantId);
      const alloc = allocateFefo(qty, lots, stock, locationId, today);
      lines.push({ productId: product.id, variantId, qty, unitPrice: variant.price, unitCost: variant.cost, lots: alloc });
    }
    const total = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
    const paid = input.mode === "credit" ? Math.max(0, Math.min(total, Math.round(input.paid ?? 0))) : total;
    const sale = await w.put("sales", {
      id: saleId,
      number,
      at,
      locationId,
      clientId: input.clientId,
      lines,
      total,
      paid,
      mode: input.mode,
      status: "valide",
      userId: input.userId,
    });
    for (const l of lines)
      for (const a of l.lots)
        await w.put("stockMoves", {
          id: uuid(),
          lotId: a.lotId,
          variantId: l.variantId,
          locationId,
          delta: -a.qty,
          reason: "vente",
          refId: saleId,
          at,
          userId: input.userId,
        });
    return sale;
  });
}

/** Annule une vente : statut « annulée » + retour en stock des lots exacts. */
export async function cancelSale(store: Store, saleId: string, userId: string): Promise<void> {
  await store.write(async (w) => {
    const sale = await w.db.sales.get(saleId);
    if (!sale || sale.status === "annulee") return;
    await w.put("sales", { ...sale, status: "annulee" });
    const at = nowIso();
    for (const l of sale.lines)
      for (const a of l.lots)
        await w.put("stockMoves", {
          id: uuid(),
          lotId: a.lotId,
          variantId: l.variantId,
          locationId: sale.locationId,
          delta: a.qty,
          reason: "annulation",
          refId: sale.id,
          at,
          userId,
        });
  });
}

// ---------------------------------------------------------------- stock

export interface NewLot {
  productId: string;
  variantId: string;
  code: string;
  fabDate: string;
  expDate: string;
  qty: number;
  locationId: string;
  userId: string;
}

/** Entrée d'un nouveau lot (production terminée / réception). */
export async function receiveLot(store: Store, input: NewLot): Promise<Lot> {
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new Error("Quantité invalide");
  if (!input.code.trim()) throw new Error("Numéro de lot obligatoire");
  if (input.expDate < input.fabDate) throw new Error("La péremption doit être après la fabrication");
  return store.write(async (w) => {
    const lot = await w.put("lots", {
      id: uuid(),
      productId: input.productId,
      variantId: input.variantId,
      code: input.code.trim(),
      fabDate: input.fabDate,
      expDate: input.expDate,
    });
    await w.put("stockMoves", {
      id: uuid(),
      lotId: lot.id,
      variantId: input.variantId,
      locationId: input.locationId,
      delta: input.qty,
      reason: "reception",
      at: nowIso(),
      userId: input.userId,
    });
    return lot;
  });
}

async function available(w: Writer, lotId: string, locationId: string) {
  const moves = await w.db.stockMoves.where("lotId").equals(lotId).toArray();
  return alive(moves).filter((m) => m.locationId === locationId).reduce((s, m) => s + m.delta, 0);
}

export async function transferStock(
  store: Store,
  input: { lotId: string; from: string; to: string; qty: number; userId: string },
): Promise<void> {
  if (input.from === input.to) throw new Error("Choisissez deux lieux différents");
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new Error("Quantité invalide");
  await store.write(async (w) => {
    const lot = await w.db.lots.get(input.lotId);
    if (!lot) throw new Error("Lot introuvable");
    const avail = await available(w, lot.id, input.from);
    if (avail < input.qty) throw new Error(`Seulement ${avail} disponible(s) à l'origine`);
    const refId = uuid();
    const at = nowIso();
    const base = { lotId: lot.id, variantId: lot.variantId, reason: "transfert" as const, refId, at, userId: input.userId };
    await w.put("stockMoves", { ...base, id: uuid(), locationId: input.from, delta: -input.qty });
    await w.put("stockMoves", { ...base, id: uuid(), locationId: input.to, delta: input.qty });
  });
}

export async function recordLoss(
  store: Store,
  input: { lotId: string; locationId: string; qty: number; note: string; userId: string },
): Promise<StockMove> {
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new Error("Quantité invalide");
  return store.write(async (w) => {
    const lot = await w.db.lots.get(input.lotId);
    if (!lot) throw new Error("Lot introuvable");
    const avail = await available(w, lot.id, input.locationId);
    if (avail < input.qty) throw new Error(`Seulement ${avail} en stock à cet endroit`);
    return w.put("stockMoves", {
      id: uuid(),
      lotId: lot.id,
      variantId: lot.variantId,
      locationId: input.locationId,
      delta: -input.qty,
      reason: "perte",
      note: input.note,
      at: nowIso(),
      userId: input.userId,
    });
  });
}

// ---------------------------------------------------------------- référentiel

export async function saveProduct(store: Store, product: Omit<Product, "hlc"> & { hlc?: string }): Promise<Product> {
  if (!product.name.trim()) throw new Error("Nom du produit obligatoire");
  if (!product.variants.length) throw new Error("Au moins un format est nécessaire");
  for (const v of product.variants) {
    if (!v.label.trim()) throw new Error("Chaque format doit avoir un nom");
    if (!Number.isInteger(v.price) || v.price < 0 || !Number.isInteger(v.cost) || v.cost < 0) throw new Error("Prix invalides");
  }
  return store.write((w) => w.put("products", { ...product, name: product.name.trim() }));
}

export async function saveClient(store: Store, client: Omit<Client, "hlc" | "id"> & { id?: string }): Promise<Client> {
  if (!client.name.trim()) throw new Error("Nom du client obligatoire");
  return store.write((w) => w.put("clients", { ...client, id: client.id ?? uuid(), name: client.name.trim() }));
}

export async function recordPayment(
  store: Store,
  input: { clientId: string; amount: number; mode: Payment["mode"]; userId: string; note?: string },
): Promise<Payment> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new Error("Montant invalide");
  return store.write((w) => w.put("payments", { id: uuid(), ...input, at: nowIso() }));
}

export async function recordExpense(
  store: Store,
  input: { label: string; amount: number; category: string; userId: string },
): Promise<Expense> {
  if (!input.label.trim()) throw new Error("Libellé obligatoire");
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new Error("Montant invalide");
  return store.write((w) => w.put("expenses", { id: uuid(), ...input, at: nowIso() }));
}

// ---------------------------------------------------------------- comptes

export async function login(store: Store, userId: string, pin: string): Promise<User | null> {
  const user = await store.db.users.get(userId);
  if (!user || user.deleted || !user.active) return null;
  return (await verifyPin(pin, user.pinSalt, user.pinHash)) ? user : null;
}

export async function setUserPin(store: Store, userId: string, pin: string): Promise<void> {
  const pinSalt = newSalt();
  const pinHash = await hashPin(pin, pinSalt); // hors transaction (WebCrypto)
  await store.write(async (w) => {
    const user = await w.db.users.get(userId);
    if (!user) throw new Error("Utilisateur introuvable");
    await w.put("users", { ...user, pinSalt, pinHash });
  });
}

export async function saveUser(store: Store, input: { id?: string; name: string; role: Role; pin?: string; active: boolean }): Promise<void> {
  const creds = input.pin ? { pinSalt: newSalt() } : null;
  const pinHash = creds && input.pin ? await hashPin(input.pin, creds.pinSalt) : null;
  await store.write(async (w) => {
    const existing = input.id ? await w.db.users.get(input.id) : undefined;
    if (!existing && !pinHash) throw new Error("Un code PIN est nécessaire pour un nouveau compte");
    await w.put("users", {
      id: existing?.id ?? uuid(),
      name: input.name.trim(),
      role: input.role,
      active: input.active,
      pinSalt: creds?.pinSalt ?? existing!.pinSalt,
      pinHash: pinHash ?? existing!.pinHash,
    });
  });
}
