import { useState } from "react";
import { CATEGORIES, fcfa, type Product, type Variant } from "@fordiv/shared";
import { saveProduct } from "../domain/operations";
import { Field, Header, Modal, Thumb, compressPhoto } from "../ui/components";
import { useAction, useApp } from "../ui/context";
import { useProducts, useStock } from "../ui/data";

const newVariant = (): Variant => ({ id: crypto.randomUUID(), label: "", price: 0, cost: 0, barcode: "", minStock: 10 });

export function Products() {
  const products = useProducts();
  const stock = useStock();
  const all = stock.byVariant();
  const [cat, setCat] = useState<string>("Tous");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const list = products.filter((p) => (cat === "Tous" || p.category === cat) && p.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <Header title="Produits" sub={`${products.length} produits au catalogue`}>
        <button className="btn accent" onClick={() => setEditing("new")}>+ Nouveau produit</button>
      </Header>
      <div className="card">
        <div className="row wrap" style={{ marginBottom: 10 }}>
          <input className="grow" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
          <div className="seg">{["Tous", ...CATEGORIES].map((c) => <button key={c} className={cat === c ? "on" : ""} onClick={() => setCat(c)}>{c}</button>)}</div>
        </div>
        {list.map((p) => (
          <div key={p.id} className="list-item" role="button" tabIndex={0} onClick={() => setEditing(p)} onKeyDown={(e) => e.key === "Enter" && setEditing(p)} style={{ cursor: "pointer" }}>
            <Thumb product={p} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{p.name} {!p.active && <span className="pill p-m">Inactif</span>}</div>
              <div className="small muted">{p.category} · {p.variants.map((v) => `${v.label} ${fcfa(v.price)}`).join(" · ")}</div>
            </div>
            <span className="pill p-g num">{p.variants.reduce((a, v) => a + (all.get(v.id) ?? 0), 0)} en stock</span>
          </div>
        ))}
        {list.length === 0 && <div className="empty">Aucun produit</div>}
      </div>
      {editing && <ProductEditor product={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ProductEditor({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const { store, isManager } = useApp();
  const run = useAction();
  const [p, setP] = useState<Omit<Product, "hlc">>(
    product ?? { id: crypto.randomUUID(), name: "", category: "Bien-être", shelfLifeMonths: 12, active: true, variants: [newVariant()] },
  );
  const setV = (i: number, patch: Partial<Variant>) => setP((x) => ({ ...x, variants: x.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));
  const int = (s: string) => Math.max(0, Math.round(Number(s) || 0));

  const pickPhoto = async (f?: File) => {
    if (!f) return;
    const photo = await run(() => compressPhoto(f));
    if (photo) setP((x) => ({ ...x, photo }));
  };

  const save = async () => {
    if (await run(() => saveProduct(store, p), "Produit enregistré")) onClose();
  };

  return (
    <Modal title={product ? "Modifier le produit" : "Nouveau produit"} onClose={onClose} actions={<>
      <button className="btn" onClick={onClose}>Annuler</button>
      {isManager && <button className="btn primary" onClick={save}>Enregistrer</button>}
    </>}>
      <div className="form">
        <div className="row photo-row">
          <Thumb product={p} large />
          <div className="form grow">
            <label className="btn">📷 Prendre une photo
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => pickPhoto(e.target.files?.[0])} />
            </label>
            <label className="btn">🖼️ Choisir dans la galerie
              <input type="file" accept="image/*" hidden onChange={(e) => pickPhoto(e.target.files?.[0])} />
            </label>
            {p.photo && <button className="btn danger" onClick={() => setP((x) => ({ ...x, photo: undefined }))}>Retirer la photo</button>}
          </div>
        </div>
        <Field label="Nom"><input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <div className="form-2">
          <Field label="Catégorie">
            <select value={p.category} onChange={(e) => setP({ ...p, category: e.target.value as Product["category"] })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          <Field label="Conservation (mois)"><input type="number" inputMode="numeric" value={p.shelfLifeMonths} onChange={(e) => setP({ ...p, shelfLifeMonths: int(e.target.value) })} /></Field>
        </div>
        <h2 style={{ marginTop: 6 }}>Formats et prix</h2>
        {p.variants.map((v, i) => (
          <div key={v.id} className="card" style={{ padding: 12 }}>
            <div className="form-2">
              <Field label="Format"><input value={v.label} placeholder="ex. 250 ml" onChange={(e) => setV(i, { label: e.target.value })} /></Field>
              <Field label="Code-barres"><input value={v.barcode} inputMode="numeric" onChange={(e) => setV(i, { barcode: e.target.value.trim() })} /></Field>
              <Field label="Prix de vente (FCFA)"><input type="number" inputMode="numeric" value={v.price} onChange={(e) => setV(i, { price: int(e.target.value) })} /></Field>
              <Field label="Prix de revient (FCFA)"><input type="number" inputMode="numeric" value={v.cost} onChange={(e) => setV(i, { cost: int(e.target.value) })} /></Field>
              <Field label="Alerte stock bas"><input type="number" inputMode="numeric" value={v.minStock} onChange={(e) => setV(i, { minStock: int(e.target.value) })} /></Field>
              <div className="field small muted" style={{ justifyContent: "end" }}>
                Marge : {fcfa(v.price - v.cost)} {v.price > 0 && `(${Math.round(((v.price - v.cost) / v.price) * 100)} %)`}
                {p.variants.length > 1 && <button className="btn sm danger" onClick={() => setP({ ...p, variants: p.variants.filter((_, j) => j !== i) })}>Supprimer ce format</button>}
              </div>
            </div>
          </div>
        ))}
        <button className="btn" onClick={() => setP({ ...p, variants: [...p.variants, newVariant()] })}>+ Ajouter un format</button>
        <label className="row small"><input type="checkbox" style={{ width: 18, height: 18 }} checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Produit en vente</label>
      </div>
    </Modal>
  );
}
