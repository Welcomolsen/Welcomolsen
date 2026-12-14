/**
 * Stockage serveur de la synchronisation, sur SQLite (module intégré `node:sqlite`,
 * aucune dépendance native). Un seul fichier `fordiv.db`, facile à sauvegarder.
 *
 * Table `records` : dernière version connue de chaque enregistrement.
 * Chaque écriture reçoit un numéro de séquence croissant (`seq`) ; un appareil
 * récupère les changements avec `seq > curseur`.
 */

import { DatabaseSync } from "node:sqlite";
import type { Change, PulledChange, PushRequest, PushResponse } from "@fordiv/shared";

export class SyncStore {
  private db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS records (
        entity  TEXT    NOT NULL,
        id      TEXT    NOT NULL,
        hlc     TEXT    NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        data    TEXT    NOT NULL,
        seq     INTEGER NOT NULL,
        device  TEXT    NOT NULL,
        PRIMARY KEY (entity, id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS records_seq ON records(seq);
      CREATE TABLE IF NOT EXISTS devices (
        id        TEXT PRIMARY KEY,
        last_push TEXT,
        last_pull TEXT
      );
    `);
  }

  /** Applique un lot de changements en « dernier écrit gagne », de façon atomique. */
  push(req: PushRequest): PushResponse {
    const get = this.db.prepare("SELECT hlc FROM records WHERE entity = ? AND id = ?");
    const upsert = this.db.prepare(`
      INSERT INTO records (entity, id, hlc, deleted, data, seq, device) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entity, id) DO UPDATE SET hlc = excluded.hlc, deleted = excluded.deleted,
        data = excluded.data, seq = excluded.seq, device = excluded.device`);
    let applied = 0;
    let skipped = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      let seq = this.maxSeq();
      for (const { entity, record } of req.changes) {
        const current = get.get(entity, record.id) as { hlc: string } | undefined;
        if (current && current.hlc >= record.hlc) {
          skipped++;
          continue;
        }
        seq += 1;
        upsert.run(entity, record.id, record.hlc, record.deleted ? 1 : 0, JSON.stringify(record), seq, req.deviceId);
        applied++;
      }
      this.touchDevice(req.deviceId, "last_push");
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    return { applied, skipped, serverHlc: this.maxHlc() };
  }

  /** Changements postérieurs au curseur, dans l'ordre de séquence. */
  pull(since: number, limit: number, deviceId?: string): { changes: PulledChange[]; cursor: number; hasMore: boolean } {
    const rows = this.db
      .prepare("SELECT entity, data, seq FROM records WHERE seq > ? ORDER BY seq LIMIT ?")
      .all(since, limit + 1) as { entity: Change["entity"]; data: string; seq: number }[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    if (deviceId) this.touchDevice(deviceId, "last_pull");
    return {
      changes: page.map((r) => ({ entity: r.entity, record: JSON.parse(r.data), seq: r.seq })),
      cursor: page.length ? page[page.length - 1]!.seq : since,
      hasMore,
    };
  }

  stats() {
    const counts = this.db.prepare("SELECT entity, COUNT(*) AS n FROM records GROUP BY entity").all() as { entity: string; n: number }[];
    const devices = this.db.prepare("SELECT id, last_push, last_pull FROM devices ORDER BY id").all();
    return { seq: this.maxSeq(), counts: Object.fromEntries(counts.map((c) => [c.entity, c.n])), devices };
  }

  close() {
    this.db.close();
  }

  private maxSeq(): number {
    const r = this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS s FROM records").get() as { s: number };
    return r.s;
  }

  private maxHlc(): string | null {
    const r = this.db.prepare("SELECT MAX(hlc) AS h FROM records").get() as { h: string | null };
    return r.h;
  }

  private touchDevice(id: string, col: "last_push" | "last_pull") {
    this.db
      .prepare(`INSERT INTO devices (id, ${col}) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET ${col} = excluded.${col}`)
      .run(id, new Date().toISOString());
  }
}
