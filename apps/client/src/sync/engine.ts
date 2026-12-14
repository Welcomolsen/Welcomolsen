/**
 * Moteur de synchronisation de l'appareil.
 *
 *  - Optionnel : sans serveur configuré, l'application fonctionne normalement (statut « off »).
 *  - Déclenchement : bouton « Synchroniser », retour du réseau, toutes les 2 minutes,
 *    et quelques secondes après une modification locale.
 *  - Ordre : PUSH (vider la file d'envoi) puis PULL (récupérer les nouveautés).
 *  - Erreurs réseau : nouvel essai avec délai croissant (5 s → 5 min). Rien n'est perdu :
 *    la file d'envoi n'est vidée qu'après confirmation du serveur.
 */

import {
  MAX_PULL_BATCH,
  PROTOCOL_VERSION,
  type Change,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from "@fordiv/shared";
import type { Store } from "../db/store";

export interface SyncConfig {
  url: string;
  token: string;
  enabled: boolean;
}

export type SyncStatus = "off" | "idle" | "syncing" | "offline" | "error";

export interface SyncState {
  status: SyncStatus;
  pending: number;
  lastSyncAt?: string;
  lastError?: string;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const PUSH_BATCH = 200;
const PERIODIC_MS = 2 * 60_000;
const DEBOUNCE_MS = 4_000;
const BACKOFF_MS = [5_000, 15_000, 60_000, 5 * 60_000];

export class SyncError extends Error {
  constructor(
    message: string,
    readonly offline = false,
  ) {
    super(message);
  }
}

export class SyncEngine {
  private state: SyncState = { status: "off", pending: 0 };
  private subs = new Set<(s: SyncState) => void>();
  private running: Promise<SyncResult> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private failures = 0;
  private cleanup: (() => void)[] = [];

  constructor(
    private readonly store: Store,
    private readonly fetchImpl: FetchLike = (i, init) => fetch(i, init),
  ) {}

  // ------------------------------------------------------------ configuration

  async getConfig(): Promise<SyncConfig | null> {
    return (await this.store.getMeta<SyncConfig>("syncConfig")) ?? null;
  }

  async setConfig(cfg: SyncConfig): Promise<void> {
    const url = cfg.url.trim().replace(/\/+$/, "");
    if (cfg.enabled && !/^https?:\/\/.+/.test(url)) throw new Error("Adresse du serveur invalide (http://… ou https://…)");
    await this.store.setMeta("syncConfig", { ...cfg, url, token: cfg.token.trim() });
    await this.refresh();
  }

  /** Vérifie l'accès au serveur et la validité du jeton. */
  async testConnection(cfg: SyncConfig): Promise<void> {
    const url = cfg.url.trim().replace(/\/+$/, "");
    await this.request(`${url}/api/sync/pull?since=0&limit=1`, { headers: this.headers(cfg.token) });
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
    const pending = await this.store.pendingCount();
    const lastSyncAt = await this.store.getMeta<string>("lastSyncAt");
    const status: SyncStatus = !cfg?.enabled ? "off" : this.state.status === "off" ? "idle" : this.state.status;
    this.set({ pending, lastSyncAt, status });
  }

  // ------------------------------------------------------------ automatisme

  /** Démarre la synchro automatique (navigateur / Android). */
  start(): void {
    const onOnline = () => this.schedule(500);
    const onOffline = () => {
      if (this.state.status !== "off") this.set({ status: "offline" });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    this.cleanup.push(() => window.removeEventListener("online", onOnline));
    this.cleanup.push(() => window.removeEventListener("offline", onOffline));
    this.cleanup.push(this.store.onChange(() => {
      void this.refresh();
      this.schedule(DEBOUNCE_MS);
    }));
    const interval = setInterval(() => this.schedule(0), PERIODIC_MS);
    this.cleanup.push(() => clearInterval(interval));
    void this.refresh().then(() => this.schedule(1_000));
  }

  stop(): void {
    this.cleanup.forEach((c) => c());
    this.cleanup = [];
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  private schedule(delay: number) {
    this.timers.forEach(clearTimeout);
    this.timers = [
      setTimeout(() => {
        this.syncNow().catch(() => undefined);
      }, delay),
    ];
  }

  // ------------------------------------------------------------ synchro

  /** Lance une synchronisation complète (une seule à la fois). */
  syncNow(): Promise<SyncResult> {
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async run(): Promise<SyncResult> {
    const cfg = await this.getConfig();
    if (!cfg?.enabled || !cfg.url) {
      this.set({ status: "off" });
      return { pushed: 0, pulled: 0 };
    }
    this.set({ status: "syncing", lastError: undefined });
    try {
      const pushed = await this.push(cfg);
      const pulled = await this.pull(cfg);
      const lastSyncAt = new Date().toISOString();
      await this.store.setMeta("lastSyncAt", lastSyncAt);
      this.failures = 0;
      this.set({ status: "idle", lastSyncAt, pending: await this.store.pendingCount() });
      return { pushed, pulled };
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError(String((e as Error)?.message ?? e));
      this.set({ status: err.offline ? "offline" : "error", lastError: err.message, pending: await this.store.pendingCount() });
      const delay = BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]!;
      this.failures++;
      if (this.cleanup.length) this.schedule(delay);
      throw err;
    }
  }

  private headers(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  }

  private async request<T>(url: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, init);
    } catch {
      throw new SyncError("Serveur injoignable (pas de réseau ?)", true);
    }
    if (res.status === 401) throw new SyncError("Jeton de synchronisation refusé par le serveur");
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new SyncError(body.error ?? `Erreur serveur (${res.status})`);
    }
    return (await res.json()) as T;
  }

  private async push(cfg: SyncConfig): Promise<number> {
    let total = 0;
    for (;;) {
      const entries = await this.store.db.outbox.orderBy("queuedAt").limit(PUSH_BATCH).toArray();
      if (!entries.length) return total;
      const changes: Change[] = [];
      for (const e of entries) {
        const record = await this.store.db.entityTable(e.entity).get(e.id);
        if (record) changes.push({ entity: e.entity, record });
      }
      const body: PushRequest = { protocol: PROTOCOL_VERSION, deviceId: this.store.deviceId, changes };
      const res = await this.request<PushResponse>(`${cfg.url}/api/sync/push`, {
        method: "POST",
        headers: this.headers(cfg.token),
        body: JSON.stringify(body),
      });
      if (res.serverHlc) this.store.clock.receive(res.serverHlc);
      // ne retirer de la file que ce qui n'a pas été re-modifié pendant l'envoi
      await this.store.db.transaction("rw", this.store.db.outbox, async () => {
        for (const e of entries) {
          const current = await this.store.db.outbox.get(e.key);
          if (current && current.hlc === e.hlc) await this.store.db.outbox.delete(e.key);
        }
      });
      total += changes.length;
      this.set({ pending: await this.store.pendingCount() });
    }
  }

  private async pull(cfg: SyncConfig): Promise<number> {
    let total = 0;
    let cursor = (await this.store.getMeta<number>("pullCursor")) ?? 0;
    for (;;) {
      const qs = `since=${cursor}&limit=${MAX_PULL_BATCH}&deviceId=${encodeURIComponent(this.store.deviceId)}`;
      const res = await this.request<PullResponse>(`${cfg.url}/api/sync/pull?${qs}`, { headers: this.headers(cfg.token) });
      const next = res.cursor;
      // les données et le curseur sont enregistrés ensemble (reprise sûre après coupure)
      total += await this.store.applyRemote(res.changes, async (db) => {
        await db.meta.put({ key: "pullCursor", value: next });
      });
      cursor = next;
      if (!res.hasMore) return total;
    }
  }
}
