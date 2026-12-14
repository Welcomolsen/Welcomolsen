import { useMemo, useState } from "react";
import { COUNTER_CLIENT_ID, MAIN_LOCATION_ID, fcfa, localDay, stockKey, type PayMode, type Sale as SaleRec } from "@fordiv/shared";
import { createSale } from "../domain/operations";
import { Header, Modal, Thumb } from "../ui/components";
import { useAction, useApp } from "../ui/context";
import { useClients, useLots, useProducts, useStock, variantIndex, variantName } from "../ui/data";

export function Sale() {
  const { store, user } = useApp();
  const run = useAction();
  const products = useProducts().filter((p) => p.active);
  const clients = useClients();
  const lots = useLots();
  const stock = useStock();
  const idx = variantIndex(products);
  const today = localDay();

  const [q, setQ] = useState("");
  const [cart, setCart] = useState<{ variantId: string; qty: number }[]>([]);
  const [clientId, setClientId] = useState(COUNTER_CLIENT_ID);
  const [mode, setMode] = useState<PayMode>("especes");
  const [paid, setPaid] = useState("");
  const [receipt, setReceipt] = useState<SaleRec | null>(null);

  /** Stock vendable (lots non périmés) au point de vente, par variante. */
  const sellable = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lots) {
      if (l.expDate < today) continue;
      const n = stock.byLot.get(stockKey(l.id, MAIN_LOCATION_ID)) ?? 0;
      if (n > 0) m.set(l.variantId, (m.get(l.variantId) ?? 0) + n);
    }
    return m;
  }, [lots, stock, today]);

  const needle = q.trim().toLowerCase();
  const tiles = products.flatMap((p) => p.variants.map((v) => ({ p, v }))).filter(({ p, v }) => !needle || p.name.toLowerCase().includes(needle) || v.label.toLowerCase().includes(needle) || v.barcode === needle);

  const add = (variantId: string, delta = 1) => {
    setCart((c) => {
      const max = sellable.get(variantId) ?? 0;
      const cur = c.find((l) => l.variantId === variantId);
      const qty = Math.min(max, (cur?.qty ?? 0) + delta);
      if (!cur) return qty > 0 ? [...c, { variantId, qty }] : c;
      return qty > 0 ? c.map((l) => (l.variantId === variantId ? { ...l, qty } : l)) : c.filter((l) => l.variantId !== variantId);
    });
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const hit = products.flatMap((p) => p.variants).find((v) => v.barcode && v.barcode === q.trim());
    if (hit) { add(hit.id); setQ(""); }
  };

  const total = cart.reduce((a, l) => a + l.qty * (idx.get(l.variantId)?.variant.price ?? 0), 0);
  const isCredit = mode === "credit";
  const creditBlocked = isCredit && clientId === COUNTER_CLIENT_ID;

  const validate = async () => {
    const sale = await run(() =>
      createSale(store, { userId: user.id, clientId, lines: cart, mode, paid: isCredit ? Number(paid || 0) : undefined }),
    );
    if (sale) {
      setReceipt(sale);
      setCart([]); setPaid(""); setMode("especes"); setClientId(COUNTER_CLIENT_ID);
    }
  };

  return (
    <>
      <Header title="Nouvelle vente" sub="Le stock est déduit lot par lot (premier périmé, premier sorti)" />
      <div className="grid cols-2">
        <div className="card">
          <input placeholder="Rechercher ou scanner un code-barres…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} autoFocus style={{ marginBottom: 12 }} />
          <div className="products-grid">
            {tiles.map(({ p, v }) => {
              const n = sellable.get(v.id) ?? 0;
              return (
                <button key={v.id} className={`product-card${n <= 0 ? " out" : ""}`} disabled={n <= 0} onClick={() => add(v.id)}>
                  <Thumb product={p} />
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{variantName(p, v)}</div>
                  <div className="row"><span className="grow num">{fcfa(v.price)}</span><span className={`pill ${n <= 0 ? "p-r" : n < v.minStock ? "p-y" : "p-g"}`}>{n}</span></div>
                </button>
              );
            })}
          </div>
          {tiles.length === 0 && <div className="empty">Aucun produit trouvé</div>}
        </div>
        <div className="card" style={{ alignSelf: "start" }} id="panier">
          <h2>Panier</h2>
          {cart.length === 0 ? <div className="empty">Touchez un produit pour l'ajouter</div> : cart.map((l) => {
            const x = idx.get(l.variantId)!;
            return (
              <div key={l.variantId} className="list-item">
                <div className="grow"><div>{variantName(x.product, x.variant)}</div><div className="small muted num">{fcfa(x.variant.price)}</div></div>
                <div className="qty"><button onClick={() => add(l.variantId, -1)} aria-label="Moins">−</button><span className="num">{l.qty}</span><button onClick={() => add(l.variantId, 1)} aria-label="Plus">+</button></div>
                <div className="num right" style={{ minWidth: 90 }}>{fcfa(l.qty * x.variant.price)}</div>
              </div>
            );
          })}
          <div className="row" style={{ margin: "14px 0", fontSize: 20, fontWeight: 700 }}><span className="grow">Total</span><span className="num">{fcfa(total)}</span></div>
          <div className="form">
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Client">
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <div className="seg" role="radiogroup" aria-label="Paiement">
              {([["especes", "Espèces"], ["mobile", "Mobile money"], ["credit", "Crédit"]] as const).map(([k, label]) => (
                <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{label}</button>
              ))}
            </div>
            {isCredit && (
              <input type="number" inputMode="numeric" min={0} placeholder="Acompte versé (FCFA), facultatif" value={paid} onChange={(e) => setPaid(e.target.value)} />
            )}
            {creditBlocked && <div className="small" style={{ color: "var(--r)" }}>Choisissez un client nommé pour une vente à crédit.</div>}
            <button className="btn primary block" disabled={!cart.length || creditBlocked} onClick={validate} style={{ height: 48 }}>Valider la vente</button>
          </div>
        </div>
      </div>
      {cart.length > 0 && (
        <div className="cart-bar">
          <span className="grow">{cart.reduce((a, l) => a + l.qty, 0)} article(s) · <b className="num">{fcfa(total)}</b></span>
          <button className="btn sm accent" onClick={() => document.getElementById("panier")?.scrollIntoView({ behavior: "smooth" })}>Voir le panier</button>
        </div>
      )}
      {receipt && <Receipt sale={receipt} onClose={() => setReceipt(null)} />}
    </>
  );
}

