import { useEffect, useRef, useState } from "react";
import { formatPairingCode, newPairingCode, normalizePairingCode } from "@fordiv/shared";
import { Field } from "../ui/components";
import { useSyncState } from "../ui/context";
import { desktop, saveTextFile } from "../platform";
import type { SyncConfig, SyncEngine } from "../sync/engine";

type Notify = (msg: string, kind?: "ok" | "error") => void;

function ago(iso?: string): string {
  if (!iso) return "jamais";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `il y a ${h} h` : `le ${new Date(iso).toLocaleDateString("fr-FR")}`;
}

/** Relier ce téléphone au PC principal (adresse + code). Utilisé aussi au premier lancement. */
export function JoinForm({ sync, notify, initial, onDone }: { sync: SyncEngine; notify: Notify; initial?: Partial<SyncConfig>; onDone?: () => void }) {
  const [address, setAddress] = useState(initial?.pcAddress ?? "");
  const [code, setCode] = useState(initial?.code ? formatPairingCode(initial.code) : "");
  const [name, setName] = useState(initial?.deviceName ?? "Téléphone");
  const [busy, setBusy] = useState<"" | "search" | "sync">("");
  const [progress, setProgress] = useState("");

  const search = async () => {
    setBusy("search");
    try {
      const found = await sync.discover((d, t) => setProgress(`${Math.round((d / t) * 100)} %`));
      if (found) {
        setAddress(found.address);
        notify(`PC trouvé : ${found.name} (${found.address})`);
      } else notify("PC introuvable : saisissez l'adresse affichée sur le PC", "error");
    } finally {
      setBusy("");
      setProgress("");
    }
  };

  const connect = async () => {
    const c = normalizePairingCode(code);
    if (!c) return notify("Code d'association invalide (16 caractères)", "error");
    if (!address.trim()) return notify("Indiquez l'adresse du PC", "error");
    setBusy("sync");
    try {
      await sync.hello(address);
      await sync.setConfig({ role: "client", code: c, pcAddress: address, deviceName: name || "Téléphone" });
      const r = await sync.syncNow();
      notify(`Relié au PC · ${r.pulled} élément(s) reçu(s)`);
      onDone?.();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="form">
      <Field label="Adresse du PC (affichée sur le PC, ex. 192.168.1.20)">
        <div className="row">
          <input className="grow" inputMode="decimal" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.20" />
          <button className="btn" disabled={!!busy} onClick={search}>{busy === "search" ? `Recherche… ${progress}` : "Rechercher"}</button>
        </div>
      </Field>
      <Field label="Code d'association (affiché sur le PC)">
        <input value={code} autoCapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value.toUpperCase())} />
      </Field>
      <Field label="Nom de cet appareil">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <button className="btn primary" disabled={!!busy} onClick={connect}>{busy === "sync" ? "Synchronisation…" : "Relier au PC et synchroniser"}</button>
    </div>
  );
}

