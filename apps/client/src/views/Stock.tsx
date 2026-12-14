import { useState } from "react";
import { MAIN_LOCATION_ID, addMonths, localDay, stockKey, type Lot, type MoveReason } from "@fordiv/shared";
import { receiveLot, recordLoss, transferStock } from "../domain/operations";
import { ExpiryPill, Field, Header, Modal, formatDateTime } from "../ui/components";
import { useAction, useApp } from "../ui/context";
import { useLocations, useLots, useProducts, useStock, variantIndex, variantName } from "../ui/data";

const REASONS: Record<MoveReason, string> = { reception: "Réception", vente: "Vente", annulation: "Annulation", transfert: "Transfert", perte: "Perte", inventaire: "Inventaire" };

export function Stock() {
  const products = useProducts();
  const locations = useLocations();
  const lots = useLots();
  const stock = useStock();
  const idx = variantIndex(products);
  const [loc, setLoc] = useState(MAIN_LOCATION_ID);
  const [modal, setModal] = useState<null | "reception" | { kind: "transfert" | "perte"; lot: Lot }>(null);

  const rows = lots
    .map((l) => ({ l, q: stock.byLot.get(stockKey(l.id, loc)) ?? 0 }))
    .filter((x) => x.q !== 0)
    .sort((a, b) => a.l.expDate.localeCompare(b.l.expDate));
  const recent = [...stock.moves].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);
  const lotById = new Map(lots.map((l) => [l.id, l]));

  return (
    <>
      <Header title="Stock & lots" sub="Quantités calculées à partir de tous les mouvements">
        <button className="btn accent" onClick={() => setModal("reception")}>+ Réception de lot</button>
      </Header>
      <div className="card">
        <div className="seg" style={{ marginBottom: 12 }}>
          {locations.map((l) => <button key={l.id} className={loc === l.id ? "on" : ""} onClick={() => setLoc(l.id)}>{l.name}</button>)}
        </div>
        {rows.length === 0 ? <div className="empty">Aucun stock ici. Utilisez « Réception de lot » pour enregistrer une production.</div> : (
          <div className="table-wrap"><table className="stack"><thead><tr><th>Produit</th><th>Lot</th><th className="right">Qté</th><th>Péremption</th><th /></tr></thead><tbody>
            {rows.map(({ l, q }) => { const x = idx.get(l.variantId); return (
              <tr key={l.id}>
                <td data-label="Produit">{x ? variantName(x.product, x.variant) : "?"}</td><td data-label="Lot">{l.code}</td>
                <td data-label="Quantité" className="right num">{q < 0 ? <span className="pill p-r" title="Stock négatif : vérifier par un inventaire">{q}</span> : q}</td>
                <td data-label="Péremption"><ExpiryPill date={l.expDate} /></td>
                <td className="right">
                  <button className="btn sm" onClick={() => setModal({ kind: "transfert", lot: l })}>Transférer</button>{" "}
                  <button className="btn sm danger" onClick={() => setModal({ kind: "perte", lot: l })}>Perte</button>
                </td>
              </tr>
            ); })}
          </tbody></table></div>
        )}
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Derniers mouvements</h2>
        {recent.length === 0 ? <div className="empty">Aucun mouvement</div> : (
          <div className="table-wrap"><table className="stack"><thead><tr><th>Date</th><th>Type</th><th>Produit</th><th>Lieu</th><th className="right">Qté</th></tr></thead><tbody>
            {recent.map((m) => { const x = idx.get(m.variantId); return (
              <tr key={m.id}><td data-label="Date">{formatDateTime(m.at)}</td><td data-label="Type">{REASONS[m.reason]}</td><td data-label="Produit">{x ? variantName(x.product, x.variant) : "?"} <span className="small muted">{lotById.get(m.lotId)?.code}</span></td>
                <td data-label="Lieu">{locations.find((l) => l.id === m.locationId)?.name}</td><td data-label="Quantité" className={`right num`} style={{ color: m.delta < 0 ? "var(--r)" : "var(--g)" }}>{m.delta > 0 ? `+${m.delta}` : m.delta}</td></tr>
            ); })}
          </tbody></table></div>
        )}
      </div>
      {modal === "reception" && <ReceptionForm onClose={() => setModal(null)} defaultLoc={loc} />}
      {modal && modal !== "reception" && <MoveForm kind={modal.kind} lot={modal.lot} from={loc} available={stock.byLot.get(stockKey(modal.lot.id, loc)) ?? 0} onClose={() => setModal(null)} />}
    </>
  );
}

