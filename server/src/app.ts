import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { WebSocket } from "ws";
import { z } from "zod";
import { Resampler, bytesToPcm, mulawDecode, mulawEncode, pcmToBytes } from "./audio.js";
import { startCall, type CallDeps } from "./call.js";
import type { Db } from "./db.js";
import { SAMPLE_LINES } from "./seed.js";
import { AgentSchema, FaqSchema, MAX_FAQS, VOICES, type CallEvent } from "./types.js";

export type AppDeps = CallDeps & {
  db: Db; textModel: string; maxConcurrentCalls: number; callsPerIpPerHour: number; webDist?: string;
};

const WS_ID = z.string().uuid();
const MAX_WS_MSG = 64 * 1024;
const isLoopback = (a: string) => a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function buildApp(deps: AppDeps) {
  const { db } = deps;
  // X-Forwarded-For is honoured only when the direct peer is a loopback proxy.
  const app = Fastify({ bodyLimit: 64 * 1024, trustProxy: (addr) => isLoopback(addr), logger: false });
  await app.register(websocket, { options: { maxPayload: MAX_WS_MSG } });

  // ---- limits (per process; ponytail: in-memory, move to Redis if this ever runs on >1 instance)
  let activeCalls = 0;
  const ipHits = new Map<string, number[]>();
  function admitCall(ip: string): string | null {
    if (activeCalls >= deps.maxConcurrentCalls) return "BUSY";
    const now = Date.now();
    const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < 3600_000);
    if (hits.length >= deps.callsPerIpPerHour) { ipHits.set(ip, hits); return "RATE_LIMIT"; }
    hits.push(now);
    ipHits.set(ip, hits);
    activeCalls++;
    return null;
  }
  const releaseCall = () => { activeCalls = Math.max(0, activeCalls - 1); };

  // ---- carrier-call monitors, per workspace
  const monitors = new Map<string, Set<WebSocket>>();
  const broadcast = (ws: string, ev: CallEvent) => {
    for (const s of monitors.get(ws) ?? []) if (s.readyState === 1) s.send(JSON.stringify(ev));
  };

  const workspaceOf = (req: FastifyRequest): string => {
    const raw = (req.headers["x-workspace"] as string | undefined) ?? (req.query as Record<string, string>)?.workspace;
    const p = WS_ID.safeParse(raw);
    if (!p.success) throw new HttpError(400, "BAD_WORKSPACE", "x-workspace must be a uuid");
    db.touchWorkspace(p.data);
    return p.data;
  };

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: { code: "INVALID", message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") } });
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) console.error(err);
    return reply.status(status).send({ error: { code: status === 500 ? "INTERNAL" : "BAD_REQUEST", message: status === 500 ? "Internal error" : err.message } });
  });

  app.get("/healthz", async () => ({ ok: true, model: deps.liveModel }));

  app.get("/api/config", async (req) => {
    const ws = workspaceOf(req);
    return {
      agent: db.getAgent(ws), models: { live: deps.liveModel, text: deps.textModel },
      limits: { maxCallSeconds: deps.maxCallSeconds }, voices: VOICES,
      demo: { orders: db.listOrders(ws), sampleLines: SAMPLE_LINES },
    };
  });
  app.put("/api/agent", async (req) => {
    const ws = workspaceOf(req);
    const a = AgentSchema.parse(req.body);
    db.setAgent(ws, a);
    return a;
  });
  app.get("/api/knowledge", async (req) => db.listFaqs(workspaceOf(req)));
  app.post("/api/knowledge", async (req, reply) => {
    const ws = workspaceOf(req);
    const f = FaqSchema.parse(req.body);
    if (db.countFaqs(ws) >= MAX_FAQS) throw new HttpError(409, "FAQ_LIMIT", `At most ${MAX_FAQS} FAQs per workspace`);
    return reply.status(201).send(db.addFaq(ws, f.question, f.answer));
  });
  app.put<{ Params: { id: string } }>("/api/knowledge/:id", async (req) => {
    const ws = workspaceOf(req);
    const f = FaqSchema.parse(req.body);
    if (!db.updateFaq(ws, req.params.id, f.question, f.answer)) throw new HttpError(404, "NOT_FOUND", "FAQ not found");
    return { id: req.params.id, ...f };
  });
  app.delete<{ Params: { id: string } }>("/api/knowledge/:id", async (req, reply) => {
    if (!db.deleteFaq(workspaceOf(req), req.params.id)) throw new HttpError(404, "NOT_FOUND", "FAQ not found");
    return reply.status(204).send();
  });
  app.get("/api/tickets", async (req) => db.listTickets(workspaceOf(req)));
  app.get("/api/calls", async (req) => db.listCalls(workspaceOf(req)));
  app.get<{ Params: { id: string } }>("/api/calls/:id", async (req) => {
    const c = db.getCall(workspaceOf(req), req.params.id);
    if (!c) throw new HttpError(404, "NOT_FOUND", "Call not found");
    return c;
  });
  app.post("/api/reset", async (req) => {
    const ws = workspaceOf(req);
    db.resetWorkspace(ws);
    return { ok: true };
  });

  app.post("/api/carrier/twiml", async (req, reply) => {
    const ws = workspaceOf(req);
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost").replace(/[^A-Za-z0-9.:-]/g, "");
    return reply.type("text/xml").send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="wss://${host}/ws/carrier/twilio?workspace=${ws}"/></Connect></Response>`);
  });

  // ---- WebSockets
  const wsWorkspace = (req: FastifyRequest) => {
    const p = WS_ID.safeParse((req.query as Record<string, string>)?.workspace);
    if (!p.success) return null;
    db.touchWorkspace(p.data);
    return p.data;
  };
  const refuse = (socket: WebSocket, message: string) => {
    socket.send(JSON.stringify({ type: "status", state: "error", message }));
    socket.send(JSON.stringify({ type: "ended", reason: "error" }));
    socket.close(1008, message.slice(0, 100));
  };

  app.get("/ws/call", { websocket: true }, (socket, req) => {
    const ws = wsWorkspace(req);
    if (!ws) return refuse(socket, "workspace query parameter must be a uuid");
    const denied = admitCall(req.ip);
    if (denied) return refuse(socket, denied === "BUSY" ? "All lines are busy, try again in a minute." : "Hourly call limit reached for your network.");
    const send = (data: string | Buffer) => { if (socket.readyState === 1) socket.send(data); };
    const call = startCall(deps, {
      workspace: ws, channel: "web",
      emit: (ev) => send(JSON.stringify(ev)),
      emitAudio: (b) => send(b),
      onDone: () => { releaseCall(); if (socket.readyState === 1) socket.close(1000); },
    });
    let odd: Buffer | null = null; // keep PCM16 sample alignment across arbitrary chunk sizes
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        let b = odd ? Buffer.concat([odd, data]) : data;
        odd = b.length % 2 ? b.subarray(b.length - 1) : null;
        if (odd) b = b.subarray(0, b.length - 1);
        if (b.length) call.pushAudio(b);
        return;
      }
      try { if (JSON.parse(data.toString()).type === "end") void call.end("user"); } catch { /* ignore junk */ }
    });
    socket.on("close", () => void call.end("user"));
  });

  app.get("/ws/carrier/twilio", { websocket: true }, (socket, req) => {
    const ws = wsWorkspace(req);
    if (!ws) return socket.close(1008, "workspace");
    let streamSid = "";
    let call: ReturnType<typeof startCall> | null = null;
    const up = new Resampler(8000, 16000);
    const down = new Resampler(24000, 8000);
    const send = (o: object) => { if (socket.readyState === 1) socket.send(JSON.stringify(o)); };
    socket.on("message", (data: Buffer) => {
      let m: { event?: string; start?: { streamSid?: string }; streamSid?: string; media?: { payload?: string } };
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.event === "start" && !call) {
        streamSid = m.start?.streamSid ?? m.streamSid ?? "";
        const denied = admitCall(req.ip);
        if (denied) { socket.close(1013, denied); return; }
        call = startCall(deps, {
          workspace: ws, channel: "carrier",
          emit: (ev) => broadcast(ws, ev),
          emitAudio: (b) => {
            const pcm8 = down.process(bytesToPcm(b));
            if (pcm8.length) send({ event: "media", streamSid, media: { payload: mulawEncode(pcm8).toString("base64") } });
          },
          onInterrupted: () => { down.reset(); send({ event: "clear", streamSid }); },
          onDone: () => { releaseCall(); if (socket.readyState === 1) socket.close(1000); },
        });
      } else if (m.event === "media" && call && m.media?.payload) {
        call.pushAudio(pcmToBytes(up.process(mulawDecode(Buffer.from(m.media.payload, "base64")))));
      } else if (m.event === "stop") {
        void call?.end("user");
      }
    });
    socket.on("close", () => void call?.end("user"));
  });

  app.get("/ws/monitor", { websocket: true }, (socket, req) => {
    const ws = wsWorkspace(req);
    if (!ws) return socket.close(1008, "workspace");
    const set = monitors.get(ws) ?? new Set();
    set.add(socket);
    monitors.set(ws, set);
    socket.on("close", () => { set.delete(socket); if (!set.size) monitors.delete(ws); });
  });

  // ---- built frontend, with SPA fallback
  const spa = !!deps.webDist && existsSync(deps.webDist);
  if (spa) await app.register(fastifyStatic, { root: resolve(deps.webDist!), wildcard: false });
  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    if (spa && req.method === "GET" && !req.url.startsWith("/api") && !req.url.startsWith("/ws")) return reply.sendFile("index.html");
    return reply.status(404).send({ error: { code: "NOT_FOUND", message: "Not found" } });
  });

  return app;
}
