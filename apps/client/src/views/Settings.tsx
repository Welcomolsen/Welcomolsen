import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ENTITIES, type Role } from "@fordiv/shared";
import { alive } from "../db/store";
import { saveUser, setUserPin } from "../domain/operations";
import { Field, Header, Modal } from "../ui/components";
import { useAction, useApp, useSyncState } from "../ui/context";
import { saveTextFile } from "../platform";
import { SyncPanel } from "./SyncPanel";

export function Settings() {
  const { store, sync, isManager, user, notify } = useApp();
  const run = useAction();
  const state = useSyncState(sync);
  const [prefix, setPrefix] = useState("");
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [newUser, setNewUser] = useState(false);
  const users = alive(useLiveQuery(() => store.db.users.toArray(), [store]) ?? []);

  useEffect(() => {
    store.getMeta<string>("salePrefix").then((p) => setPrefix(p ?? store.deviceId.slice(1, 4).toUpperCase()));
    navigator.storage?.persisted?.().then(setPersisted);
  }, [sync, store]);

  const exportBackup = async () => {
    const data: Record<string, unknown> = { app: "fordiv", exportedAt: new Date().toISOString(), deviceId: store.deviceId };
    for (const e of ENTITIES) data[e] = await store.db.entityTable(e).toArray();
    await saveTextFile(`fordiv-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), "application/json");
    notify("Sauvegarde enregistrée");
  };

  return (
    <>
      <Header title="Paramètres" sub={`Appareil ${store.deviceId}`} />
      <div className="grid cols-2">
        <div className="card">
          <h2>Synchronisation</h2>
          {isManager ? <SyncPanel sync={sync} notify={notify} /> : <div className="small muted">Réservé à la gestionnaire.</div>}
        </div>
        <div className="card">
          <h2>Cet appareil</h2>
          <div className="form">
            <Field label="Préfixe des numéros de vente">
              <div className="row"><input value={prefix} maxLength={4} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
                <button className="btn" onClick={() => run(() => store.setMeta("salePrefix", prefix), "Préfixe enregistré")}>OK</button></div>
            </Field>
            <div className="small muted">Stockage protégé contre l'effacement automatique : {persisted === null ? "?" : persisted ? "oui" : "non"}</div>
            <button className="btn" onClick={exportBackup}>Télécharger une sauvegarde (JSON)</button>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <div className="row"><h2 className="grow">Comptes</h2>{isManager && <button className="btn sm" onClick={() => setNewUser(true)}>+ Compte</button>}</div>
        {users.map((u) => (
          <div key={u.id} className="list-item">
            <div className="grow"><b>{u.name}</b> <span className="small muted">{u.role}{!u.active && " · désactivé"}</span></div>
            {(isManager || u.id === user.id) && <button className="btn sm" onClick={() => setPinFor(u.id)}>Changer le code</button>}
          </div>
        ))}
      </div>
      {pinFor && <PinForm userId={pinFor} onClose={() => setPinFor(null)} />}
      {newUser && <UserForm onClose={() => setNewUser(false)} />}
    </>
  );
}

function PinForm({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { store } = useApp();
  const run = useAction();
  const [pin, setPin] = useState("");
  const save = async () => {
    if (!/^\d{4}$/.test(pin)) return run(() => Promise.reject(new Error("Le code doit faire 4 chiffres")));
    if ((await run(() => setUserPin(store, userId, pin).then(() => true), "Code modifié"))) onClose();
  };
  return (
    <Modal title="Nouveau code PIN" onClose={onClose} actions={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Enregistrer</button></>}>
      <Field label="4 chiffres"><input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} autoFocus /></Field>
    </Modal>
  );
}

function UserForm({ onClose }: { onClose: () => void }) {
  const { store } = useApp();
  const run = useAction();
  const [u, setU] = useState({ name: "", role: "vendeur" as Role, pin: "" });
  const save = async () => {
    if (!/^\d{4}$/.test(u.pin)) return run(() => Promise.reject(new Error("Le code doit faire 4 chiffres")));
    if (await run(() => saveUser(store, { ...u, active: true }).then(() => true), "Compte créé")) onClose();
  };
  return (
    <Modal title="Nouveau compte" onClose={onClose} actions={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" onClick={save}>Créer</button></>}>
      <div className="form">
        <Field label="Nom"><input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></Field>
        <Field label="Rôle"><select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value as Role })}><option value="vendeur">Vendeur (ventes et clients)</option><option value="gestionnaire">Gestionnaire (accès complet)</option></select></Field>
        <Field label="Code PIN (4 chiffres)"><input type="password" inputMode="numeric" maxLength={4} value={u.pin} onChange={(e) => setU({ ...u, pin: e.target.value.replace(/\D/g, "") })} /></Field>
      </div>
    </Modal>
  );
}