function Receipt({ sale, onClose }: { sale: SaleRec; onClose: () => void }) {
  const products = useProducts();
  const clients = useClients();
  const idx = variantIndex(products);
  const client = clients.find((c) => c.id === sale.clientId);
  const lines = sale.lines.map((l) => { const x = idx.get(l.variantId); return `${l.qty} × ${x ? variantName(x.product, x.variant) : "?"} — ${fcfa(l.qty * l.unitPrice)}`; });
  const text = [`FORDIV — Reçu ${sale.number}`, new Date(sale.at).toLocaleString("fr-FR"), ...lines, `Total : ${fcfa(sale.total)}`, sale.mode === "credit" ? `Payé : ${fcfa(sale.paid)} · Reste : ${fcfa(sale.total - sale.paid)}` : "", "Merci pour votre confiance !"].filter(Boolean).join("\n");
  const phone = client?.phone.replace(/\D/g, "");
  return (
    <Modal title={`Vente ${sale.number} enregistrée`} onClose={onClose} actions={<>
      {phone && <a className="btn" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Envoyer par WhatsApp</a>}
      <button className="btn primary" onClick={onClose}>Nouvelle vente</button>
    </>}>
      <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0, background: "var(--gl)", padding: 12, borderRadius: 10 }}>{text}</pre>
    </Modal>
  );
}
