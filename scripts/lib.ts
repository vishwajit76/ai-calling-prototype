// Shared helpers for the live scripts. Uses Node's global WebSocket (Node >= 22), no deps.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.CORA_URL ?? "http://localhost:8787";
export const WS_BASE = BASE.replace(/^http/, "ws");
export type Ev = { type: string; [k: string]: any };

/** macOS `say` -> 16 kHz mono PCM16 LE (via ffmpeg). */
export function tts(text: string, voice = "Lekha"): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "cora-"));
  execFileSync("say", ["-v", voice, "-o", join(dir, "a.aiff"), text]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", join(dir, "a.aiff"), "-ar", "16000", "-ac", "1", "-f", "s16le", join(dir, "a.pcm")]);
  return readFileSync(join(dir, "a.pcm"));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Collects events and lets a test wait for a predicate over them. */
export class EventLog {
  events: Ev[] = [];
  private waiters: { pred: (e: Ev) => boolean; res: (e: Ev) => void }[] = [];
  push(e: Ev) {
    this.events.push(e);
    this.waiters = this.waiters.filter((w) => (w.pred(e) ? (w.res(e), false) : true));
  }
  wait(pred: (e: Ev) => boolean, label: string, ms = 40000, since = 0): Promise<Ev> {
    const hit = this.events.slice(since).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(`timeout waiting for ${label}`)), ms);
      this.waiters.push({ pred, res: (e) => { clearTimeout(t); res(e); } });
    });
  }
  agentText(fromIdx = 0) {
    return this.events.slice(fromIdx).filter((e) => e.type === "transcript" && e.role === "agent").map((e) => e.text).join("");
  }
}

/**
 * Streams audio in real time (20 ms frames) with silence in between, like a live mic.
 * `say(pcm)` queues speech and resolves when the last speech frame was sent.
 */
export class Mic {
  private queue: Buffer[] = [];
  private onDrained: (() => void) | null = null;
  private timer: NodeJS.Timeout;
  constructor(frameBytes16k: number, send: (pcm16k: Buffer) => void) {
    const silence = Buffer.alloc(frameBytes16k);
    let next = Date.now();
    this.timer = setInterval(() => {
      while (Date.now() >= next) { // catch up if the event loop lagged, keeping real-time pace
        const f = this.queue.shift();
        send(f ?? silence);
        if (f && !this.queue.length) { this.onDrained?.(); this.onDrained = null; }
        next += 20;
      }
    }, 5);
  }
  say(pcm: Buffer): Promise<void> {
    const fb = 640;
    for (let i = 0; i < pcm.length; i += fb) {
      const f = Buffer.alloc(fb);
      pcm.copy(f, 0, i, Math.min(i + fb, pcm.length));
      this.queue.push(f);
    }
    return new Promise((r) => (this.onDrained = r));
  }
  stop() { clearInterval(this.timer); }
}

export async function api(path: string, ws: string, init: RequestInit = {}) {
  const r = await fetch(BASE + path, { ...init, headers: { "x-workspace": ws, "content-type": "application/json", ...(init.headers ?? {}) } });
  return r.json();
}

export function check(ok: boolean, what: string, failures: string[]) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures.push(what);
}

export type Transport = {
  log: EventLog;
  mic: Mic;
  lastAudioAt(): number; // ms timestamp of the latest agent audio chunk
  firstAudioAfter(t: number): Promise<number>; // resolves with the timestamp of the first agent audio after t
  end(): void;
};

const isAgentFinal = (e: Ev) => e.type === "transcript" && e.role === "agent" && e.final;
const HINDI = /[ऀ-ॿ]|\b(aap|aapka|hai|hoga|ji|haan|nahi|kar|dijiye|sakti|ticket bana)\b/i;

