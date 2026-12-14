/**
 * Données initiales créées au premier lancement de chaque appareil.
 *
 * Les identifiants sont FIXES et l'horodatage est HLC_ZERO : deux appareils qui
 * démarrent hors ligne créent exactement les mêmes enregistrements, donc aucun
 * doublon après synchronisation. Toute modification ultérieure (prix, photo…)
 * a un HLC plus récent et l'emporte partout.
 *
 * Les prix sont indicatifs : la gestionnaire les ajuste dans « Produits ».
 */

import { HLC_ZERO } from "./hlc";
import type { Category, Location, Product, User } from "./model";

export const SEED_LOCATIONS: Location[] = [
  { id: "loc-pv", hlc: HLC_ZERO, code: "PV", name: "Point de vente" },
  { id: "loc-lab", hlc: HLC_ZERO, code: "LAB", name: "Labo" },
  { id: "loc-dep", hlc: HLC_ZERO, code: "DEP", name: "Dépôt" },
];

export const MAIN_LOCATION_ID = "loc-pv";

/** Utilisateurs par défaut. PIN 1234 (gestionnaire) et 0000 (vendeur), à changer après installation. */
export const SEED_USERS: { id: string; name: string; role: User["role"]; pin: string; salt: string }[] = [
  { id: "u-gestionnaire", name: "Gestionnaire", role: "gestionnaire", pin: "1234", salt: "fordiv-seed-gestionnaire" },
  { id: "u-vendeur", name: "Vendeur", role: "vendeur", pin: "0000", salt: "fordiv-seed-vendeur" },
];

type V = [label: string, price: number, cost: number, barcode?: string];

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function P(name: string, category: Category, shelfLifeMonths: number, variants: V[]): Product {
  const pid = `p-${slug(name)}`;
  return {
    id: pid,
    hlc: HLC_ZERO,
    name,
    category,
    shelfLifeMonths,
    active: true,
    variants: variants.map(([label, price, cost, barcode]) => ({
      id: `v-${slug(name)}-${slug(label)}`,
      label,
      price,
      cost,
      barcode: barcode ?? "",
      minStock: 10,
    })),
  };
}

export const SEED_PRODUCTS: Product[] = [
  P("Yaluhu+ jus 100% naturel", "Bien-être", 23, [["250 ml", 3000, 1400]]),
  P("Yaluhu+ en poudre", "Bien-être", 24, [["Flacon", 3500, 1500]]),
  P("NAZA booster", "Bien-être", 24, [["Sachet 5 g", 1500, 500]]),
  P("Thé Camellia", "Bien-être", 18, [["Sachet", 2000, 800]]),
  P("Détox", "Bien-être", 12, [["Sachet", 2500, 900]]),
  P("Pâte d'arachide BADA", "Agro-alimentaire", 18, [["1,5 kg", 4500, 2800], ["Petit format", 2000, 1200]]),
  P("Piment en poudre", "Agro-alimentaire", 24, [["Pot", 1500, 600]]),
  P("Piment concentré", "Agro-alimentaire", 18, [["Bocal", 2000, 900]]),
  P("Miel pur", "Agro-alimentaire", 24, [["Bouteille", 5000, 3000]]),
  P("Chips de banane", "Agro-alimentaire", 6, [["1 kg", 3000, 1600]]),
  P("Tangawis sirop de gingembre", "Agro-alimentaire", 12, [["Bouteille", 2500, 1100]]),
  P("Kitoko huile anti-chute", "Cosmétique", 24, [["Flacon", 4000, 1800]]),
  P("Savon Kitoko", "Cosmétique", 24, [["Pain", 1000, 400]]),
  P("Ovhè crème", "Cosmétique", 18, [["Pot", 3500, 1500], ["Lait 250 ml", 4500, 2000]]),
  P("Crème de gommage", "Cosmétique", 18, [["Pot", 3000, 1200]]),
  P("Kimia eau de parfum", "Cosmétique", 36, [["Spray", 5000, 2000]]),
  P("Bokoko eau de parfum", "Cosmétique", 36, [["Spray", 5000, 2000]]),
  P("Linga eau de parfum", "Cosmétique", 36, [["Spray", 4000, 1700]]),
];

export const COUNTER_CLIENT_ID = "c-comptoir";
