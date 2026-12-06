import { Resampler, floatToPcm16 } from '../lib/pcm'

// Capture: resample whatever the context rate is down to 16 kHz, emit 40 ms PCM16 frames (640 samples).
const captureSrc = `
const Resampler = ${Resampler.toString()};
const floatToPcm16 = ${floatToPcm16.toString()};
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.rs = new Resampler(sampleRate, 16000); this.buf = new Float32Array(640); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const out = this.rs.process(ch);
    for (let i = 0; i < out.length; i++) {
      this.buf[this.n++] = out[i];
      if (this.n === 640) {
        let s = 0; for (let k = 0; k < 640; k++) s += this.buf[k] * this.buf[k];
        const pcm = floatToPcm16(this.buf);
        this.port.postMessage({ pcm: pcm.buffer, level: Math.sqrt(s / 640) }, [pcm.buffer]);
        this.buf = new Float32Array(640); this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('cora-capture', Capture);
`

// Playback: gapless FIFO with a small jitter buffer (starts after ~80 ms queued, re-arms on underrun).
const playSrc = `
class Play extends AudioWorkletProcessor {
  constructor() {
    super(); this.q = []; this.cur = null; this.i = 0; this.queued = 0; this.playing = false;
    this.min = Math.round(sampleRate * 0.08); this.acc = 0; this.cnt = 0;
    this.port.onmessage = (e) => {
      if (e.data.flush) { this.q = []; this.cur = null; this.i = 0; this.queued = 0; this.playing = false; return; }
      this.q.push(e.data.pcm); this.queued += e.data.pcm.length;
    };
  }
  process(_i, outputs) {
    const out = outputs[0][0];
    if (!this.playing && this.queued >= this.min) this.playing = true;
    for (let k = 0; k < out.length; k++) {
      let v = 0;
      if (this.playing) {
        if (!this.cur || this.i >= this.cur.length) { this.cur = this.q.shift() || null; this.i = 0; }
        if (this.cur) { v = this.cur[this.i++]; this.queued--; } else { this.playing = false; }
      }
      out[k] = v; this.acc += v * v;
    }
    this.cnt += out.length;
    if (this.cnt >= 512) { this.port.postMessage({ level: Math.sqrt(this.acc / this.cnt) }); this.acc = 0; this.cnt = 0; }
    return true;
  }
}
registerProcessor('cora-play', Play);
`

export async function loadWorklets(ctx: AudioContext) {
  for (const src of [captureSrc, playSrc]) {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
  }
}
