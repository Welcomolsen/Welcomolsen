/** Lectures réactives de la base locale : l'écran se met à jour seul après une écriture ou une synchro. */
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";
import { stockByLot, stockByVariant, type Product, type Variant } from "@fordiv/shared";
import { alive } from "../db/store";
import { useApp } from "./context";

export function useProducts(): Product[] {
  const { store } = useApp();
  const rows = useLiveQuery(() => store.db.products.toArray(), [store]);
  return useMemo(() => alive(rows ?? []).sort((a, b) => a.name.localeCompare(b.name, "fr")), [rows]);
}

export function useClients() {
  const { store } = useApp();
  const rows = useLiveQuery(() => store.db.clients.toArray(), [store]);
  return useMemo(() => alive(rows ?? []).sort((a, b) => a.name.localeCompare(b.name, "fr")), [rows]);
}

export function useLocations() {
  const { store } = useApp();
  const rows = useLiveQuery(() => store.db.locations.toArray(), [store]);
  return useMemo(() => {
    const order = { PV: 0, DEP: 1, LAB: 2 };
    return alive(rows ?? []).sort((a, b) => order[a.code] - order[b.code]);
  }, [rows]);
}

export function useLots() {
  const { store } = useApp();
  return alive(useLiveQuery(() => store.db.lots.toArray(), [store]) ?? []);
}

export function useStock() {
  const { store } = useApp();
  const moves = useLiveQuery(() => store.db.stockMoves.toArray(), [store]);
  return useMemo(() => {
    const m = moves ?? [];
    return { byLot: stockByLot(m), byVariant: (loc?: string) => stockByVariant(m, loc), moves: alive(m) };
  }, [moves]);
}

export function useSales() {
  const { store } = useApp();
  return alive(useLiveQuery(() => store.db.sales.orderBy("at").reverse().toArray(), [store]) ?? []);
}

export function usePayments() {
  const { store } = useApp();
  return alive(useLiveQuery(() => store.db.payments.toArray(), [store]) ?? []);
}

export function useExpenses() {
  const { store } = useApp();
  return alive(useLiveQuery(() => store.db.expenses.toArray(), [store]) ?? []);
}

export function variantIndex(products: Product[]): Map<string, { product: Product; variant: Variant }> {
  const m = new Map<string, { product: Product; variant: Variant }>();
  for (const product of products) for (const variant of product.variants) m.set(variant.id, { product, variant });
  return m;
}

export function variantName(product: Product, variant: Variant): string {
  return product.variants.length > 1 ? `${product.name} · ${variant.label}` : product.name;
}
