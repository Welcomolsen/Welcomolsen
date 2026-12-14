/**
 * Synchronisation sans serveur internet (principe GS Envol / Mbongo).
 *
 *  - Le PC (application Windows) est le POSTE PRINCIPAL : il répond sur le Wi-Fi local (port 47820).
 *  - Le téléphone est associé une fois avec le code d'association affiché sur le PC,
 *    puis se synchronise tout seul toutes les 3 minutes, au retour du réseau,
 *    quelques secondes après une modification, ou avec le bouton « Synchroniser ».
 *  - Chaque échange est chiffré (AES-256-GCM, clé dérivée du code).
 *  - Sans Wi-Fi commun, tout reste enregistré sur l'appareil et part au prochain échange.
 *  - En secours, un fichier d'échange chiffré (.fordiv) peut passer par Google Drive, WhatsApp, clé USB…
 *
 * Fusion : les ventes / mouvements / paiements s'additionnent (jamais de conflit),
 * pour les produits et clients la modification la plus récente l'emporte (horloge HLC).
 */

import {
  LAN_HELLO_PATH,
  LAN_PATH,
  LAN_PORT,
  LAN_PROTOCOL,
  PairingError,
  normalizePairingCode,
  openJson,
  sealJson,
  validateChanges,
  type Change,
  type ExchangeFile,
  type LanRequest,
  type LanResponse,
} from "@fordiv/shared";
import type { Store } from "../db/store";

/** off : appareil seul · hub : PC principal · client : téléphone (ou autre poste) relié au PC. */
export type SyncRole = "off" | "hub" | "client";

export interface SyncConfig {
  role: SyncRole;
  /** Code d'association (16 caractères), identique sur tous les appareils reliés. */
  code: string;
  /** Adresse du PC sur le Wi-Fi (ex. 192.168.1.20), pour le rôle client. */
  pcAddress: string;
  /** Nom de cet appareil, affiché sur les autres (« Téléphone de la boutique »). */
  deviceName: string;
}

export type SyncStatus = "off" | "hub" | "idle" | "syncing" | "offline" | "error";

export interface SyncState {
  status: SyncStatus;
  pending: number;
  lastSyncAt?: string;
  lastError?: string;
  /** Nom du PC (client) ou du dernier appareil vu (hub). */
  peer?: string;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const BATCH = 200;
const PERIODIC_MS = 3 * 60_000;
const DEBOUNCE_MS = 5_000;
const BACKOFF_MS = [15_000, 60_000, 3 * 60_000];
const TIMEOUT_MS = 20_000;

export const DEFAULT_CONFIG: SyncConfig = { role: "off", code: "", pcAddress: "", deviceName: "" };

export class SyncError extends Error {
  constructor(
    message: string,
    readonly offline = false,
  ) {
    super(message);
  }
}

export function pcUrl(address: string): string {
  const a = address.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return `http://${a.includes(":") ? a : `${a}:${LAN_PORT}`}`;
}

export class SyncEngine {
  private state: SyncState = { status: "off", pending: 0 };
  private subs = new Set<(s: SyncState) => void>();
  private running: Promise<SyncResult> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private failures = 0;
  private cleanup: (() => void)[] = [];

  constructor(
    readonly store: Store,
    private readonly fetchImpl: FetchLike = (i, init) => fetch(i, init),
  ) {}

  // ------------------------------------------------------------ configuration

  async getConfig(): Promise<SyncConfig> {
    return { ...DEFAULT_CONFIG, ...((await this.store.getMeta<SyncConfig>("syncConfig")) ?? {}) };
  }

  async setConfig(input: SyncConfig): Promise<void> {
    const cfg = { ...input, deviceName: input.deviceName.trim(), pcAddress: input.pcAddress.trim() };
    if (cfg.role !== "off") {
      const code = normalizePairingCode(cfg.code);
      if (!code) throw new Error("Code d'association invalide (16 caractères)");
      cfg.code = code;
    }
    if (cfg.role === "client" && !cfg.pcAddress) throw new Error("Indiquez l'adresse du PC");
    const previous = await this.getConfig();
    if (previous.role === "client" && (previous.pcAddress !== cfg.pcAddress || previous.code !== cfg.code)) {
      await this.store.setMeta("pullCursor", 0); // autre PC : tout reprendre
    }
    await this.store.setMeta("syncConfig", cfg);
    await this.store.setMeta("syncRole", cfg.role);
    this.store.queueing = cfg.role !== "hub";
    if (cfg.role === "hub") await this.store.db.outbox.clear();
    await this.refresh();
  }

