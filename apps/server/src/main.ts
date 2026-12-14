import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { buildApp } from "./app";
import { SyncStore } from "./store";

const token = process.env.SYNC_TOKEN ?? "";
const dbPath = process.env.DB_PATH ?? "./data/fordiv.db";
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "0.0.0.0";
const corsOrigins = (process.env.CORS_ORIGINS ?? "*").split(",").map((s) => s.trim()).filter(Boolean);

if (!token) {
  console.error("Variable SYNC_TOKEN manquante (au moins 16 caractères). Exemple : SYNC_TOKEN=$(openssl rand -hex 24)");
  process.exit(1);
}

mkdirSync(dirname(dbPath), { recursive: true });
const store = new SyncStore(dbPath);
const app = await buildApp({ store, token, corsOrigins, logger: true });

const shutdown = async () => {
  await app.close();
  store.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port, host });
