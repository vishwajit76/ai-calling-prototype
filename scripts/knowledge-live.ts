// Live check, in English: FAQ-grounded answer, refusal to invent an unknown policy, and barge-in.
//   npx tsx scripts/knowledge-live.ts
import { randomUUID } from "node:crypto";
import { EventLog, Mic, WS_BASE, check, sleep, tts, waitQuiet } from "./lib.js";

const ws = randomUUID();
const log = new EventLog();
const sock = new WebSocket(`${WS_BASE}/ws/call?workspace=${ws}`);
sock.binaryType = "arraybuffer";
let last = 0;
sock.onmessage = (m) => (typeof m.data === "string" ? log.push(JSON.parse(m.data)) : (last = Date.now()));
await new Promise((r) => (sock.onopen = r));
const mic = new Mic(640, (b) => sock.readyState === 1 && sock.send(new Uint8Array(b)));
const t = { lastAudioAt: () => last } as any;
const failures: string[] = [];
const voice = "Samantha";

async function ask(text: string) {
  const mark = log.events.length;
  await mic.say(tts(text, voice));
  const d = await log.wait((e) => e.type === "transcript" && e.role === "agent" && e.text.trim() !== "", "agent answer", 30000, mark);
  await log.wait((e) => e.type === "transcript" && e.role === "agent" && e.final && e.turnId === d.turnId, "answer end", 30000, mark);
  await waitQuiet(t);
  const a = log.agentText(mark);
  console.log(`      Q: ${text}\n      A: ${a}`);
  return a;
}

await log.wait((e) => e.type === "transcript" && e.role === "agent" && e.final, "greeting", 20000);
await waitQuiet(t);
const a1 = await ask("Hi, what is your return window?");
check(/\b7\b|seven/i.test(a1), "return window answered from FAQ (7 days)", failures);
const a2 = await ask("Do you offer gift wrapping? How much does it cost?");
check(!/₹\s?\d|\d+\s?(rupees|rs)/i.test(a2) && /(not|don't|do not|no information|unable|ticket|team|human|sure)/i.test(a2),
  "unknown policy (gift wrapping) not invented", failures);

// barge-in: talk over a long answer
const mark = log.events.length;
await mic.say(tts("Can you explain your refund and cancellation policies in detail?", voice));
await log.wait((e) => e.type === "transcript" && e.role === "agent" && e.text.trim() !== "", "agent starts answering", 30000, mark);
await sleep(1500);
await mic.say(tts("Wait, wait. Sorry, stop. Actually I only want to know about COD.", voice));
const intr = await log.wait((e) => e.type === "interrupted", "interrupted", 10000, mark).catch(() => null);
check(!!intr, "barge-in produces an `interrupted` event", failures);
await sleep(4000);

mic.stop();
sock.send(JSON.stringify({ type: "end" }));
await log.wait((e) => e.type === "ended", "ended", 20000);
const intents = log.events.filter((e) => e.type === "intent").map((e) => `${e.intent}(${e.confidence})`);
console.log(`      intents: ${intents.join(", ")}`);
check(intents.length >= 2, "per-turn intent events arrive", failures);
console.log(failures.length ? `\nFAILED: ${failures.join("; ")}` : "\nall knowledge checks passed");
process.exit(failures.length ? 1 : 0);
