// Simulates a phone carrier (Twilio Media Streams protocol, mu-law 8 kHz) against /ws/carrier/twilio,
// watching events through /ws/monitor. Needs a running server, macOS `say` + ffmpeg.
//   npx tsx scripts/simulate-carrier.ts [runs]
import { randomUUID } from "node:crypto";
import { EventLog, Mic, WS_BASE, orderScenario, type Transport } from "./lib.js";
import { Resampler, bytesToPcm, mulawEncode } from "../server/src/audio.js";

async function carrierTransport(workspace: string): Promise<Transport> {
  const log = new EventLog();
  const mon = new WebSocket(`${WS_BASE}/ws/monitor?workspace=${workspace}`);
  mon.onmessage = (m) => log.push(JSON.parse(String(m.data)));
  await new Promise((r, j) => { mon.onopen = r; mon.onerror = j; });

  const sock = new WebSocket(`${WS_BASE}/ws/carrier/twilio?workspace=${workspace}`);
  const streamSid = "MZ" + randomUUID().replace(/-/g, "");
  let last = 0;
  let clears = 0;
  const waiters: { after: number; res: (t: number) => void }[] = [];
  sock.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg.event === "clear") clears++;
    if (msg.event !== "media") return;
    if (msg.streamSid !== streamSid) throw new Error("wrong streamSid");
    last = Date.now();
    for (const w of waiters.splice(0)) if (last > w.after) w.res(last); else waiters.push(w);
  };
  await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; });
  sock.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
  sock.send(JSON.stringify({ event: "start", streamSid, start: { streamSid, callSid: "CA-sim", mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 } } }));
  const down = new Resampler(16000, 8000);
  let seq = 0;
  const mic = new Mic(640, (pcm16k) => {
    if (sock.readyState !== 1) return;
    const payload = mulawEncode(down.process(bytesToPcm(pcm16k))).toString("base64"); // 20 ms = 160 bytes
    sock.send(JSON.stringify({ event: "media", streamSid, sequenceNumber: String(++seq), media: { track: "inbound", payload } }));
  });
  return {
    log, mic, lastAudioAt: () => last,
    firstAudioAfter: (after) => new Promise((res) => waiters.push({ after, res })),
    end: () => {
      mic.stop();
      console.log(`      carrier: ${clears} clear event(s) received`);
      sock.send(JSON.stringify({ event: "stop", streamSid }));
      setTimeout(() => { sock.close(); }, 15000);
      setTimeout(() => mon.close(), 20000);
    },
  };
}

const runs = Number(process.argv[2] ?? 1);
const all: number[] = [];
let failed = 0;
for (let i = 1; i <= runs; i++) {
  console.log(`\n=== carrier run ${i}/${runs}`);
  const ws = randomUUID();
  const t = await carrierTransport(ws);
  try {
    const { failures, latencies } = await orderScenario(t, ws);
    console.log(`      latency end-of-speech -> first agent audio: ${latencies.join(", ")} ms`);
    all.push(...latencies);
    if (failures.length) failed++;
  } catch (e) {
    console.log(`FAIL  ${(e as Error).message}`);
    t.end();
    failed++;
  }
}
all.sort((a, b) => a - b);
console.log(`\n${runs - failed}/${runs} runs passed. latency ms: min ${all[0]} median ${all[Math.floor(all.length / 2)]} max ${all.at(-1)}`);
process.exit(failed ? 1 : 0);
