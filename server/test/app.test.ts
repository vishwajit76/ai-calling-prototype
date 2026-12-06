import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import type { LiveConnector, TextAI } from "../src/gemini.js";

const A = "44444444-4444-4444-8444-444444444444";
const B = "55555555-5555-4555-8555-555555555555";
const live: LiveConnector = async () => ({ sendAudio() {}, sendText() {}, sendToolResponse() {}, close() {} });
const text: TextAI = { classify: async () => ({ intent: "other", confidence: 0.5 }), summarize: async () => { throw new Error("n/a"); } };

let app: FastifyInstance;
let url = "";
beforeAll(async () => {
  app = await buildApp({ db: openDb(":memory:"), live, text, liveModel: "live-m", textModel: "text-m", maxCallSeconds: 60,
    maxConcurrentCalls: 2, callsPerIpPerHour: 3 });
  await app.listen({ port: 0, host: "127.0.0.1" });
  url = `127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(() => app.close());

const req = (method: string, path: string, ws: string | null, body?: unknown) =>
  app.inject({ method: method as "GET", url: path, headers: ws ? { "x-workspace": ws } : {}, payload: body as object });

describe("REST + workspaces", () => {
  it("rejects a missing or malformed workspace", async () => {
    expect((await req("GET", "/api/config", null)).statusCode).toBe(400);
    expect((await req("GET", "/api/config", "not-a-uuid")).json()).toMatchObject({ error: { code: "BAD_WORKSPACE" } });
  });
  it("seeds on first use and returns config", async () => {
    const c = (await req("GET", "/api/config", A)).json();
    expect(c.agent.name).toBe("Aarohi");
    expect(c.models).toEqual({ live: "live-m", text: "text-m" });
    expect(c.demo.orders.map((o: { orderId: string }) => o.orderId)).toEqual(["12345", "12346", "12347", "12348", "55555"]);
    expect((await req("GET", "/healthz", null)).json()).toEqual({ ok: true, model: "live-m" });
  });
  it("isolates knowledge between workspaces", async () => {
    const created = (await req("POST", "/api/knowledge", A, { question: "Gift wrap?", answer: "Yes, ₹30." })).json();
    expect((await req("GET", "/api/knowledge", A)).json().some((f: { id: string }) => f.id === created.id)).toBe(true);
    expect((await req("GET", "/api/knowledge", B)).json().some((f: { id: string }) => f.id === created.id)).toBe(false);
    expect((await req("PUT", `/api/knowledge/${created.id}`, B, { question: "x", answer: "y" })).statusCode).toBe(404);
    expect((await req("DELETE", `/api/knowledge/${created.id}`, B)).statusCode).toBe(404);
    expect((await req("DELETE", `/api/knowledge/${created.id}`, A)).statusCode).toBe(204);
  });
  it("enforces FAQ caps", async () => {
    expect((await req("POST", "/api/knowledge", A, { question: "q", answer: "a".repeat(2049) })).statusCode).toBe(400);
    const ws = "66666666-6666-4666-8666-666666666666";
    let last = 0;
    for (let i = 0; i < 43; i++) last = (await req("POST", "/api/knowledge", ws, { question: `q${i}`, answer: "a" })).statusCode;
    expect(last).toBe(409);
    expect((await req("GET", "/api/knowledge", ws)).json()).toHaveLength(50);
  });
  it("validates agent updates and resets", async () => {
    expect((await req("PUT", "/api/agent", A, { name: "" })).statusCode).toBe(400);
    const agent = (await req("GET", "/api/config", A)).json().agent;
    expect((await req("PUT", "/api/agent", A, { ...agent, name: "Meera" })).json().name).toBe("Meera");
    await req("POST", "/api/reset", A);
    expect((await req("GET", "/api/config", A)).json().agent.name).toBe("Aarohi");
  });
  it("calls and tickets of another workspace are invisible", async () => {
    expect((await req("GET", "/api/calls/does-not-exist", A)).statusCode).toBe(404);
    expect((await req("GET", "/api/tickets", B)).json()).toEqual([]);
  });
  it("twiml points at the carrier socket", async () => {
    const r = await app.inject({ method: "POST", url: `/api/carrier/twiml?workspace=${A}`, headers: { host: "demo.example" } });
    expect(r.body).toContain(`wss://demo.example/ws/carrier/twilio?workspace=${A}`);
  });
});

const open = (ws: string, xff?: string) => new Promise<{ events: any[]; sock: WebSocket }>((res) => {
  // Node's WebSocket cannot set headers; xff is exercised through the trustProxy unit below.
  void xff;
  const sock = new WebSocket(`ws://${url}/ws/call?workspace=${ws}`);
  const events: any[] = [];
  sock.onmessage = (m) => { if (typeof m.data === "string") events.push(JSON.parse(m.data)); };
  sock.onopen = () => setTimeout(() => res({ events, sock }), 50);
});

describe("call limits", () => {
  it("BUSY past MAX_CONCURRENT_CALLS, RATE_LIMIT past calls/hour", async () => {
    const c1 = await open(A), c2 = await open(A);
    const c3 = await open(A);
    expect(c1.events[0]).toMatchObject({ type: "session" });
    expect(c3.events).toEqual([expect.objectContaining({ state: "error", message: expect.stringMatching(/busy/i) }), { type: "ended", reason: "error" }]);
    c1.sock.close(); c2.sock.close();
    await new Promise((r) => setTimeout(r, 100));
    const c4 = await open(A); // third admitted call from this IP this hour
    expect(c4.events[0]).toMatchObject({ type: "session" });
    c4.sock.close();
    await new Promise((r) => setTimeout(r, 100));
    const c5 = await open(A);
    expect(c5.events[0]).toMatchObject({ state: "error", message: expect.stringMatching(/hourly/i) });
  });
  it("only a loopback proxy may set X-Forwarded-For", async () => {
    const a2 = await buildApp({ db: openDb(":memory:"), live, text, liveModel: "m", textModel: "t", maxCallSeconds: 60, maxConcurrentCalls: 1, callsPerIpPerHour: 1 });
    a2.get("/__ip", async (r) => r.ip);
    expect((await a2.inject({ url: "/__ip", remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "9.9.9.9" } })).body).toBe("9.9.9.9");
    expect((await a2.inject({ url: "/__ip", remoteAddress: "8.8.8.8", headers: { "x-forwarded-for": "9.9.9.9" } })).body).toBe("8.8.8.8");
  });
  it("purges idle workspaces after 24h", () => {
    const db = openDb(":memory:");
    db.touchWorkspace(A);
    db.raw.prepare("UPDATE workspaces SET last_seen = 0").run();
    expect(db.purgeIdle(24 * 3600_000)).toBe(1);
    expect(db.listOrders(A)).toEqual([]);
  });
});