  // ------------------------------------------------------------ état

  subscribe(fn: (s: SyncState) => void): () => void {
    this.subs.add(fn);
    fn(this.state);
    return () => this.subs.delete(fn);
  }

  getState(): SyncState {
    return this.state;
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch };
    this.subs.forEach((s) => s(this.state));
  }

  async refresh(): Promise<void> {
    const cfg = await this.getConfig();
    const pending = cfg.role === "client" ? await this.store.pendingCount() : 0;
    const lastSyncAt = await this.store.getMeta<string>("lastSyncAt");
    const peer = await this.store.getMeta<string>("lastPeer");
    let status: SyncStatus = this.state.status;
    if (cfg.role === "off") status = "off";
    else if (cfg.role === "hub") status = "hub";
    else if (status === "off" || status === "hub") status = "idle";
    this.set({ pending, lastSyncAt, status, peer });
  }

  /** Appelé par le PC principal après chaque échange réussi avec un appareil. */
  async notePeerExchange(name: string): Promise<void> {
    const at = new Date().toISOString();
    await this.store.setMeta("lastSyncAt", at);
    await this.store.setMeta("lastPeer", name);
    this.set({ lastSyncAt: at, peer: name });
  }

  // ------------------------------------------------------------ automatisme

  start(): void {
    const onOnline = () => this.schedule(1_000);
    const onOffline = () => {
      if (this.state.status === "idle" || this.state.status === "syncing") this.set({ status: "offline" });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    this.cleanup.push(() => window.removeEventListener("online", onOnline));
    this.cleanup.push(() => window.removeEventListener("offline", onOffline));
    this.cleanup.push(
      this.store.onChange(() => {
        void this.refresh();
        this.schedule(DEBOUNCE_MS);
      }),
    );
    const interval = setInterval(() => this.schedule(0), PERIODIC_MS);
    this.cleanup.push(() => clearInterval(interval));
    void this.refresh().then(() => this.schedule(2_000));
  }

  stop(): void {
    this.cleanup.forEach((c) => c());
    this.cleanup = [];
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  private schedule(delay: number) {
    this.timers.forEach(clearTimeout);
    this.timers = [setTimeout(() => void this.syncNow().catch(() => undefined), delay)];
  }

  // ------------------------------------------------------------ Wi-Fi (téléphone → PC)

  syncNow(): Promise<SyncResult> {
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<SyncResult> {
    const cfg = await this.getConfig();
    if (cfg.role !== "client") {
      await this.refresh();
      return { pushed: 0, pulled: 0 };
    }
    this.set({ status: "syncing", lastError: undefined });
    try {
      const r = await this.exchange(cfg);
      const lastSyncAt = new Date().toISOString();
      await this.store.setMeta("lastSyncAt", lastSyncAt);
      this.failures = 0;
      this.set({ status: "idle", lastSyncAt, pending: await this.store.pendingCount() });
      return r;
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError(String((e as Error)?.message ?? e));
      this.set({ status: err.offline ? "offline" : "error", lastError: err.message, pending: await this.store.pendingCount() });
      if (this.cleanup.length) this.schedule(BACKOFF_MS[Math.min(this.failures++, BACKOFF_MS.length - 1)]!);
      throw err;
    }
  }

  private async post(cfg: SyncConfig, body: LanRequest): Promise<LanResponse> {
    const sealed = await sealJson(cfg.code, body);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.fetchImpl(`${pcUrl(cfg.pcAddress)}${LAN_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: sealed,
        signal: ctrl.signal,
      });
    } catch {
      throw new SyncError("PC introuvable : vérifiez que le PC est allumé, FORDIV ouvert, et le même Wi-Fi", true);
    } finally {
      clearTimeout(t);
    }
    const text = await res.text();
    if (res.status === 403) throw new SyncError("Le PC refuse ce code d'association");
    if (!res.ok) throw new SyncError(`Le PC a répondu une erreur (${res.status}) ${text.slice(0, 120)}`);
    try {
      return await openJson<LanResponse>(cfg.code, text);
    } catch (e) {
      throw new SyncError(e instanceof PairingError ? e.message : "Réponse du PC illisible");
    }
  }

  private async exchange(cfg: SyncConfig): Promise<SyncResult> {
    let pushed = 0;
    let pulled = 0;
    for (let round = 0; round < 1000; round++) {
      const entries = await this.store.db.outbox.orderBy("queuedAt").limit(BATCH).toArray();
      const changes: Change[] = [];
      for (const e of entries) {
        const record = await this.store.db.entityTable(e.entity).get(e.id);
        if (record) changes.push({ entity: e.entity, record });
      }
      const since = (await this.store.getMeta<number>("pullCursor")) ?? 0;
      const res = await this.post(cfg, {
        protocol: LAN_PROTOCOL,
        deviceId: this.store.deviceId,
        deviceName: cfg.deviceName || "Téléphone",
        changes,
        since,
      });
      if (res.hubHlc) this.store.clock.receive(res.hubHlc);
      // ne retirer de la file que ce qui n'a pas été re-modifié pendant l'échange
      await this.store.db.transaction("rw", this.store.db.outbox, async () => {
        for (const e of entries) {
          const current = await this.store.db.outbox.get(e.key);
          if (current && current.hlc === e.hlc) await this.store.db.outbox.delete(e.key);
        }
      });
      pulled += await this.store.applyRemote(validateChanges(res.changes), async (db) => {
        await db.meta.put({ key: "pullCursor", value: res.cursor });
        await db.meta.put({ key: "lastPeer", value: res.hubName });
      });
      pushed += changes.length;
      this.set({ pending: await this.store.pendingCount(), peer: res.hubName });
      if (!entries.length && !res.hasMore) break;
    }
    return { pushed, pulled };
  }

  /** Vérifie qu'un PC FORDIV répond à cette adresse ; renvoie son nom. */
  async hello(address: string, timeoutMs = 4_000): Promise<string> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(`${pcUrl(address)}${LAN_HELLO_PATH}`, { signal: ctrl.signal });
      const body = (await res.json()) as { app?: string; name?: string };
      if (body.app !== "fordiv") throw new Error();
      return body.name ?? "PC FORDIV";
    } catch {
      throw new SyncError(`Aucun PC FORDIV à l'adresse ${address}`, true);
    } finally {
      clearTimeout(t);
    }
  }

  /**
   * Recherche le PC sur les réseaux Wi-Fi courants (box : 192.168.0.x / 1.x, partage de connexion…).
   * Renvoie la première adresse qui répond.
   */
  async discover(onProgress?: (done: number, total: number) => void): Promise<{ address: string; name: string } | null> {
    const prefixes = ["192.168.1", "192.168.0", "192.168.43", "192.168.8", "192.168.100", "192.168.2", "10.0.0", "172.20.10"];
    const targets = prefixes.flatMap((p) => Array.from({ length: 254 }, (_, i) => `${p}.${i + 1}`));
    let found: { address: string; name: string } | null = null;
    let done = 0;
    let next = 0;
    const worker = async () => {
      while (!found && next < targets.length) {
        const address = targets[next++]!;
        try {
          const name = await this.hello(address, 1_500);
          found ??= { address, name };
        } catch {
          /* pas ici */
        }
        onProgress?.(++done, targets.length);
      }
    };
    await Promise.all(Array.from({ length: 48 }, worker));
    return found;
  }

  // ------------------------------------------------------------ fichier d'échange

  /** Fichier d'échange chiffré : toutes les données de cet appareil. */
  async exportExchangeFile(): Promise<string> {
    const cfg = await this.getConfig();
    if (!normalizePairingCode(cfg.code)) throw new Error("Associez d'abord cet appareil (code d'association)");
    const file: ExchangeFile = {
      app: "fordiv",
      version: 1,
      deviceId: this.store.deviceId,
      deviceName: cfg.deviceName || "Appareil",
      exportedAt: new Date().toISOString(),
      changes: await this.store.snapshot(),
    };
    return sealJson(cfg.code, file);
  }

  /** Fusionne un fichier d'échange reçu d'un autre appareil. Renvoie le nombre de mises à jour. */
  async importExchangeFile(text: string): Promise<{ applied: number; from: string }> {
    const cfg = await this.getConfig();
    if (!normalizePairingCode(cfg.code)) throw new Error("Associez d'abord cet appareil (code d'association)");
    const file = await openJson<ExchangeFile>(cfg.code, text);
    if (file.app !== "fordiv") throw new Error("Ce fichier n'est pas un fichier d'échange FORDIV");
    let applied = 0;
    for (let i = 0; i < file.changes.length; i += 500) applied += await this.store.applyRemote(validateChanges(file.changes.slice(i, i + 500)));
    await this.notePeerExchange(`${file.deviceName} (fichier)`);
    return { applied, from: file.deviceName };
  }
}