/** The demo flow: greeting -> Hindi delivery complaint -> lookup -> ticket offer -> agree -> one ticket -> summary. */
export async function orderScenario(t: Transport, workspace: string): Promise<{ failures: string[]; latencies: number[] }> {
  const failures: string[] = [];
  const latencies: number[] = [];
  const { log } = t;
  const line1 = tts("Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai.");
  const line2 = tts("Haan, ticket bana dijiye.");

  const session = await log.wait((e) => e.type === "session", "session", 10000);
  const greet = await log.wait(isAgentFinal, "agent greeting", 20000);
  const firstUser = log.events.findIndex((e) => e.type === "transcript" && e.role === "user");
  check(firstUser === -1 || firstUser > log.events.indexOf(greet), "agent speaks first", failures);
  await waitQuiet(t);

  // turn 1
  let mark = log.events.length;
  await t.mic.say(line1);
  let spokeAt = Date.now();
  latencies.push((await t.firstAudioAfter(spokeAt)) - spokeAt);
  const lookup = await log.wait((e) => e.type === "tool" && e.name === "lookup_order" && e.status !== "started", "lookup_order", 40000, mark);
  check(lookup.status === "ok" && String(lookup.args?.order_id).replace(/\D/g, "") === "12345" && lookup.result?.found === true,
    `lookup_order called with 12345 (args=${JSON.stringify(lookup.args)})`, failures);
  const offerIdx = log.events.indexOf(lookup);
  await afterToolReply(log, offerIdx);
  await waitQuiet(t);
  const reply1 = log.agentText(offerIdx);
  console.log(`      agent: ${reply1}`);
  check(HINDI.test(reply1), "agent replies in Hindi/Hinglish", failures);
  check(/ticket|टिकट/i.test(reply1), "agent offers a ticket", failures);
  check(!log.events.some((e) => e.type === "tool" && e.name === "create_support_ticket"), "no ticket before agreement", failures);

  // turn 2
  mark = log.events.length;
  await t.mic.say(line2);
  spokeAt = Date.now();
  latencies.push((await t.firstAudioAfter(spokeAt)) - spokeAt);
  const ticket = await log.wait((e) => e.type === "tool" && e.name === "create_support_ticket" && e.status !== "started", "create_support_ticket", 40000, mark);
  check(ticket.status === "ok" && ticket.result?.ok === true, `ticket created (${JSON.stringify(ticket.result)})`, failures);
  await afterToolReply(log, log.events.indexOf(ticket));
  await waitQuiet(t);
  console.log(`      agent: ${log.agentText(log.events.indexOf(ticket))}`);

  // turn 3: the customer is done; the agent should say goodbye and hang up by itself (no client "end" frame)
  await t.mic.say(tts("Nahi, bas itna hi. Dhanyavaad."));
  let ended: Ev | null = null;
  try { ended = await log.wait((e) => e.type === "ended", "auto-end", 30000); } catch { /* checked below */ }
  check(ended?.reason === "agent", `call ended itself after goodbye (reason=${ended?.reason ?? "none, still open"})`, failures);
  if (!ended) t.end();
  const summary = await log.wait((e) => e.type === "summary", "summary", 20000);
  await log.wait((e) => e.type === "ended", "ended", 20000);
  console.log(`      summary: ${JSON.stringify(summary.summary)}`);
  check(summary.summary?.outcome === "ticket_created", `summary outcome ticket_created (got ${summary.summary?.outcome})`, failures);

  await sleep(300);
  const callId = session.callId;
  const detail = await api(`/api/calls/${callId}`, workspace);
  check(!!detail.summary && detail.transcript?.length > 0, "summary + transcript persisted on the call row", failures);
  const tickets = (await api("/api/tickets", workspace)) as any[];
  const mine = tickets.filter((x) => x.callId === callId);
  check(mine.length === 1, `exactly one ticket for the call (got ${mine.length})`, failures);
  console.log(`      usage: ${JSON.stringify(detail.usage)}`);
  return { failures, latencies };
}

/** Wait until the agent has been silent for 1.2 s (its audio fully played out on a real phone). */
export async function waitQuiet(t: Transport) {
  while (Date.now() - t.lastAudioAt() < 1200) await sleep(100);
}

/** Waits for the agent to speak after a tool result (non-empty transcript), then for that turn to close. */
async function afterToolReply(log: EventLog, idx: number) {
  const d = await log.wait((e) => e.type === "transcript" && e.role === "agent" && !e.final && e.text.trim() !== "", "agent speech after tool", 30000, idx);
  await log.wait((e) => isAgentFinal(e) && e.turnId === d.turnId, "agent turn end", 30000, log.events.indexOf(d));
}
