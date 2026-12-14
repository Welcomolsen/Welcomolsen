/**
 * Modèle de données FORDIV, commun au client (web/Android) et au serveur de synchro.
 *
 * Deux familles d'entités :
 *  - Données de référence modifiables (produits, clients, utilisateurs, lieux, lots) :
 *    conflits résolus par « dernier écrit gagne » sur l'horodatage HLC.
 *  - Journaux d'événements (mouvements de stock, ventes, paiements, dépenses) :
 *    créés une seule fois, jamais modifiés (sauf le statut d'une vente annulée).
 *    Deux appareils hors ligne ne peuvent donc pas se contredire : la synchro fait l'union.
 *    Le stock est toujours calculé à partir des mouvements, jamais stocké.
 *
 * Montants : entiers en francs CFA (XAF), aucune décimale.
 * Dates : chaînes ISO 8601 (`2026-12-14` pour un jour, `2026-12-14T09:30:00.000Z` pour un instant).
 */

/** Champs de synchronisation présents sur chaque enregistrement. */
export interface SyncMeta {
  id: string;
  /** Horodatage HLC de la dernière modification. */
  hlc: string;
  /** Suppression logique (« pierre tombale ») pour propager les effacements. */
  deleted?: boolean;
}

export type Role = "gestionnaire" | "vendeur";

export interface User extends SyncMeta {
  name: string;
  role: Role;
  /** Empreinte PBKDF2 du code PIN (hex). Le PIN n'est jamais stocké en clair. */
  pinHash: string;
  pinSalt: string;
  active: boolean;
}

export type LocationCode = "PV" | "LAB" | "DEP";

export interface Location extends SyncMeta {
  code: LocationCode;
  name: string;
}

export interface Variant {
  id: string;
  /** Format : « 250 ml », « Sachet 5 g »… */
  label: string;
  /** Prix de vente (FCFA). */
  price: number;
  /** Prix de revient (FCFA). */
  cost: number;
  barcode: string;
  /** Seuil d'alerte de stock bas au point de vente. */
  minStock: number;
}

export type Category = "Agro-alimentaire" | "Cosmétique" | "Bien-être";

export interface Product extends SyncMeta {
  name: string;
  category: Category;
  /** Durée de conservation indicative (mois), pour proposer une date de péremption. */
  shelfLifeMonths: number;
  /** Photo compressée (data URL JPEG, ~512 px). */
  photo?: string;
  active: boolean;
  variants: Variant[];
}

export interface Client extends SyncMeta {
  name: string;
  phone: string;
  note: string;
}

export interface Lot extends SyncMeta {
  productId: string;
  variantId: string;
  code: string;
  /** Date de fabrication (AAAA-MM-JJ). */
  fabDate: string;
  /** Date de péremption (AAAA-MM-JJ). */
  expDate: string;
}

export type MoveReason =
  | "reception" // entrée de production / réception
  | "vente"
  | "annulation" // annulation d'une vente (retour en stock)
  | "transfert"
  | "perte" // casse, périmé, vol…
  | "inventaire"; // ajustement après comptage

/** Mouvement de stock : un événement immuable. Le stock = somme des `delta`. */
export interface StockMove extends SyncMeta {
  lotId: string;
  variantId: string;
  locationId: string;
  /** Quantité signée : positive en entrée, négative en sortie. */
  delta: number;
  reason: MoveReason;
  /** Vente, transfert ou inventaire à l'origine du mouvement. */
  refId?: string;
  note?: string;
  at: string;
  userId: string;
}

export type PayMode = "especes" | "mobile" | "credit";

export interface SaleLine {
  productId: string;
  variantId: string;
  qty: number;
  unitPrice: number;
  /** Prix de revient au moment de la vente (pour la marge). */
  unitCost: number;
  /** Répartition FEFO de la quantité entre les lots. */
  lots: { lotId: string; qty: number }[];
}

export interface Sale extends SyncMeta {
  /** Numéro lisible, unique sans réseau : préfixe de l'appareil + compteur (ex. PV1-0042). */
  number: string;
  at: string;
  locationId: string;
  clientId: string | null;
  lines: SaleLine[];
  total: number;
  /** Montant encaissé au moment de la vente (le reste est un crédit client). */
  paid: number;
  mode: PayMode;
  status: "valide" | "annulee";
  userId: string;
}

export interface Payment extends SyncMeta {
  clientId: string;
  amount: number;
  mode: Exclude<PayMode, "credit">;
  at: string;
  userId: string;
  note?: string;
}

export interface Expense extends SyncMeta {
  label: string;
  amount: number;
  category: string;
  at: string;
  userId: string;
}

/** Table des entités synchronisées : nom d'entité → type d'enregistrement. */
export interface EntityMap {
  users: User;
  locations: Location;
  products: Product;
  clients: Client;
  lots: Lot;
  stockMoves: StockMove;
  sales: Sale;
  payments: Payment;
  expenses: Expense;
}

export type EntityName = keyof EntityMap;
export type AnyRecord = EntityMap[EntityName];

export const ENTITIES = [
  "users",
  "locations",
  "products",
  "clients",
  "lots",
  "stockMoves",
  "sales",
  "payments",
  "expenses",
] as const satisfies readonly EntityName[];

export function isEntityName(x: unknown): x is EntityName {
  return typeof x === "string" && (ENTITIES as readonly string[]).includes(x);
}

export const CATEGORIES: Category[] = ["Agro-alimentaire", "Cosmétique", "Bien-être"];
