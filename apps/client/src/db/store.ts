/**
 * Base locale de l'appareil (IndexedDB via Dexie) : c'est la SOURCE DE VÉRITÉ.
 * L'interface lit et écrit uniquement ici, jamais sur le réseau.
 *
 * Toute écriture passe par `Store.write()` qui, dans UNE transaction :
 *  - attribue un horodatage HLC à l'enregistrement,
 *  - l'enregistre dans sa table,
 *  - l'ajoute à la file d'envoi (outbox) pour la prochaine synchro.
 * Si l'appli est fermée en plein milieu, soit tout est écrit, soit rien.
 */

import Dexie, { type Table } from "dexie";
import {
  COUNTER_CLIENT_ID,
  ENTITIES,
  HLC_ZERO,
  HybridClock,
  SEED_LOCATIONS,
  SEED_PRODUCTS,
  type AnyRecord,
  type Change,
  type Client,
  type PulledChange,
  type EntityMap,
  type EntityName,
  type Expense,
  type Location,
  type Lot,
  type Payment,
  type Product,
  type Sale,
  type StockMove,
  type User,
} from "@fordiv/shared";

export interface OutboxEntry {
  /** `${entity}:${id}` — plusieurs modifications du même enregistrement n'en font qu'une. */
  key: string;
  entity: EntityName;
  id: string;
  hlc: string;
  queuedAt: number;
}

/** Journal local des modifications, numérotées : sert au PC principal pour servir les autres appareils. */
export interface ChangelogEntry {
  key: string;
  entity: EntityName;
  id: string;
  seq: number;
}

export interface MetaEntry {
  key: string;
  value: unknown;
}

export class FordivDB extends Dexie {
  users!: Table<User, string>;
  locations!: Table<Location, string>;
  products!: Table<Product, string>;
  clients!: Table<Client, string>;
  lots!: Table<Lot, string>;
  stockMoves!: Table<StockMove, string>;
  sales!: Table<Sale, string>;
  payments!: Table<Payment, string>;
  expenses!: Table<Expense, string>;
  outbox!: Table<OutboxEntry, string>;
  meta!: Table<MetaEntry, string>;
  changelog!: Table<ChangelogEntry, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      users: "id",
      locations: "id, code",
      products: "id, name",
      clients: "id, name",
      lots: "id, variantId, expDate",
      stockMoves: "id, lotId, variantId, locationId, at",
      sales: "id, at, clientId",
      payments: "id, at, clientId",
      expenses: "id, at",
      outbox: "key, queuedAt",
      meta: "key",
    });
    this.version(2)
      .stores({ changelog: "key, seq" })
      .upgrade(async (tx) => {
        let seq = 0;
        for (const entity of ENTITIES) {
          const rows = (await tx.table(entity).toArray()) as AnyRecord[];
          for (const r of rows) {
            if (r.hlc === HLC_ZERO) continue;
            seq += 1;
            await tx.table("changelog").put({ key: `${entity}:${r.id}`, entity, id: r.id, seq });
          }
        }
        await tx.table("meta").put({ key: "seq", value: seq });
      });
  }

  /** Accès générique (synchro) à la table d'une entité. */
  entityTable(name: EntityName): Table<AnyRecord, string> {
    return this.table(name) as Table<AnyRecord, string>;
  }
}

/** Écrivain transactionnel passé à `Store.write()`. */
export interface Writer {
  db: FordivDB;
  /** Enregistre (création ou modification) et met en file d'envoi. Renvoie l'enregistrement horodaté. */
  put<K extends EntityName>(entity: K, record: Omit<EntityMap[K], "hlc"> & { hlc?: string }): Promise<EntityMap[K]>;
  /** Suppression logique (propagée aux autres appareils). */
  remove(entity: EntityName, id: string): Promise<void>;
}

const ALL_TABLES = [...ENTITIES, "outbox", "meta", "changelog"];

export type ChangeListener = () => void;

export class Store {
  private listeners = new Set<ChangeListener>();

  private constructor(
    readonly db: FordivDB,
    readonly deviceId: string,
    readonly clock: HybridClock,
  ) {}

