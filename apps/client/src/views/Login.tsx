import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { User } from "@fordiv/shared";
import { alive, type Store } from "../db/store";
import { login } from "../domain/operations";

export function Login({ store, onLogin }: { store: Store; onLogin: (u: User) => void }) {
  const users = alive(useLiveQuery(() => store.db.users.toArray(), [store]) ?? []).filter((u) => u.active);
  const [userId, setUserId] = useState<string>("u-gestionnaire");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (users.length && !users.some((u) => u.id === userId)) setUserId(users[0]!.id);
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
        <img className="logo" src="./icon.svg" alt="FORDIV" />
        <div style={{ fontSize: 20, fontWeight: 700 }}>FORDIV Gestion</div>
        <div className="users" role="tablist">
          {users.map((u) => (
            <button key={u.id} className={u.id === userId ? "on" : ""} onClick={() => { setUserId(u.id); setPin(""); setError(""); }}>
              {u.name}
            </button>
          ))}
        </div>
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
        <div className="small" style={{ color: "#d9e3d3", textAlign: "center" }}>Fonctionne sans connexion. Codes par défaut : 1234 / 0000 (à changer dans Paramètres).</div>
      </div>
    </div>
  );
}
