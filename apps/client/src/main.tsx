import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import { Store } from "./db/store";
import { SyncEngine } from "./sync/engine";
import { handleLanRequest } from "./sync/hub";
import { desktop } from "./platform";
import { App } from "./App";
import "./ui/styles.css";

function UpdateBanner() {
  const [update, setUpdate] = useState<null | (() => void)>(null);
  useEffect(() => {
    if (Capacitor.isNativePlatform() || !("serviceWorker" in navigator) || import.meta.env.DEV) return;
    // met l'application en cache pour qu'elle s'ouvre sans réseau ; propose les mises à jour
    import("virtual:pwa-register").then(({ registerSW }) => {
      const reload = registerSW({ onNeedRefresh: () => setUpdate(() => () => void reload(true)) });
    });
  }, []);
  if (!update) return null;
  return (
    <div className="banner">
      <span className="grow">Une nouvelle version de l'application est disponible.</span>
      <button className="btn sm primary" onClick={update}>Mettre à jour</button>
    </div>
  );
}

async function boot() {
  const root = createRoot(document.getElementById("root")!);
  try {
    // demande au navigateur de ne jamais effacer la base locale
    await navigator.storage?.persist?.().catch(() => false);
    const store = await Store.open();
    const sync = new SyncEngine(store);
    sync.start();
    if (desktop) {
      // PC Windows : répond aux téléphones reliés par le Wi-Fi
      desktop.onHubRequest((_path, body) => handleLanRequest(sync, body));
      const cfg = await sync.getConfig();
      if (cfg.role === "hub") await desktop.startHub().catch(() => undefined);
    }
    root.render(
      <StrictMode>
        <App store={store} sync={sync} updateBanner={<UpdateBanner />} />
      </StrictMode>,
    );
  } catch (e) {
    root.render(<div style={{ padding: 24 }}><h1>Impossible d'ouvrir la base locale</h1><p>{String((e as Error)?.message ?? e)}</p></div>);
  }
}

void boot();
