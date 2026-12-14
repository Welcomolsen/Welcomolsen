import { describe, expect, it } from "vitest";
import { type Lot, type StockMove, allocateFefo, clientBalance, expiryLevel, fcfa, InsufficientStockError, stockByLot } from "../src";

const lot = (id: string, expDate: string): Lot => ({ id, hlc: "x", productId: "p", variantId: "v", code: id, fabDate: "2026-01-01", expDate });
const mv = (lotId: string, delta: number, locationId = "pv"): StockMove => ({
  id: `${lotId}${delta}${Math.random()}`, hlc: "x", lotId, variantId: "v", locationId, delta, reason: "reception", at: "", userId: "u",
});

describe("stock & FEFO", () => {
  const today = "2026-12-14";
  const lots = [lot("L2", "2027-06-01"), lot("L1", "2027-01-10"), lot("OLD", "2026-12-01")];
  const stock = stockByLot([mv("L1", 5), mv("L2", 10), mv("OLD", 50), mv("L1", -2), mv("L2", 7, "dep")]);

  it("calcule le stock par lot et par lieu", () => {
    expect(stock.get("L1@pv")).toBe(3);
    expect(stock.get("L2@dep")).toBe(7);
  });

  it("sort d'abord le lot qui périme le plus tôt et ignore les lots périmés", () => {
    expect(allocateFefo(5, lots, stock, "pv", today)).toEqual([{ lotId: "L1", qty: 3 }, { lotId: "L2", qty: 2 }]);
  });

  it("refuse si le stock vendable est insuffisant", () => {
    expect(() => allocateFefo(20, lots, stock, "pv", today)).toThrow(InsufficientStockError);
  });

  it("niveaux de péremption", () => {
    expect(expiryLevel("2026-12-13", today)).toBe("perime");
    expect(expiryLevel("2027-01-10", today)).toBe("urgent");
    expect(expiryLevel("2027-02-01", today)).toBe("bientot");
    expect(expiryLevel("2027-06-01", today)).toBe("ok");
  });

  it("solde client = crédits − paiements, ventes annulées exclues", () => {
    const base = { hlc: "x", number: "", at: "", locationId: "pv", lines: [], mode: "credit" as const, userId: "u" };
    const sales = [
      { ...base, id: "s1", clientId: "c", total: 10000, paid: 2000, status: "valide" as const },
      { ...base, id: "s2", clientId: "c", total: 5000, paid: 0, status: "annulee" as const },
    ];
    const payments = [{ id: "p", hlc: "x", clientId: "c", amount: 3000, mode: "especes" as const, at: "", userId: "u" }];
    expect(clientBalance("c", sales, payments)).toBe(5000);
  });

  it("formate les montants", () => {
    expect(fcfa(12500)).toBe("12 500 FCFA");
  });
});
