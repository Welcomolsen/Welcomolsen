import { useEffect, type ReactNode } from "react";
import { expiryLevel, daysUntil, localDay, type Product } from "@fordiv/shared";
import { useApp, useSyncState } from "./context";

export function Modal({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn sm" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
    </label>
  );
}

export function Header({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="top">
      <div className="grow">
        <h1>{title}</h1>
        {sub && <div>{sub}</div>}
      </div>
      {children}
      <SyncBadge />
    </div>
  );
}

const STATUS_TEXT = { off: "Appareil seul (synchro désactivée)", hub: "Poste principal", idle: "Synchronisé", syncing: "Synchronisation…", offline: "PC hors de portée", error: "Erreur de synchro" };

export function SyncBadge() {
  const { sync, notify } = useApp();
  const s = useSyncState(sync);
  const when = s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : null;
  const text =
    s.status === "idle" && when ? `Synchronisé à ${when}` : s.status === "hub" && when ? `Poste principal · dernier échange ${when}` : STATUS_TEXT[s.status];
  return (
    <div className="sync" title={s.lastError ?? ""}>
      <span className={`dot ${s.status}`} />
      <span>
        {text}
        {s.pending > 0 && ` · ${s.pending} en attente`}
      </span>
      {s.status !== "off" && s.status !== "hub" && (
        <button
          className="btn sm"
          disabled={s.status === "syncing"}
          onClick={() => sync.syncNow().then(() => notify("Synchronisation terminée"), (e) => notify(e.message, "error"))}
        >
          ⟳ Synchroniser
        </button>
      )}
    </div>
  );
}

export function ExpiryPill({ date }: { date: string }) {
  const today = localDay();
  const lvl = expiryLevel(date, today);
  const d = daysUntil(date, today);
  if (lvl === "perime") return <span className="pill p-r">Périmé</span>;
  if (lvl === "urgent") return <span className="pill p-r">dans {d} j</span>;
  if (lvl === "bientot") return <span className="pill p-y">dans {d} j</span>;
  return <span className="pill p-g">{formatDay(date)}</span>;
}

export function Thumb({ product, large }: { product: Pick<Product, "name" | "photo">; large?: boolean }) {
  const cls = `thumb${large ? " lg" : ""}`;
  if (product.photo) return <img className={cls} src={product.photo} alt="" />;
  const initials = product.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return <div className={cls} aria-hidden="true">{initials}</div>;
}

export function formatDay(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Compresse une photo (JPEG, 512 px max) pour qu'elle reste légère à stocker et synchroniser. */
export async function compressPhoto(file: File, max = 512): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.78);
}
