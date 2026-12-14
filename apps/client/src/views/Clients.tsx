import { useState } from "react";
import { COUNTER_CLIENT_ID, clientBalance, daysUntil, fcfa, localDay, type Client, type Payment } from "@fordiv/shared";
import { recordPayment, saveClient } from "../domain/operations";
import { Field, Header, Modal } from "../ui/components";
import { useAction, useApp } from "../ui/context";
import { useClients, usePayments, useSales } from "../ui/data";

export function Clients() {
  const clients = useClients();
  const sales = useSales();
  const payments = usePayments();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Client | "new" | null>(null);
  const [paying, setPaying] = useState<Client | null>(null);
  const today = localDay();

  const rows = clients
    .filter((c) => c.id !== COUNTER_CLIENT_ID && c.name.toLowerCase().includes(q.trim().toLowerCase()))
    .map((c) => {
      const due = clientBalance(c.id, sales, payments);
      const oldest = sales.filter((s) => s.clientId === c.id && s.status === "valide" && s.total > s.paid).map((s) => s.at.slice(0, 10)).sort()[0];
      return { c, due, age: oldest ? -daysUntil(oldest, today) : 0 };
    })
    .sort((a, b) => b.due - a.due || a.c.name.localeCompare(b.c.name, "fr"));
  const totalDue = rows.reduce((a, r) => a + Math.max(0, r.due), 0);

  const reminder = (c: Client, due: number) =>
    `https://wa.me/${c.phone.replace(/\D/g, "")}?text=${encodeURIComponent(`Bonjour ${c.name}, petit rappel amical de FORDIV : il reste ${fcfa(due)} à régler. Merci et à bientôt !`)}`;

  return (
    <>
      <Header title="Clients & crédits" sub={`Total dû : ${fcfa(totalDue)}`}>
        <button className="btn accent" onClick={() => setEditing("new")}>+ Nouveau client</button>
      </Header>
      <div className="card">
        <input placeholder="Rechercher un client…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320, marginBottom: 8 }} />
        {rows.map(({ c, due, age }) => (
          <div key={c.id} className="list-item">
            <div className="grow" role="button" tabIndex={0} style={{ cursor: "pointer" }} onClick={() => setEditing(c)} onKeyDown={(e) => e.key === "Enter" && setEditing(c)}>
              <div style={{ fontWeight: 600 }}>{c.name}</div>
              <div className="small muted">{c.phone || "Pas de téléphone"}{due > 0 && age > 0 && ` · crédit depuis ${age} j`}</div>
            </div>
            {due > 0 ? <span className={`pill ${age > 30 ? "p-r" : "p-y"} num`}>{fcfa(due)}</span> : <span className="pill p-g">À jour</span>}
            {due > 0 && <button className="btn sm" onClick={() => setPaying(c)}>Encaisser</button>}
            {due > 0 && c.phone && <a className="btn sm" href={reminder(c, due)} target="_blank" rel="noreferrer">Relancer</a>}
          </div>
        ))}
        {rows.length === 0 && <div className="empty">Aucun client</div>}
      </div>
      {editing && <ClientForm client={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {paying && <PaymentForm client={paying} due={clientBalance(paying.id, sales, payments)} onClose={() => setPaying(null)} />}
    </>
  );
}

function ClientForm({ client, onClose }: { client: Client | null; onClose: () => void }) {
  const { store } = useApp();
  const run = useAction();
  const [c, setC] = useState({ name: client?.name ?? "", phone: client?.phone ?? "", note: client?.note ?? "" });
  const save = async () => {
    if (await run(() => saveClient(store, { ...c, id: client?.id }), "Client enregistré")) onClose();
  };
  return (
    <Modal title={client ? "Modifier le client" : "Nouveau client"} onClose={onClose} actions={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Enregistrer</button></>}>
      <div className="form">
        <Field label="Nom"><input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} autoFocus /></Field>
        <Field label="Téléphone WhatsApp (avec indicatif, ex. 242 06…)"><input inputMode="tel" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} /></Field>
        <Field label="Note"><textarea value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function PaymentForm({ client, due, onClose }: { client: Client; due: number; onClose: () => void }) {
  const { store, user } = useApp();
  const run = useAction();
  const [amount, setAmount] = useState(String(due));
  const [mode, setMode] = useState<Payment["mode"]>("especes");
  const save = async () => {
    if (await run(() => recordPayment(store, { clientId: client.id, amount: Math.round(Number(amount)), mode, userId: user.id }), "Paiement enregistré")) onClose();
  };
  return (
    <Modal title={`Paiement de ${client.name}`} onClose={onClose} actions={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Encaisser</button></>}>
      <div className="form">
        <div className="small muted">Reste dû : {fcfa(due)}</div>
        <Field label="Montant (FCFA)"><input type="number" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <div className="seg">{([["especes", "Espèces"], ["mobile", "Mobile money"]] as const).map(([k, l]) => <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{l}</button>)}</div>
      </div>
    </Modal>
  );
}
