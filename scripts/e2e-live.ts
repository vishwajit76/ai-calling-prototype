// Live end-to-end test of /ws/call against real Gemini. Needs a running server and macOS `say` + ffmpeg.
//   npx tsx scripts/e2e-live.ts [runs]
import { randomUUID } from "node:crypto";
import { EventLog, Mic, WS_BASE, orderScenario, type Transport } from "./lib.js";

async function webTransport(workspace: string): Promise<Transport> {
  const log = new EventLog();
  const sock = new WebSocket(`${WS_BASE}/ws/call?workspace=${workspace}`);
  sock.binaryType = "arraybuffer";
  let last = 0;
  const audioWaiters: { after: number; res: (t: number) => void }[] = [];
  sock.onmessage = (m) => {
    if (typeof m.data === "string") return log.push(JSON.parse(m.data));
    last = Date.now();
    for (const w of audioWaiters.splice(0)) if (last > w.after) w.res(last); else audioWaiters.push(w);
  };
  await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; });
  const mic = new Mic(640, (b) => sock.readyState === 1 && sock.send(new Uint8Array(b)));
  return {
    log, mic, lastAudioAt: () => last,
    firstAudioAfter: (after) => new Promise((res) => audioWaiters.push({ after, res })),
    end: () => { mic.stop(); sock.send(JSON.stringify({ type: "end" })); },
  };
}

const runs = Number(process.argv[2] ?? 1);
const all: number[] = [];
let failed = 0;
for (let i = 1; i <= runs; i++) {
  console.log(`\n=== web run ${i}/${runs}`);
  const ws = randomUUID();
  const t = await webTransport(ws);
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
