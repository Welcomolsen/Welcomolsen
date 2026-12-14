/**
 * PC principal : traite les échanges des téléphones arrivant par le Wi-Fi local.
 * Le petit serveur HTTP tourne dans l'application Windows (Electron, processus principal)
 * et transmet chaque requête ici, où se trouve la base locale.
 */
import {
  LAN_PROTOCOL,
  MAX_PULL_BATCH,
  PairingError,
  ProtocolError,
  openJson,
  sealJson,
  validateChanges,
  type LanRequest,
  type LanResponse,
} from "@fordiv/shared";
import type { SyncEngine } from "./engine";

export interface HubReply {
  status: number;
  body: string;
}

export async function handleLanRequest(engine: SyncEngine, body: string): Promise<HubReply> {
  const cfg = await engine.getConfig();
  if (cfg.role !== "hub") return { status: 503, body: "Ce PC n'est pas le poste principal" };
  let req: LanRequest;
  try {
    req = await openJson<LanRequest>(cfg.code, body);
  } catch (e) {
    return { status: 403, body: e instanceof PairingError ? e.message : "Refusé" };
  }
  try {
    if (req.protocol !== LAN_PROTOCOL) throw new ProtocolError("Versions de FORDIV différentes : mettez à jour les deux appareils");
    const changes = validateChanges(req.changes);
    const since = Number.isInteger(req.since) && req.since >= 0 ? req.since : 0;
    const applied = changes.length ? await engine.store.applyRemote(changes) : 0;
    const page = await engine.store.changesSince(since, MAX_PULL_BATCH);
    await engine.notePeerExchange(String(req.deviceName || "Téléphone").slice(0, 60));
    const res: LanResponse = {
      applied,
      changes: page.changes,
      cursor: page.cursor,
      hasMore: page.hasMore,
      hubName: cfg.deviceName || "PC FORDIV",
      hubHlc: await engine.store.maxHlc(),
    };
    return { status: 200, body: await sealJson(cfg.code, res) };
  } catch (e) {
    return { status: 400, body: (e as Error).message };
  }
}
