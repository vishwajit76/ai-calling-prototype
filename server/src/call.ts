import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import type { LiveConnector, LiveLink, TextAI } from "./gemini.js";
import { buildSystemInstruction, START_CUE } from "./prompt.js";
import { runTool } from "./tools.js";
import type { CallEvent, Summary, ToolEvent } from "./types.js";

export type CallDeps = {
  db: Db; live: LiveConnector; text: TextAI; liveModel: string; maxCallSeconds: number; summaryTimeoutMs?: number; idleSeconds?: number; hangupDrainMs?: number;
};
export type EndReason = "user" | "timeout" | "gemini_closed" | "error" | "agent" | "idle";
type Turn = { turnId: string; role: "user" | "agent"; text: string };

/**
 * One call. Everything mutable lives in this closure, so calls share nothing but the DB.
 * `emit` sends JSON events, `emitAudio` sends 24 kHz PCM16 agent audio.
 */
export function startCall(deps: CallDeps, o: {
  workspace: string; channel: "web" | "carrier";
  emit(ev: CallEvent): void; emitAudio(pcm24k: Buffer): void; onInterrupted?(): void; onDone?(): void;
}) {
  const { db } = deps;
  const callId = randomUUID();
  const agent = db.getAgent(o.workspace);
  const startedAt = Date.now();
  db.insertCall({ id: callId, workspace: o.workspace, channel: o.channel, agentName: agent.name, model: deps.liveModel });

  const turns: Turn[] = [];
  const toolLog: ToolEvent[] = [];
  const seenToolIds = new Set<string>();
  const usage: Record<string, number> = {};
  let user: Turn | null = null;
  let reply: Turn | null = null;
  let n = 0;
  let lastIntent: string | null = null;
  let link: LiveLink | null = null;
  let ended = false;
  let lastUserTextAt = 0;
  let awaitingFirstAudio = false;
  // The Live API sends turnComplete right after a toolCall, before the post-tool reply. Keep the
  // agent turn open until the model actually speaks again, or the reply lands in a new turn.
  let awaitingToolReply = false;
  // Auto-end: the agent asks to hang up (end_call) after saying goodbye, or nobody has said anything for a while.
  let endRequested = false;
  let lastActivity = Date.now();
  const touch = () => { lastActivity = Date.now(); };
  const drainMs = deps.hangupDrainMs ?? 2500; // let the client finish playing the goodbye before the socket closes
  // Agent audio arrives faster than real time, so hang up only after what we sent has finished playing.
  let playbackEnd = 0;
  let endTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleEnd = () => {
    if (endTimer) clearTimeout(endTimer);
    endTimer = setTimeout(() => void end("agent"), Math.max(drainMs, playbackEnd - Date.now() + 400));
  };
  const clean = (t: string) => t.replace(/<[^<>\n]{1,24}>|\{[^{}\n]{1,24}\}/g, ""); // vendor non-speech tags such as <no speech>, {pause}
  const pending: Promise<unknown>[] = [];
  const log = (m: string) => console.log(`[call ${callId.slice(0, 8)}] ${m}`);

  const emit = (ev: CallEvent) => { try { o.emit(ev); } catch { /* socket gone */ } };

  const open = (role: Turn["role"]): Turn => {
    const t = { turnId: `${role === "user" ? "u" : "a"}${++n}`, role, text: "" };
    turns.push(t);
    return t;
  };
  const closeUser = () => {
    if (!user) return;
    const t = user;
    user = null;
    emit({ type: "transcript", turnId: t.turnId, role: "user", text: "", final: true });
    if (t.text.trim() && !ended) {
      pending.push(deps.text.classify(t.text).then((r) => {
        lastIntent = r.intent;
        emit({ type: "intent", turnId: t.turnId, intent: r.intent, confidence: r.confidence });
      }).catch((e) => log(`intent failed: ${(e as Error).message}`)));
    }
  };
  const closeReply = () => {
    if (!reply) return;
    emit({ type: "transcript", turnId: reply.turnId, role: "agent", text: "", final: true });
    reply = null;
  };

  async function handleTools(calls: { id: string; name: string; args: unknown }[]) {
    const responses = [];
    for (const c of calls) {
      if (!c.id || seenToolIds.has(c.id)) continue; // duplicate delivery of the same call id
      seenToolIds.add(c.id);
      if (c.name === "end_call") { // hang-up request: not a business action, so no timeline card; hang up after the goodbye plays
        // No tool response on purpose: answering makes the model take another turn with nothing to say, and it
        // fills that turn with a spoken "<no speech>" token. The call ends right after the goodbye instead.
        endRequested = true;
        scheduleEnd();
        continue;
      }
      emit({ type: "tool", id: c.id, name: c.name, args: c.args, status: "started" });
      const t0 = performance.now();
      const out = runTool(db, { workspace: o.workspace, callId }, c.name, c.args);
      const ev: ToolEvent = { type: "tool", id: c.id, name: c.name, args: c.args, status: out.status, result: out.result,
        ...(out.error ? { error: out.error } : {}), ms: Math.round((performance.now() - t0) * 10) / 10 };
      toolLog.push(ev);
      db.addToolEvent(o.workspace, callId, ev);
      emit(ev);
      log(`tool ${c.name} ${JSON.stringify(c.args)} -> ${out.status} ${JSON.stringify(out.result).slice(0, 120)}`);
      responses.push({ id: c.id, name: c.name, response: out.result });
    }
    if (responses.length && !ended) { awaitingToolReply = true; link?.sendToolResponse(responses); }
  }

  emit({ type: "session", callId, agentName: agent.name, model: deps.liveModel, maxSeconds: deps.maxCallSeconds });
  emit({ type: "status", state: "connecting" });

  const timer = setTimeout(() => void end("timeout"), deps.maxCallSeconds * 1000);
  const idleMs = (deps.idleSeconds ?? 30) * 1000;
  const idleTimer = setInterval(() => { if (!awaitingToolReply && Date.now() - lastActivity > idleMs) void end("idle"); }, Math.min(2000, idleMs / 2));

  deps.live({ systemInstruction: buildSystemInstruction(agent, db.listFaqs(o.workspace)), voice: agent.voice }, {
    onAudio(b) {
      if (ended) return;
      if (awaitingFirstAudio && lastUserTextAt) {
        log(`latency: last user transcript -> first agent audio ${Date.now() - lastUserTextAt} ms`);
        awaitingFirstAudio = false;
      }
      awaitingToolReply = false;
      touch();
      playbackEnd = Math.max(Date.now(), playbackEnd) + b.length / 48; // 24 kHz PCM16 = 48 bytes per ms
      if (endRequested) scheduleEnd();
      if (!reply) reply = open("agent");
      o.emitAudio(b);
    },
    onInputText(t) {
      t = clean(t);
      if (ended || !t) return;
      user ??= open("user");
      user.text += t;
      touch();
      lastUserTextAt = Date.now();
      awaitingFirstAudio = true;
      emit({ type: "transcript", turnId: user.turnId, role: "user", text: t, final: false });
    },
    onOutputText(t) {
      t = clean(t);
      if (ended || !t) return;
      awaitingToolReply = false;
      touch();
      reply ??= open("agent");
      reply.text += t;
      emit({ type: "transcript", turnId: reply.turnId, role: "agent", text: t, final: false });
    },
    onTurnComplete() {
      closeUser();
      if (!awaitingToolReply) closeReply();
      if (endRequested) scheduleEnd();
    },
    onInterrupted() {
      if (ended) return;
      emit({ type: "interrupted" });
      o.onInterrupted?.();
      closeReply();
    },
    onToolCall(calls) { pending.push(handleTools(calls)); },
    onUsage(u) { Object.assign(usage, u); },
    onClose(reason, message) { log(`live closed: ${message ?? ""}`); void end(reason); },
  }).then((l) => {
    if (ended) return l.close();
    link = l;
    emit({ type: "status", state: "live" });
    l.sendText(START_CUE);
  }).catch((e) => {
    log(`connect failed: ${(e as Error).message}`);
    emit({ type: "status", state: "error", message: "Could not reach the voice model. Please try again." });
    void end("error");
  });

  async function end(reason: EndReason) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearInterval(idleTimer);
    if (endTimer) clearTimeout(endTimer);
    link?.close();
    closeUser();
    closeReply();
    emit({ type: "status", state: "ended" });
    const durationSec = Math.round((Date.now() - startedAt) / 100) / 10;
    const transcript = turns.filter((t) => t.text.trim()).map((t) => ({ ...t, text: t.text.trim() }));
    db.finishCall(callId, { durationSec, status: reason === "error" ? "error" : "completed", transcript, intent: lastIntent });
    log(`ended (${reason}) after ${durationSec}s, ${transcript.length} turns, ${toolLog.length} tools`);

    await Promise.allSettled(pending);
    let summary: Summary | null = null;
    try {
      if (!transcript.some((t) => t.role === "user")) {
        summary = { text: "The caller did not say anything.", intent: "none", language: "en", details: {}, actionsCompleted: [],
          unresolved: [], outcome: "abandoned", sentiment: "neutral" };
      } else {
        const lines = transcript.map((t) => `${t.role === "user" ? "Customer" : "Agent"}: ${t.text}`);
        const tools = toolLog.map((t) => `TOOL ${t.name} ${JSON.stringify(t.args)} => ${t.status} ${JSON.stringify(t.result)}`);
        const r = await Promise.race([
          deps.text.summarize([...lines, "", ...tools].join("\n")),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("summary timeout")), deps.summaryTimeoutMs ?? 10000)),
        ]);
        summary = r.summary;
        Object.assign(usage, r.usage);
      }
      emit({ type: "summary", summary });
    } catch (e) {
      log(`summary failed: ${(e as Error).message}`);
    }
    db.saveSummary(callId, summary, Object.keys(usage).length ? usage : null);
    if (Object.keys(usage).length) log(`usage ${JSON.stringify(usage)}`);
    emit({ type: "ended", reason });
    o.onDone?.();
  }

  return {
    callId,
    pushAudio(pcm16k: Buffer) { if (!ended) link?.sendAudio(pcm16k); },
    end,
  };
}
