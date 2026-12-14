import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { HybridClock, PROTOCOL_VERSION, type Client } from "@fordiv/shared";
import { buildApp } from "../src/app";
import { SyncStore } from "../src/store";

const TOKEN = "test-token-0123456789";
const auth = { authorization: `Bearer ${TOKEN}` };

let app: FastifyInstance;
beforeEach(async () => {
  app = await buildApp({ store: new SyncStore(), token: TOKEN, corsOrigins: ["*"] });
});
afterEach(() => app.close());

const client = (id: string, name: string, hlc: string): Client => ({ id, hlc, name, phone: "", note: "" });
const push = (deviceId: string, records: Client[]) =>
  app.inject({ method: "POST", url: "/api/sync/push", headers: auth, payload: { protocol: PROTOCOL_VERSION, deviceId, changes: records.map((record) => ({ entity: "clients", record })) } });
const pull = (since = 0, limit = 500) => app.inject({ method: "GET", url: `/api/sync/pull?since=${since}&limit=${limit}`, headers: auth });

describe("serveur de synchro", () => {
  it("refuse les requêtes sans jeton valide", async () => {
    expect((await app.inject({ method: "GET", url: "/api/sync/pull" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/sync/pull", headers: { authorization: "Bearer mauvais-jeton-xxxxx" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
  });

  it("applique le dernier écrit (HLC) et ignore les versions plus anciennes", async () => {
    const a = new HybridClock("devA", () => 1000);
    const b = new HybridClock("devB", () => 2000);
    const older = client("c1", "Ancien nom", a.tick());
    const newer = client("c1", "Nouveau nom", b.tick());
    expect((await push("devB", [newer])).json()).toMatchObject({ applied: 1, skipped: 0 });
    expect((await push("devA", [older])).json()).toMatchObject({ applied: 0, skipped: 1 });
    const body = (await pull()).json();
    expect(body.changes).toHaveLength(1);
    expect(body.changes[0].record.name).toBe("Nouveau nom");
  });

  it("est idempotent : renvoyer le même lot ne change rien", async () => {
    const r = client("c1", "X", new HybridClock("devA").tick());
    await push("devA", [r]);
    expect((await push("devA", [r])).json()).toMatchObject({ applied: 0, skipped: 1 });
    expect((await pull()).json().cursor).toBe(1);
  });

  it("pagine avec un curseur", async () => {
    const c = new HybridClock("devA");
    await push("devA", Array.from({ length: 5 }, (_, i) => client(`c${i}`, `C${i}`, c.tick())));
    const p1 = (await pull(0, 2)).json();
    expect(p1).toMatchObject({ cursor: 2, hasMore: true });
    const p2 = (await pull(p1.cursor, 10)).json();
    expect(p2.changes.map((x: { record: Client }) => x.record.id)).toEqual(["c2", "c3", "c4"]);
    expect(p2.hasMore).toBe(false);
  });

  it("rejette une requête mal formée", async () => {
    const res = await app.inject({ method: "POST", url: "/api/sync/push", headers: auth, payload: { protocol: PROTOCOL_VERSION, deviceId: "devA", changes: [{ entity: "pirate", record: {} }] } });
    expect(res.statusCode).toBe(400);
  });
});
