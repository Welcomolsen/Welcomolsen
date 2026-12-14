import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@fordiv/shared";
import type { Store } from "./db/store";
import type { SyncEngine } from "./sync/engine";
import { AppProvider } from "./ui/context";
import { Login } from "./views/Login";
import { Dashboard } from "./views/Dashboard";
import { Sale } from "./views/Sale";
import { Products } from "./views/Products";
import { Stock } from "./views/Stock";
import { Clients } from "./views/Clients";
import { Settings } from "./views/Settings";

type ViewKey = "dash" | "vente" | "produits" | "stock" | "clients" | "parametres" | "plus";

const NAV: { key: ViewKey; icon: string; label: string; managerOnly: boolean }[] = [
  { key: "dash", icon: "📊", label: "Tableau de bord", managerOnly: true },
  { key: "vente", icon: "🛒", label: "Nouvelle vente", managerOnly: false },
  { key: "produits", icon: "📦", label: "Produits", managerOnly: true },
  { key: "stock", icon: "🔁", label: "Stock & lots", managerOnly: true },
  { key: "clients", icon: "👥", label: "Clients & crédits", managerOnly: false },
  { key: "parametres", icon: "⚙️", label: "Paramètres", managerOnly: false },
];

export function App({ store, sync, updateBanner }: { store: Store; sync: SyncEngine; updateBanner?: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<ViewKey>("vente");
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "error" } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const notify = useCallback((msg: string, kind: "ok" | "error" = "ok") => {
    setToast({ msg, kind });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), kind === "error" ? 4500 : 2500);
  }, []);

  const onLogin = useCallback((u: User) => {
    setUser(u);
    setView(u.role === "gestionnaire" ? "dash" : "vente");
  }, []);

  const isManager = user?.role === "gestionnaire";
  const ctx = useMemo(() => (user ? { store, sync, user, isManager, logout: () => setUser(null), notify } : null), [store, sync, user, isManager, notify]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  const toastEl = toast && <div className={`toast ${toast.kind === "error" ? "error" : ""}`} role="status">{toast.msg}</div>;
  if (!ctx || !user) return <>{updateBanner}<Login store={store} sync={sync} onLogin={onLogin} />{toastEl}</>;

  const items = NAV.filter((n) => isManager || !n.managerOnly);
  const bottom: ViewKey[] = isManager ? ["dash", "vente", "stock", "clients", "plus"] : ["vente", "clients", "parametres"];
  const SHORT: Record<ViewKey, string> = { dash: "Accueil", vente: "Vente", produits: "Produits", stock: "Stock", clients: "Clients", parametres: "Réglages", plus: "Plus" };
  const label = (k: ViewKey) => SHORT[k];
  const icon = (k: ViewKey) => (k === "plus" ? "☰" : NAV.find((n) => n.key === k)!.icon);

  const go = (v: string) => setView(v as ViewKey);
  const page = (() => {
    switch (view) {
      case "dash": return <Dashboard go={go} />;
      case "vente": return <Sale />;
      case "produits": return <Products />;
      case "stock": return <Stock />;
      case "clients": return <Clients />;
      case "parametres": return <Settings />;
      case "plus": return (
        <div className="card">
          {items.filter((n) => !bottom.includes(n.key)).map((n) => (
            <button key={n.key} className="btn block" style={{ marginBottom: 8, justifyContent: "flex-start" }} onClick={() => setView(n.key)}>{n.icon} {n.label}</button>
          ))}
          <button className="btn block danger" onClick={() => setUser(null)}>Se déconnecter</button>
        </div>
      );
    }
  })();

  return (
    <AppProvider value={ctx}>
      <div className="shell">
        <nav className="side" aria-label="Navigation">
          <div className="brand"><img src="./logo.png" alt="" />FORDIV Gestion</div>
          {items.map((n) => (
            <button key={n.key} className={`nav-btn ${view === n.key ? "on" : ""}`} onClick={() => setView(n.key)}><span aria-hidden="true">{n.icon}</span>{n.label}</button>
          ))}
          <div className="who">
            <div><b>{user.name}</b></div>
            <div style={{ opacity: 0.8 }}>{isManager ? "Accès complet" : "Ventes et clients"}</div>
            <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setUser(null)}>Se déconnecter</button>
          </div>
        </nav>
        <main className="main">{updateBanner}{page}</main>
        <nav className="bottom-nav" style={{ gridTemplateColumns: `repeat(${bottom.length}, 1fr)` }} aria-label="Navigation">
          {bottom.map((k) => (
            <button key={k} className={view === k || (k === "plus" && ["produits", "parametres"].includes(view)) ? "on" : ""} onClick={() => setView(k)}>
              <span style={{ fontSize: 20 }} aria-hidden="true">{icon(k)}</span>{label(k)}
            </button>
          ))}
        </nav>
      </div>
      {toastEl}
    </AppProvider>
  );
}
