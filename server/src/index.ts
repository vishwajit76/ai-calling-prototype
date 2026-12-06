import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { makeGemini } from "./gemini.js";

const cfg = loadConfig();
const db = openDb(cfg.dataDir);
const gemini = makeGemini(cfg.apiKey, cfg.liveModel, cfg.textModel);
const app = await buildApp({
  db, live: gemini.connect, text: gemini.text, liveModel: cfg.liveModel, textModel: cfg.textModel,
  maxCallSeconds: cfg.maxCallSeconds, maxConcurrentCalls: cfg.maxConcurrentCalls, callsPerIpPerHour: cfg.callsPerIpPerHour,
  webDist: fileURLToPath(new URL("../../web/dist", import.meta.url)),
});

const purge = () => { const n = db.purgeIdle(24 * 3600_000); if (n) console.log(`purged ${n} idle workspaces`); };
purge();
setInterval(purge, 3600_000).unref();

await app.listen({ port: cfg.port, host: process.env.HOST || "0.0.0.0" });
console.log(`Cora Call server on :${cfg.port} (live=${cfg.liveModel}, text=${cfg.textModel})`);
