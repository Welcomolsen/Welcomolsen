/** Ce qui dépend de l'appareil : Windows (Electron), Android (Capacitor) ou navigateur. */
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface DesktopBridge {
  isDesktop: true;
  /** Adresses IPv4 du PC sur le réseau local. */
  getAddresses(): Promise<string[]>;
  /** Démarre / arrête le petit serveur Wi-Fi du PC principal. */
  startHub(): Promise<{ ok: boolean; error?: string }>;
  stopHub(): Promise<void>;
  /** Reçoit chaque requête d'un téléphone ; la réponse est renvoyée au téléphone. */
  onHubRequest(handler: (path: string, body: string) => Promise<{ status: number; body: string }>): void;
}

declare global {
  interface Window {
    fordivDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== "undefined" ? window.fordivDesktop : undefined;
export const isAndroid = Capacitor.getPlatform() === "android";

/** Enregistre / partage un fichier texte (sauvegarde, fichier d'échange). */
export async function saveTextFile(name: string, text: string, mime = "application/octet-stream"): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    // l'utilisateur choisit : Google Drive, WhatsApp, e-mail, Fichiers…
    await Share.share({ title: name, files: [uri] });
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