function ReceptionForm({ onClose, defaultLoc }: { onClose: () => void; defaultLoc: string }) {
  const { store, user } = useApp();
  const run = useAction();
  const products = useProducts();
  const locations = useLocations();
  const options = products.flatMap((p) => p.variants.map((v) => ({ p, v })));
  const today = localDay();
  const [chosen, setVariantId] = useState("");
  // les listes arrivent de la base après le premier affichage : premier produit par défaut
  const variantId = chosen || options[0]?.v.id || "";
  const sel = options.find((o) => o.v.id === variantId);
  const [f, setF] = useState({ code: "", fabDate: today, expDate: "", qty: "", locationId: defaultLoc });

  const choose = (id: string) => {
    setVariantId(id);
    const o = options.find((x) => x.v.id === id);
    if (o) setF((x) => ({ ...x, expDate: "" }));
  };
  // péremption proposée = fabrication + durée de conservation du produit (modifiable)
  const expDate = f.expDate || (sel ? addMonths(f.fabDate, sel.p.shelfLifeMonths) : f.fabDate);
  const save = async () => {
    if (!sel) return run(() => Promise.reject(new Error("Choisissez un produit")));
    const ok = await run(() => receiveLot(store, { productId: sel.p.id, variantId, code: f.code, fabDate: f.fabDate, expDate, qty: Number(f.qty), locationId: f.locationId, userId: user.id }), "Lot enregistré");
    if (ok) onClose();
  };

  return (
    <Modal title="Réception d'un lot" onClose={onClose} actions={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Enregistrer</button></>}>
      <div className="form">
        <Field label="Produit"><select value={variantId} onChange={(e) => choose(e.target.value)}>{options.map(({ p, v }) => <option key={v.id} value={v.id}>{variantName(p, v)}</option>)}</select></Field>
        <div className="form-2">
          <Field label="N° de lot"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="ex. YAL-2612" /></Field>
          <Field label="Quantité"><input type="number" inputMode="numeric" min={1} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label="Fabrication"><input type="date" value={f.fabDate} onChange={(e) => setF({ ...f, fabDate: e.target.value, expDate: "" })} /></Field>
          <Field label="Péremption"><input type="date" value={expDate} onChange={(e) => setF({ ...f, expDate: e.target.value })} /></Field>
        </div>
        <Field label="Lieu"><select value={f.locationId} onChange={(e) => setF({ ...f, locationId: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      </div>
    </Modal>
  );
}

function MoveForm({ kind, lot, from, available, onClose }: { kind: "transfert" | "perte"; lot: Lot; from: string; available: number; onClose: () => void }) {
  const { store, user } = useApp();
  const run = useAction();
  const locations = useLocations();
  const [qty, setQty] = useState("");
  const [chosenTo, setTo] = useState("");
  const to = chosenTo || locations.find((l) => l.id !== from)?.id || "";
  const [note, setNote] = useState("");
  const save = async () => {
    const n = Number(qty);
    const ok = kind === "transfert"
      ? await run(() => transferStock(store, { lotId: lot.id, from, to, qty: n, userId: user.id }).then(() => true), "Transfert enregistré")
      : await run(() => recordLoss(store, { lotId: lot.id, locationId: from, qty: n, note, userId: user.id }).then(() => true), "Perte enregistrée");
    if (ok) onClose();
  };
  return (
    <Modal title={kind === "transfert" ? `Transférer le lot ${lot.code}` : `Perte sur le lot ${lot.code}`} onClose={onClose}
      actions={<><button className="btn" onClick={onClose}>Annuler</button><button className={`btn ${kind === "perte" ? "danger" : "primary"}`} onClick={save}>Valider</button></>}>
      <div className="form">
        <div className="small muted">Disponible ici : {available}</div>
        <Field label="Quantité"><input type="number" inputMode="numeric" min={1} max={available} value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
        {kind === "transfert" ? (
          <Field label="Vers"><select value={to} onChange={(e) => setTo(e.target.value)}>{locations.filter((l) => l.id !== from).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        ) : (
          <Field label="Motif"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Casse, périmé, échantillon…" /></Field>
        )}
      </div>
    </Modal>
  );
}
