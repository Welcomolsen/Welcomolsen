import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ENTITIES, type Role } from "@fordiv/shared";
import { alive } from "../db/store";
import { saveUser, setUserPin } from "../domain/operations";
import { Field, Header, Modal } from "../ui/components";
import { useAction, useApp, useSyncState } from "../ui/context";
import type { SyncConfig } from "../sync/engine";

export function Settings() {
  const { store, sync, isManager, user, notify } = useApp();
  const run = useAction();
  const state = useSyncState(sync);
  const [cfg, setCfg] = useState<SyncConfig>({ url: "", token: "", enabled: false });
  const [prefix, setPrefix] = useState("");
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [newUser, setNewUser] = useState(false);
  const users = alive(useLiveQuery(() => store.db.users.toArray(), [store]) ?? []);

  useEffect(() => {
    sync.getConfig().then((c) => c && setCfg(c));
    store.getMeta<string>("salePrefix").then((p) => setPrefix(p ?? store.deviceId.slice(1, 4).toUpperCase()));
    navigator.storage?.persisted?.().then(setPersisted);
  }, [sync, store]);

  const saveSync = () => run(async () => {
    if (cfg.enabled) await sync.testConnection(cfg);
    await sync.setConfig(cfg);
    if (cfg.enabled) await sync.syncNow();
  }, cfg.enabled ? "Synchronisation activée" : "Synchronisation désactivée");

  const exportBackup = async () => {
    const data: Record<string, unknown> = { app: "fordiv", exportedAt: new Date().toISOString(), deviceId: store.deviceId };
    for (const e of ENTITIES) data[e] = await store.db.entityTable(e).toArray();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `fordiv-sauvegarde-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    URL.revokeObjectURL(url);
    notify("Sauvegarde téléchargée");
  };

  return (
    <>
      <Header title="Paramètres" sub={`Appareil ${store.deviceId}`} />
      <div className="grid cols-2">
        <div className="card">
          <h2>Synchronisation (facultative)</h2>
          <p className="small muted" style={{ marginTop: 0 }}>
            L'application fonctionne entièrement sans connexion. Activez la synchro pour partager les données entre le PC et le téléphone via le serveur FORDIV.
            Les modifications faites hors ligne sont envoyées automatiquement au retour du réseau.
          </p>
          {isManager ? (
            <div className="form">
              <Field label="Adresse du serveur"><input value={cfg.url} placeholder="https://sync.fordiv.cg" onChange={(e) => setCfg({ ...cfg, url: e.target.value })} /></Field>
              <Field label="Jeton de synchronisation"><input type="password" value={cfg.token} onChange={(e) => setCfg({ ...cfg, token: e.target.value })} /></Field>
              <label className="row small"><input type="checkbox" style={{ width: 18, height: 18 }} checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} /> Synchronisation activée</label>
              <button className="btn primary" onClick={saveSync}>Enregistrer et tester</button>
            </div>
          ) : <div className="small muted">Réservé à la gestionnaire.</div>}
          <div className="small" style={{ marginTop: 14 }}>
            État : <b>{state.status}</b> · {state.pending} modification(s) en attente d'envoi
            {state.lastSyncAt && <> · dernière synchro {new Date(state.lastSyncAt).toLocaleString("fr-FR")}</>}
            {state.lastError && <div style={{ color: "var(--r)" }}>{state.lastError}</div>}
          </div>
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
