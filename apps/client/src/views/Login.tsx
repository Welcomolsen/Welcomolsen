import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { User } from "@fordiv/shared";
import { alive, type Store } from "../db/store";
import { login, saveUser } from "../domain/operations";
import type { SyncEngine } from "../sync/engine";

export function Login({ store, sync, onLogin }: { store: Store; sync: SyncEngine; onLogin: (u: User) => void }) {
  const rows = useLiveQuery(() => store.db.users.toArray(), [store]);
  if (rows === undefined) return <div className="login" />;
  const users = alive(rows).filter((u) => u.active);
  return users.length === 0 ? <FirstLaunch store={store} sync={sync} onLogin={onLogin} /> : <PinLogin store={store} users={users} onLogin={onLogin} />;
}

function Brand() {
  return (
    <>
      <img className="logo" src="./icon.svg" alt="FORDIV" />
      <div style={{ fontSize: 20, fontWeight: 700 }}>FORDIV Gestion</div>
    </>
  );
}

/** Premier lancement : la gestionnaire crée son compte, ou l'appareil rejoint une installation existante. */
function FirstLaunch({ store, sync, onLogin }: { store: Store; sync: SyncEngine; onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<"new" | "join">("new");
  const [name, setName] = useState("Gestionnaire");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setError("");
    if (!name.trim()) return setError("Indiquez un nom");
    if (!/^\d{4}$/.test(pin)) return setError("Le code doit faire 4 chiffres");
    if (pin !== pin2) return setError("Les deux codes ne sont pas identiques");
    setBusy(true);
    try {
      await saveUser(store, { name, role: "gestionnaire", pin, active: true });
      const u = alive(await store.db.users.toArray())[0];
      if (u) onLogin(u);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    setError("");
    setBusy(true);
    try {
      const cfg = { url, token, enabled: true };
      await sync.testConnection(cfg);
      await sync.setConfig(cfg);
      await sync.syncNow();
      if (!alive(await store.db.users.toArray()).length) setError("Aucun compte trouvé sur le serveur. Créez d'abord le compte sur l'appareil principal.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-box setup">
        <Brand />
        <div className="users">
          <button className={mode === "new" ? "on" : ""} onClick={() => { setMode("new"); setError(""); }}>Première installation</button>
          <button className={mode === "join" ? "on" : ""} onClick={() => { setMode("join"); setError(""); }}>Rejoindre</button>
        </div>
        {mode === "new" ? (
          <>
            <p className="setup-text">Créez le compte de la gestionnaire et choisissez son code secret à 4 chiffres. Les comptes vendeurs se créent ensuite dans Paramètres.</p>
            <input aria-label="Nom" placeholder="Nom" value={name} onChange={(e) => setName(e.target.value)} />
            <input aria-label="Code secret" type="password" inputMode="numeric" maxLength={4} placeholder="Code secret (4 chiffres)" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
            <input aria-label="Confirmer le code" type="password" inputMode="numeric" maxLength={4} placeholder="Confirmer le code" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))} />
            <button className="btn accent block" disabled={busy} onClick={create}>Créer le compte</button>
          </>
        ) : (
          <>
            <p className="setup-text">Cet appareil récupère les comptes et les données d'un appareil déjà configuré, via le serveur de synchronisation.</p>
            <input aria-label="Adresse du serveur" placeholder="https://… adresse du serveur" value={url} onChange={(e) => setUrl(e.target.value)} />
            <input aria-label="Jeton" type="password" placeholder="Jeton de synchronisation" value={token} onChange={(e) => setToken(e.target.value)} />
            <button className="btn accent block" disabled={busy} onClick={join}>{busy ? "Connexion…" : "Se connecter et synchroniser"}</button>
          </>
        )}
        <div className="err" role="alert">{error}</div>
      </div>
    </div>
  );
}

function PinLogin({ store, users, onLogin }: { store: Store; users: User[]; onLogin: (u: User) => void }) {
  const [userId, setUserId] = useState(users[0]!.id);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!users.some((u) => u.id === userId)) setUserId(users[0]!.id);
  }, [users, userId]);

  useEffect(() => {
    if (pin.length !== 4 || busy) return;
    setBusy(true);
    login(store, userId, pin).then((u) => {
      setBusy(false);
      if (u) onLogin(u);
      else {
        setError("Code incorrect");
        setTimeout(() => setPin(""), 350);
      }
    });
  }, [pin, busy, store, userId, onLogin]);

  const key = (k: string) => {
    setError("");
    if (k === "⌫") setPin((p) => p.slice(0, -1));
    else setPin((p) => (p.length < 4 ? p + k : p));
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) key(e.key);
      if (e.key === "Backspace") key("⌫");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  return (
    <div className="login">
      <div className="login-box">
        <Brand />
        {users.length > 1 && (
          <div className="users users-wrap" role="tablist">
            {users.map((u) => (
              <button key={u.id} className={u.id === userId ? "on" : ""} onClick={() => { setUserId(u.id); setPin(""); setError(""); }}>
                {u.name}
              </button>
            ))}
          </div>
        )}
        {users.length === 1 && <div>{users[0]!.name}</div>}
        <div className="dots" aria-label={`${pin.length} chiffres saisis`}>
          {[0, 1, 2, 3].map((i) => <span key={i} className={i < pin.length ? "f" : ""} />)}
        </div>
        <div className="err" role="alert">{error}</div>
        <div className="pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k, i) =>
            k === "" ? <button key={i} className="ghost" disabled aria-hidden="true" /> : (
              <button key={i} className={k === "⌫" ? "ghost" : ""} onClick={() => key(k)} aria-label={k === "⌫" ? "Effacer" : k}>{k}</button>
            ),
          )}
        </div>
        <div className="small" style={{ color: "#d9e3d3", textAlign: "center" }}>Fonctionne sans connexion.</div>
      </div>
    </div>
  );
}