  static async open(name = "fordiv", now?: () => number): Promise<Store> {
    const db = new FordivDB(name);
    await db.open();
    let deviceId = (await db.meta.get("deviceId"))?.value as string | undefined;
    if (!deviceId) {
      deviceId = `d${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      await db.meta.put({ key: "deviceId", value: deviceId });
    }
    const clock = new HybridClock(deviceId, now);
    // l'horloge reprend au-delà du dernier horodatage émis, même si l'heure système a reculé
    const last = (await db.meta.get("hlc"))?.value as string | undefined;
    if (last) clock.receive(last);
    const store = new Store(db, deviceId, clock);
    store.queueing = (await db.meta.get("syncRole"))?.value !== "hub";
    await store.seedIfEmpty();
    return store;
  }

  onChange(fn: ChangeListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Exécute `fn` dans une transaction unique sur toutes les tables. */
  async write<T>(fn: (w: Writer) => Promise<T>): Promise<T> {
    const result = await this.db.transaction("rw", ALL_TABLES, async () => {
      let lastHlc: string | null = null;
      const writer: Writer = {
        db: this.db,
        put: async (entity, record) => {
          const hlc = this.clock.tick();
          const full = { ...record, hlc } as unknown as AnyRecord;
          await this.db.entityTable(entity).put(full);
          await this.queue(entity, full.id, hlc);
          lastHlc = hlc;
          return full as never;
        },
        remove: async (entity, id) => {
          const current = await this.db.entityTable(entity).get(id);
          if (!current) return;
          const hlc = this.clock.tick();
          await this.db.entityTable(entity).put({ ...current, hlc, deleted: true });
          await this.queue(entity, id, hlc);
          lastHlc = hlc;
        },
      };
      const out = await fn(writer);
      if (lastHlc) await this.db.meta.put({ key: "hlc", value: lastHlc });
      return out;
    });
    this.listeners.forEach((l) => l());
    return result;
  }

  /** Faux sur le PC principal : il n'envoie rien, ce sont les autres appareils qui viennent à lui. */
  queueing = true;

  private async logChange(entity: EntityName, id: string) {
    const seq = (((await this.db.meta.get("seq"))?.value as number | undefined) ?? 0) + 1;
    await this.db.meta.put({ key: "seq", value: seq });
    await this.db.changelog.put({ key: `${entity}:${id}`, entity, id, seq });
  }

  /** Modifications de cet appareil (locales ou reçues) postérieures au curseur `since`. */
  async changesSince(since: number, limit: number): Promise<{ changes: PulledChange[]; cursor: number; hasMore: boolean }> {
    const entries = await this.db.changelog.where("seq").above(since).limit(limit + 1).toArray();
    const hasMore = entries.length > limit;
    const page = entries.slice(0, limit);
    const changes: PulledChange[] = [];
    for (const e of page) {
      const record = await this.db.entityTable(e.entity).get(e.id);
      if (record) changes.push({ entity: e.entity, record, seq: e.seq });
    }
    return { changes, cursor: page.length ? page[page.length - 1]!.seq : since, hasMore };
  }

  /** Tous les enregistrements (fichier d'échange). */
  async snapshot(): Promise<Change[]> {
    const out: Change[] = [];
    for (const entity of ENTITIES) for (const record of await this.db.entityTable(entity).toArray()) out.push({ entity, record });
    return out;
  }

  async maxHlc(): Promise<string | null> {
    return ((await this.db.meta.get("hlc"))?.value as string | undefined) ?? null;
  }

  private async queue(entity: EntityName, id: string, hlc: string) {
    await this.logChange(entity, id);
    if (!this.queueing) return;
    const key = `${entity}:${id}`;
    const existing = await this.db.outbox.get(key);
    await this.db.outbox.put({ key, entity, id, hlc, queuedAt: existing?.queuedAt ?? Date.now() });
  }

  /**
   * Applique des changements reçus du serveur : « dernier écrit gagne ».
   * Un enregistrement local plus récent (pas encore envoyé) est conservé et partira au prochain push.
   */
  async applyRemote(changes: Change[], extra?: (tx: FordivDB) => Promise<void>): Promise<number> {
    let applied = 0;
    await this.db.transaction("rw", ALL_TABLES, async () => {
      let maxHlc = "";
      for (const { entity, record } of changes) {
        const table = this.db.entityTable(entity);
        const local = (await table.get(record.id)) as AnyRecord | undefined;
        if (!local || record.hlc > local.hlc) {
          await table.put(record);
          await this.logChange(entity, record.id);
          applied++;
          const key = `${entity}:${record.id}`;
          const pending = await this.db.outbox.get(key);
          if (pending && pending.hlc <= record.hlc) await this.db.outbox.delete(key);
        }
        if (record.hlc > maxHlc) maxHlc = record.hlc;
      }
      if (maxHlc) {
        this.clock.receive(maxHlc);
        await this.db.meta.put({ key: "hlc", value: this.clock.tick() });
      }
      if (extra) await extra(this.db);
    });
    if (applied) this.listeners.forEach((l) => l());
    return applied;
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.meta.put({ key, value });
  }

  /** Numéro de vente unique sans réseau : préfixe de l'appareil + compteur local. */
  async nextSaleNumber(): Promise<string> {
    return this.db.transaction("rw", this.db.meta, async () => {
      const prefix = ((await this.getMeta<string>("salePrefix")) ?? this.deviceId.slice(1, 4)).toUpperCase();
      const n = ((await this.getMeta<number>("saleCounter")) ?? 0) + 1;
      await this.setMeta("saleCounter", n);
      return `${prefix}-${String(n).padStart(4, "0")}`;
    });
  }

  pendingCount(): Promise<number> {
    return this.db.outbox.count();
  }

  close() {
    this.db.close();
  }

  /**
   * Premier lancement : catalogue et lieux (aucun compte : créé par la gestionnaire).
   * Identifiants fixes + HLC_ZERO ⇒ identiques sur tous les appareils, rien à envoyer.
   */
  private async seedIfEmpty() {
    if (await this.getMeta("seeded")) return;
    const counter: Client = { id: COUNTER_CLIENT_ID, hlc: HLC_ZERO, name: "Client comptoir", phone: "", note: "" };
    await this.db.transaction("rw", ALL_TABLES, async () => {
      const addMissing = async (entity: EntityName, records: AnyRecord[]) => {
        for (const r of records) if (!(await this.db.entityTable(entity).get(r.id))) await this.db.entityTable(entity).put(r);
      };
      await addMissing("locations", SEED_LOCATIONS);
      await addMissing("products", SEED_PRODUCTS);
      await addMissing("clients", [counter]);
      await this.setMeta("seeded", true);
    });
  }
}

/** Filtre les enregistrements supprimés. */
export const alive = <T extends { deleted?: boolean }>(rows: T[]): T[] => rows.filter((r) => !r.deleted);
