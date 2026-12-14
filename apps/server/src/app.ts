import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { timingSafeEqual } from "node:crypto";
import { MAX_PULL_BATCH, PROTOCOL_VERSION, ProtocolError, validatePush } from "@fordiv/shared";
import type { SyncStore } from "./store";

export interface AppOptions {
  store: SyncStore;
  /** Jeton partagé configuré sur chaque appareil (Paramètres › Synchronisation). */
  token: string;
  /** Origines web autorisées (CORS). `*` pour tout autoriser. */
  corsOrigins: string[];
  logger?: boolean;
}

function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  if (opts.token.length < 16) throw new Error("SYNC_TOKEN doit faire au moins 16 caractères");
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 20 * 1024 * 1024 });

  await app.register(cors, {
    origin: opts.corsOrigins.includes("*") ? true : opts.corsOrigins,
    allowedHeaders: ["Authorization", "Content-Type"],
    methods: ["GET", "POST"],
  });

  app.get("/api/health", async () => ({ ok: true, protocol: PROTOCOL_VERSION }));

  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS" || req.url === "/api/health") return;
    if (!tokenMatches(req.headers.authorization, opts.token)) {
      return reply.code(401).send({ error: "Jeton de synchronisation invalide" });
    }
  });

  app.post("/api/sync/push", async (req, reply) => {
    try {
      return opts.store.push(validatePush(req.body));
    } catch (e) {
      if (e instanceof ProtocolError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  app.get<{ Querystring: { since?: string; limit?: string; deviceId?: string } }>("/api/sync/pull", async (req, reply) => {
    const since = Number(req.query.since ?? 0);
    const limit = Math.min(Number(req.query.limit ?? MAX_PULL_BATCH), MAX_PULL_BATCH);
    if (!Number.isInteger(since) || since < 0 || !Number.isInteger(limit) || limit < 1) {
      return reply.code(400).send({ error: "Paramètres since/limit invalides" });
    }
    return opts.store.pull(since, limit, req.query.deviceId);
  });

  app.get("/api/sync/stats", async () => opts.store.stats());

  return app;
}
