import { MAIN_LOCATION_ID, clientBalance, daysUntil, fcfa, localDay } from "@fordiv/shared";
import { ExpiryPill, Header, formatDateTime } from "../ui/components";
import { useClients, useLots, usePayments, useProducts, useSales, useStock, variantIndex, variantName } from "../ui/data";

export function Dashboard({ go }: { go: (v: string) => void }) {
  const products = useProducts();
  const sales = useSales();
  const payments = usePayments();
  const clients = useClients();
  const lots = useLots();
  const stock = useStock();
  const today = localDay();
  const idx = variantIndex(products);

  const todaySales = sales.filter((s) => s.status === "valide" && localDay(new Date(s.at)) === today);
  const caToday = todaySales.reduce((a, s) => a + s.total, 0);
  const cashToday = todaySales.reduce((a, s) => a + s.paid, 0);
  const debts = clients.map((c) => ({ c, d: clientBalance(c.id, sales, payments) })).filter((x) => x.d > 0);
  const pvStock = stock.byVariant(MAIN_LOCATION_ID);
  const low = products.flatMap((p) => p.variants.filter((v) => (pvStock.get(v.id) ?? 0) < v.minStock).map((v) => ({ p, v, q: pvStock.get(v.id) ?? 0 })));
  const expiring = lots
    .map((l) => ({ l, q: [...stock.byLot.entries()].filter(([k]) => k.startsWith(`${l.id}@`)).reduce((a, [, n]) => a + n, 0) }))
    .filter((x) => x.q > 0 && daysUntil(x.l.expDate, today) <= 60)
    .sort((a, b) => a.l.expDate.localeCompare(b.l.expDate));

  return (
    <>
      <Header title="Tableau de bord" sub={new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}>
        <button className="btn accent" onClick={() => go("vente")}>+ Nouvelle vente</button>
      </Header>
      <div className="grid tiles" style={{ marginBottom: 14 }}>
        <div className="card tile"><div className="label">Ventes du jour</div><div className="value num">{fcfa(caToday)}</div><div className="small muted">{todaySales.length} vente(s)</div></div>
        <div className="card tile"><div className="label">Encaissé aujourd'hui</div><div className="value num">{fcfa(cashToday)}</div></div>
        <div className="card tile"><div className="label">Crédits clients</div><div className="value num">{fcfa(debts.reduce((a, x) => a + x.d, 0))}</div><div className="small muted">{debts.length} client(s)</div></div>
        <div className="card tile"><div className="label">Alertes</div><div className="value">{low.length + expiring.length}</div><div className="small muted">{low.length} stock bas · {expiring.length} lot(s) à surveiller</div></div>
      </div>
      <div className="grid cols-2">
        <div className="card">
          <h2>Péremptions (60 jours)</h2>
          {expiring.length === 0 ? <div className="empty">Aucun lot proche de la péremption</div> : (
            <div className="table-wrap"><table className="stack"><thead><tr><th>Produit</th><th>Lot</th><th className="right">Qté</th><th>Péremption</th></tr></thead><tbody>
              {expiring.slice(0, 8).map(({ l, q }) => { const x = idx.get(l.variantId); return (
                <tr key={l.id}><td data-label="Produit">{x ? variantName(x.product, x.variant) : "?"}</td><td data-label="Lot">{l.code}</td><td data-label="Quantité" className="right num">{q}</td><td data-label="Péremption"><ExpiryPill date={l.expDate} /></td></tr>
              ); })}
            </tbody></table></div>
          )}
        </div>
        <div className="card">
          <h2>Stock bas au point de vente</h2>
          {low.length === 0 ? <div className="empty">Rien à signaler</div> : low.slice(0, 8).map(({ p, v, q }) => (
            <div key={v.id} className="list-item"><div className="grow">{variantName(p, v)}</div><span className={`pill ${q <= 0 ? "p-r" : "p-y"}`}>{q}</span></div>
          ))}
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Dernières ventes</h2>
        {sales.length === 0 ? <div className="empty">Aucune vente pour l'instant</div> : (
          <div className="table-wrap"><table className="stack"><thead><tr><th>N°</th><th>Date</th><th>Client</th><th className="right">Total</th><th>Paiement</th></tr></thead><tbody>
            {sales.slice(0, 8).map((s) => (
              <tr key={s.id}><td data-label="N°">{s.number}</td><td data-label="Date">{formatDateTime(s.at)}</td><td data-label="Client">{clients.find((c) => c.id === s.clientId)?.name ?? "Comptoir"}</td>
                <td data-label="Total" className="right num">{fcfa(s.total)}</td>
                <td data-label="Paiement">{s.status === "annulee" ? <span className="pill p-m">Annulée</span> : s.mode === "credit" ? <span className="pill p-y">Crédit</span> : <span className="pill p-g">{s.mode === "mobile" ? "Mobile money" : "Espèces"}</span>}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </div>
    </>
  );
}