export function SyncPanel({ sync, notify }: { sync: SyncEngine; notify: Notify }) {
  const state = useSyncState(sync);
  const [cfg, setCfg] = useState<SyncConfig | null>(null);
  const [addresses, setAddresses] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const reload = () => sync.getConfig().then(setCfg);
  useEffect(() => void reload(), [sync]);
  useEffect(() => {
    if (cfg?.role === "hub") desktop?.getAddresses().then(setAddresses);
  }, [cfg?.role]);

  if (!cfg) return null;

  const makeHub = async (fresh: boolean) => {
    try {
      const code = fresh || !normalizePairingCode(cfg.code) ? newPairingCode() : cfg.code;
      await sync.setConfig({ ...cfg, role: "hub", code, deviceName: cfg.deviceName || "PC boutique" });
      const r = await desktop?.startHub();
      if (r && !r.ok) notify(r.error ?? "Impossible de démarrer la synchro Wi-Fi", "error");
      else notify("Ce PC est le poste principal");
      await reload();
    } catch (e) {
      notify((e as Error).message, "error");
    }
  };

  const disable = async () => {
    await desktop?.stopHub();
    await sync.setConfig({ ...cfg, role: "off" });
    await reload();
    notify("Synchronisation désactivée");
  };

  const exportFile = async () => {
    try {
      const text = await sync.exportExchangeFile();
      await saveTextFile(`fordiv-echange-${(cfg.deviceName || "appareil").replace(/\W+/g, "-")}-${new Date().toISOString().slice(0, 10)}.fordiv`, text);
    } catch (e) {
      notify((e as Error).message, "error");
    }
  };

  const importFile = async (f?: File) => {
    if (!f) return;
    try {
      const r = await sync.importExchangeFile(await f.text());
      notify(`Fichier de « ${r.from} » fusionné : ${r.applied} mise(s) à jour`);
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <div className="form">
      <p className="small muted" style={{ margin: 0 }}>
        Pas de serveur internet : le PC est le poste principal ; le téléphone, sur le même Wi-Fi, se synchronise
        tout seul toutes les 3 minutes. Sans Wi-Fi commun, tout reste enregistré et part au prochain échange. Les échanges sont chiffrés.
      </p>

      {cfg.role === "hub" && (
        <div className="card" style={{ background: "var(--gl)" }}>
          <div className="small muted">Ce PC est le poste principal. Sur le téléphone : Paramètres › Synchronisation › Relier au PC.</div>
          <div className="small" style={{ marginTop: 8 }}>Adresse du PC</div>
          <div className="big-code">{addresses.length ? addresses.join("  ou  ") : desktop ? "pas de réseau" : "—"}</div>
          <div className="small" style={{ marginTop: 8 }}>Code d'association</div>
          <div className="big-code">{formatPairingCode(cfg.code)}</div>
          <div className="small muted" style={{ marginTop: 8 }}>Dernier échange : {ago(state.lastSyncAt)}{state.peer ? ` avec ${state.peer}` : ""}</div>
          {!desktop && <div className="small" style={{ color: "var(--r)" }}>Le rôle de poste principal ne fonctionne que dans l'application Windows.</div>}
          <div className="row wrap" style={{ marginTop: 10 }}>
            <button className="btn sm" onClick={() => void makeHub(true)}>Nouveau code</button>
            <button className="btn sm danger" onClick={disable}>Désactiver</button>
          </div>
        </div>
      )}

      {cfg.role === "client" && (
        <div className="card" style={{ background: "var(--gl)" }}>
          <div><b>Relié au PC {state.peer ?? cfg.pcAddress}</b></div>
          <div className="small muted">
            {state.status === "syncing" ? "Synchronisation…" : `Dernière synchro : ${ago(state.lastSyncAt)}`}
            {state.pending > 0 && ` · ${state.pending} modification(s) en attente`}
          </div>
          {state.lastError && <div className="small" style={{ color: "var(--r)" }}>{state.lastError}</div>}
          <div className="row wrap" style={{ marginTop: 10 }}>
            <button className="btn sm primary" onClick={() => sync.syncNow().then(() => notify("Synchronisé"), (e) => notify(e.message, "error"))}>Synchroniser maintenant</button>
            <button className="btn sm danger" onClick={disable}>Désactiver</button>
          </div>
        </div>
      )}

      {cfg.role !== "hub" && (
        <details open={cfg.role === "off"}>
          <summary style={{ cursor: "pointer", fontWeight: 600, padding: "6px 0" }}>{cfg.role === "client" ? "Changer de PC ou de code" : "Relier cet appareil au PC"}</summary>
          <JoinForm sync={sync} notify={notify} initial={cfg} onDone={reload} />
        </details>
      )}

      {cfg.role === "off" && desktop && (
        <button className="btn" onClick={() => void makeHub(false)}>Faire de ce PC le poste principal</button>
      )}

      {cfg.role !== "off" && (
        <div className="card">
          <b>Fichier d'échange (sans Wi-Fi)</b>
          <p className="small muted" style={{ margin: "4px 0 10px" }}>
            Envoyez le fichier par Google Drive, WhatsApp ou clé USB, puis importez-le sur l'autre appareil (même code d'association).
          </p>
          <div className="row wrap">
            <button className="btn sm" onClick={exportFile}>Exporter le fichier</button>
            <label className="btn sm">Importer un fichier
              <input ref={fileInput} type="file" accept=".fordiv,text/plain,application/octet-stream" hidden onChange={(e) => importFile(e.target.files?.[0])} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
