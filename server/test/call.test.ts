import { describe, expect, it, vi } from "vitest";
import { startCall } from "../src/call.js";
import { openDb } from "../src/db.js";
import type { LiveConnector, LiveEvents, TextAI } from "../src/gemini.js";
import type { CallEvent } from "../src/types.js";

const WS = "33333333-3333-4333-8333-333333333333";

function fake() {
  let ev!: LiveEvents;
  const sent = { audio: 0, text: [] as string[], toolResponses: [] as unknown[], closed: false };
  const live: LiveConnector = async (_o, e) => {
    ev = e;
    return {
      sendAudio: () => { sent.audio++; }, sendText: (t) => sent.text.push(t),
      sendToolResponse: (r) => sent.toolResponses.push(...r), close: () => { sent.closed = true; },
    };
  };
  const text: TextAI = {
    classify: async () => ({ intent: "order_status", confidence: 0.9 }),
    summarize: async () => ({ summary: { text: "t", intent: "order_status", language: "hi", details: {}, actionsCompleted: [], unresolved: [], outcome: "ticket_created", sentiment: "neutral" }, usage: { textTotalTokens: 42 } }),
  };
  return { live, text, sent, ev: () => ev };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("call lifecycle (fake Gemini)", () => {
  it("runs greeting, transcript, tools, dedupe, summary, persistence, in order", async () => {
    const db = openDb(":memory:");
    db.touchWorkspace(WS);
    const f = fake();
    const events: CallEvent[] = [];
    const audio: Buffer[] = [];
    const done = vi.fn();
    const call = startCall({ db, live: f.live, text: f.text, liveModel: "m", maxCallSeconds: 60 },
      { workspace: WS, channel: "web", emit: (e) => events.push(e), emitAudio: (b) => audio.push(b), onDone: done });
    await tick();
    expect(f.sent.text).toHaveLength(1); // start cue, so the agent speaks first
    const ev = f.ev();
    ev.onAudio(Buffer.alloc(480)); ev.onOutputText("Namaste!"); ev.onTurnComplete();
    call.pushAudio(Buffer.alloc(640));
    ev.onInputText("Mera order 12345"); ev.onInputText(" hai");
    // the same tool call id delivered twice concurrently -> one execution
    ev.onToolCall([{ id: "t1", name: "lookup_order", args: { order_id: "12345" } }]);
    ev.onToolCall([{ id: "t1", name: "lookup_order", args: { order_id: "12345" } }]);
    ev.onTurnComplete(); // arrives before the post-tool reply
    ev.onAudio(Buffer.alloc(480)); ev.onOutputText("Delayed hai."); ev.onTurnComplete();
    ev.onToolCall([{ id: "t2", name: "create_support_ticket", args: { order_id: "12345", issue_type: "delivery_delay", summary: "late", priority: "high" } },
      { id: "t3", name: "create_support_ticket", args: { order_id: "12345", issue_type: "delivery_delay", summary: "late again", priority: "normal" } }]);
    ev.onInterrupted();
    await tick();
    await call.end("user");

    expect(f.sent.audio).toBe(1);
    expect(audio).toHaveLength(2);
    expect(f.sent.closed).toBe(true);
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("session");
    expect(types.at(-1)).toBe("ended");
    expect(types.indexOf("summary")).toBeLessThan(types.indexOf("ended"));
    expect(types).toContain("interrupted");
    expect(events.filter((e) => e.type === "intent")[0]).toMatchObject({ intent: "order_status", confidence: 0.9 });
    const tools = events.filter((e) => e.type === "tool");
    expect(tools.filter((e) => e.status === "started")).toHaveLength(3);
    expect(tools.filter((e) => e.status !== "started").every((e) => typeof e.ms === "number")).toBe(true);
    expect(f.sent.toolResponses).toHaveLength(3);
    expect(db.listTickets(WS)).toHaveLength(1); // t2 and t3 dedupe to one ticket
    const agentTurns = new Set(events.filter((e) => e.type === "transcript" && e.role === "agent").map((e) => e.turnId));
    expect(agentTurns.size).toBe(2); // the post-tool reply stayed in the same agent turn
    const detail = db.getCall(WS, call.callId)!;
    expect(detail.summary?.outcome).toBe("ticket_created");
    expect(detail.transcript.map((t: { role: string }) => t.role)).toEqual(["agent", "user", "agent"]);
    expect(detail.toolCalls).toHaveLength(3);
    expect(detail.usage).toMatchObject({ textTotalTokens: 42 });
    expect(done).toHaveBeenCalledOnce();
  });

  it("hard-stops at MAX_CALL_SECONDS with reason timeout", async () => {
    vi.useFakeTimers();
    const db = openDb(":memory:");
    db.touchWorkspace(WS);
    const f = fake();
    const events: CallEvent[] = [];
    startCall({ db, live: f.live, text: f.text, liveModel: "m", maxCallSeconds: 5 },
      { workspace: WS, channel: "web", emit: (e) => events.push(e), emitAudio: () => {} });
    await vi.advanceTimersByTimeAsync(5001);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 10));
    expect(events.at(-1)).toEqual({ type: "ended", reason: "timeout" });
    expect(events.find((e) => e.type === "summary")).toMatchObject({ summary: { outcome: "abandoned" } });
  });

  it("a failed connect ends with status error, and calls share no state", async () => {
    const db = openDb(":memory:");
    db.touchWorkspace(WS);
    const events: CallEvent[] = [];
    const f = fake();
    startCall({ db, live: async () => { throw new Error("boom"); }, text: f.text, liveModel: "m", maxCallSeconds: 60 },
      { workspace: WS, channel: "web", emit: (e) => events.push(e), emitAudio: () => {} });
    await new Promise((r) => setTimeout(r, 10));
    expect(events).toContainEqual(expect.objectContaining({ type: "status", state: "error" }));
    expect(events.at(-1)).toEqual({ type: "ended", reason: "error" });

    const e1: CallEvent[] = [], e2: CallEvent[] = [];
    const f1 = fake(), f2 = fake();
    const c1 = startCall({ db, live: f1.live, text: f1.text, liveModel: "m", maxCallSeconds: 60 }, { workspace: WS, channel: "web", emit: (e) => e1.push(e), emitAudio: () => {} });
    const c2 = startCall({ db, live: f2.live, text: f2.text, liveModel: "m", maxCallSeconds: 60 }, { workspace: WS, channel: "carrier", emit: (e) => e2.push(e), emitAudio: () => {} });
    await tick();
    f1.ev().onInputText("only in call one");
    expect(e2.some((e) => e.type === "transcript")).toBe(false);
    await Promise.all([c1.end("user"), c2.end("user")]);
    expect(c1.callId).not.toBe(c2.callId);
  });

  it("hangs up after end_call once the goodbye finished, and the tool is not shown as a card", async () => {
    const db = openDb(":memory:"); db.touchWorkspace(WS);
    const f = fake(); const events: CallEvent[] = [];
    startCall({ db, live: f.live, text: f.text, liveModel: "m", maxCallSeconds: 60, hangupDrainMs: 20 },
      { workspace: WS, channel: "web", emit: (e) => events.push(e), emitAudio: () => {} });
    await tick();
    const ev = f.ev();
    ev.onInputText("Nahi, bas itna hi, dhanyavaad");
    ev.onToolCall([{ id: "e1", name: "end_call", args: {} }]);
    await tick();
    expect(f.sent.toolResponses).toHaveLength(0); // answering would make the model speak a "<no speech>" turn
    expect(f.sent.closed).toBe(false); // goodbye still to play
    ev.onAudio(Buffer.alloc(480)); ev.onOutputText("Dhanyavaad, namaste!<no speech>{pause}"); ev.onTurnComplete();
    await new Promise((r) => setTimeout(r, 700));
    expect(f.sent.closed).toBe(true);
    expect(events.filter((e) => e.type === "tool")).toHaveLength(0);
    const spoken = events.filter((e) => e.type === "transcript" && e.role === "agent").map((e) => (e as unknown as { text: string }).text).join("");
    expect(spoken).toBe("Dhanyavaad, namaste!"); // vendor non-speech tags never reach the transcript
    expect(events.at(-1)).toMatchObject({ type: "ended", reason: "agent" });
  });

  it("ends an abandoned call after the idle window", async () => {
    const db = openDb(":memory:"); db.touchWorkspace(WS);
    const f = fake(); const events: CallEvent[] = [];
    startCall({ db, live: f.live, text: f.text, liveModel: "m", maxCallSeconds: 60, idleSeconds: 0.1 },
      { workspace: WS, channel: "web", emit: (e) => events.push(e), emitAudio: () => {} });
    await tick();
    await new Promise((r) => setTimeout(r, 400));
    expect(events.at(-1)).toMatchObject({ type: "ended", reason: "idle" });
  });
});
