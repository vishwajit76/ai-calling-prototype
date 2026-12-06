import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { DEFAULT_AGENT, DEFAULT_FAQS, demoOrders } from "./seed.js";
import type { Agent, Order, Summary, Ticket, ToolEvent } from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, agent TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (workspace TEXT NOT NULL, order_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (workspace, order_id));
CREATE TABLE IF NOT EXISTS faqs (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tickets (ref TEXT PRIMARY KEY, workspace TEXT NOT NULL, order_id TEXT, issue_type TEXT NOT NULL,
  summary TEXT NOT NULL, priority TEXT NOT NULL, call_id TEXT NOT NULL, created_at TEXT NOT NULL, dedupe_key TEXT NOT NULL,
  UNIQUE (workspace, dedupe_key));
CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, channel TEXT NOT NULL, started_at TEXT NOT NULL,
  duration_sec REAL, status TEXT NOT NULL, outcome TEXT, intent TEXT, agent_name TEXT NOT NULL, model TEXT NOT NULL,
  transcript TEXT NOT NULL DEFAULT '[]', summary TEXT, usage TEXT);
CREATE TABLE IF NOT EXISTS tool_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, call_id TEXT NOT NULL, workspace TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS calls_ws ON calls (workspace, started_at);
CREATE INDEX IF NOT EXISTS faqs_ws ON faqs (workspace);
`;

export type Db = ReturnType<typeof openDb>;

export function openDb(dataDir: string | ":memory:") {
  let path = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true });
    path = `${dataDir}/cora.db`;
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;" + SCHEMA);
  const q = (sql: string) => db.prepare(sql);

  function seed(ws: string) {
    q("DELETE FROM orders WHERE workspace = ?").run(ws);
    q("DELETE FROM faqs WHERE workspace = ?").run(ws);
    const insO = q("INSERT INTO orders (workspace, order_id, data) VALUES (?, ?, ?)");
    for (const o of demoOrders()) insO.run(ws, o.orderId, JSON.stringify(o));
    const insF = q("INSERT INTO faqs (id, workspace, question, answer, created_at) VALUES (?, ?, ?, ?, ?)");
    DEFAULT_FAQS.forEach((f, i) => insF.run(randomUUID(), ws, f.question, f.answer, i));
  }

  const api = {
    raw: db,
    /** Creates + seeds on first use, bumps last_seen otherwise. */
    touchWorkspace(ws: string) {
      const now = Date.now();
      const r = q("UPDATE workspaces SET last_seen = ? WHERE id = ?").run(now, ws);
      if (r.changes === 0) {
        q("INSERT INTO workspaces (id, created_at, last_seen, agent) VALUES (?, ?, ?, ?)").run(ws, now, now, JSON.stringify(DEFAULT_AGENT));
        seed(ws);
      }
    },
    resetWorkspace(ws: string) {
      q("UPDATE workspaces SET agent = ? WHERE id = ?").run(JSON.stringify(DEFAULT_AGENT), ws);
      q("DELETE FROM tickets WHERE workspace = ?").run(ws);
      seed(ws);
    },
    purgeIdle(maxAgeMs: number) {
      const cutoff = Date.now() - maxAgeMs;
      const ids = q("SELECT id FROM workspaces WHERE last_seen < ?").all(cutoff).map((r) => String(r.id));
      for (const id of ids) {
        for (const t of ["orders", "faqs", "tickets", "calls", "tool_events"]) q(`DELETE FROM ${t} WHERE workspace = ?`).run(id);
        q("DELETE FROM workspaces WHERE id = ?").run(id);
      }
      return ids.length;
    },
    getAgent(ws: string): Agent {
      return JSON.parse(String(q("SELECT agent FROM workspaces WHERE id = ?").get(ws)!.agent));
    },
    setAgent(ws: string, a: Agent) {
      q("UPDATE workspaces SET agent = ? WHERE id = ?").run(JSON.stringify(a), ws);
    },
    listOrders(ws: string): Order[] {
      return q("SELECT data FROM orders WHERE workspace = ? ORDER BY order_id").all(ws).map((r) => JSON.parse(String(r.data)));
    },
    getOrder(ws: string, orderId: string): Order | null {
      const r = q("SELECT data FROM orders WHERE workspace = ? AND order_id = ?").get(ws, orderId);
      return r ? JSON.parse(String(r.data)) : null;
    },
    listFaqs(ws: string) {
      return q("SELECT id, question, answer FROM faqs WHERE workspace = ? ORDER BY created_at, rowid").all(ws) as { id: string; question: string; answer: string }[];
    },
    countFaqs(ws: string) {
      return Number(q("SELECT COUNT(*) AS n FROM faqs WHERE workspace = ?").get(ws)!.n);
    },
    addFaq(ws: string, question: string, answer: string) {
      const id = randomUUID();
      q("INSERT INTO faqs (id, workspace, question, answer, created_at) VALUES (?, ?, ?, ?, ?)").run(id, ws, question, answer, Date.now());
      return { id, question, answer };
    },
    updateFaq(ws: string, id: string, question: string, answer: string) {
      return q("UPDATE faqs SET question = ?, answer = ? WHERE id = ? AND workspace = ?").run(question, answer, id, ws).changes > 0;
    },
    deleteFaq(ws: string, id: string) {
      return q("DELETE FROM faqs WHERE id = ? AND workspace = ?").run(id, ws).changes > 0;
    },
    /** Insert-or-return-existing on (workspace, dedupe_key). Synchronous, so concurrent calls cannot double-insert. */
    createTicket(ws: string, t: Omit<Ticket, "ref" | "createdAt">, dedupeKey: string): { ticket: Ticket; duplicate: boolean } {
      const existing = q("SELECT * FROM tickets WHERE workspace = ? AND dedupe_key = ?").get(ws, dedupeKey);
      if (existing) return { ticket: rowToTicket(existing), duplicate: true };
      const ref = "BB-" + randomUUID().slice(0, 6).toUpperCase();
      const createdAt = new Date().toISOString();
      q(`INSERT INTO tickets (ref, workspace, order_id, issue_type, summary, priority, call_id, created_at, dedupe_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ref, ws, t.orderId, t.issueType, t.summary, t.priority, t.callId, createdAt, dedupeKey);
      return { ticket: { ...t, ref, createdAt }, duplicate: false };
    },
    listTickets(ws: string): Ticket[] {
      return q("SELECT * FROM tickets WHERE workspace = ? ORDER BY created_at DESC").all(ws).map(rowToTicket);
    },
    countTicketsForCall(ws: string, callId: string) {
      return Number(q("SELECT COUNT(*) AS n FROM tickets WHERE workspace = ? AND call_id = ?").get(ws, callId)!.n);
    },
    insertCall(c: { id: string; workspace: string; channel: string; agentName: string; model: string }) {
      q(`INSERT INTO calls (id, workspace, channel, started_at, status, agent_name, model) VALUES (?, ?, ?, ?, 'live', ?, ?)`)
        .run(c.id, c.workspace, c.channel, new Date().toISOString(), c.agentName, c.model);
    },
    finishCall(id: string, f: { durationSec: number; status: string; transcript: unknown; intent: string | null }) {
      q("UPDATE calls SET duration_sec = ?, status = ?, transcript = ?, intent = ? WHERE id = ?")
        .run(f.durationSec, f.status, JSON.stringify(f.transcript), f.intent, id);
    },
    saveSummary(id: string, s: Summary | null, usage: Record<string, number> | null) {
      q("UPDATE calls SET summary = ?, outcome = ?, intent = COALESCE(?, intent), usage = ? WHERE id = ?")
        .run(s ? JSON.stringify(s) : null, s?.outcome ?? null, s?.intent ?? null, usage ? JSON.stringify(usage) : null, id);
    },
    addToolEvent(ws: string, callId: string, ev: ToolEvent) {
      q("INSERT INTO tool_events (call_id, workspace, data) VALUES (?, ?, ?)").run(callId, ws, JSON.stringify(ev));
    },
    listCalls(ws: string) {
      return q("SELECT * FROM calls WHERE workspace = ? ORDER BY started_at DESC LIMIT 100").all(ws).map(rowToCall);
    },
    getCall(ws: string, id: string) {
      const r = q("SELECT * FROM calls WHERE workspace = ? AND id = ?").get(ws, id);
      if (!r) return null;
      const toolCalls = q("SELECT data FROM tool_events WHERE workspace = ? AND call_id = ? ORDER BY seq").all(ws, id)
        .map((t) => JSON.parse(String(t.data)) as ToolEvent).filter((t) => t.status !== "started");
      return {
        ...rowToCall(r), agentName: String(r.agent_name), model: String(r.model),
        transcript: JSON.parse(String(r.transcript)), toolCalls,
        summary: r.summary ? JSON.parse(String(r.summary)) : null, usage: r.usage ? JSON.parse(String(r.usage)) : null,
      };
    },
  };
  return api;
}

function rowToTicket(r: Record<string, unknown>): Ticket {
  return { ref: String(r.ref), orderId: (r.order_id as string) ?? null, issueType: String(r.issue_type), summary: String(r.summary),
    priority: String(r.priority), callId: String(r.call_id), createdAt: String(r.created_at) };
}

function rowToCall(r: Record<string, unknown>) {
  return { id: String(r.id), channel: String(r.channel), startedAt: String(r.started_at),
    durationSec: r.duration_sec == null ? null : Number(r.duration_sec), outcome: (r.outcome as string) ?? null,
    intent: (r.intent as string) ?? null, status: String(r.status) };
}
