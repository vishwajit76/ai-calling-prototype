import { describe, expect, it } from "vitest";
import { Resampler, bytesToPcm, mulawDecode, mulawEncode, pcmToBytes } from "../src/audio.js";

const sine = (hz: number, rate: number, n: number, amp = 10000) =>
  Int16Array.from({ length: n }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * hz * i) / rate)));
const crossings = (p: Int16Array) => { let c = 0; for (let i = 1; i < p.length; i++) if ((p[i - 1] < 0) !== (p[i] < 0)) c++; return c; };

describe("mu-law", () => {
  it("round-trips within G.711 quantisation error", () => {
    for (let s = -32768; s <= 32767; s += 7) {
      const back = mulawDecode(mulawEncode(Int16Array.of(s)))[0];
      expect(Math.abs(back - s)).toBeLessThanOrEqual(Math.max(16, Math.abs(s) * 0.07));
    }
  });
  it("maps silence to 0xFF and is sign-symmetric", () => {
    expect(mulawEncode(Int16Array.of(0))[0]).toBe(0xff);
    expect(mulawDecode(mulawEncode(Int16Array.of(1000)))[0]).toBe(-mulawDecode(mulawEncode(Int16Array.of(-1000)))[0]);
  });
});

describe("Resampler", () => {
  for (const [a, b] of [[8000, 16000], [24000, 8000], [16000, 8000], [24000, 16000]]) {
    it(`${a}->${b}: chunked output equals one-shot, length ratio holds, pitch preserved`, () => {
      const input = sine(440, a, a); // 1 s
      const one = new Resampler(a, b).process(input);
      const r = new Resampler(a, b);
      const parts: number[] = [];
      for (let i = 0; i < input.length;) { const n = 1 + ((i * 7919) % 333); parts.push(...r.process(input.subarray(i, i + n))); i += n; }
      expect(Int16Array.from(parts)).toEqual(one);
      expect(Math.abs(one.length - b)).toBeLessThanOrEqual(1);
      expect(Math.abs(crossings(one) - 880)).toBeLessThanOrEqual(2);
    });
  }
  it("attenuates content above the output Nyquist when downsampling 24k->8k", () => {
    const hi = new Resampler(24000, 8000).process(sine(7000, 24000, 24000));
    const peak = hi.slice(100).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeLessThan(5000); // input amplitude 10000
  });
  it("PCM byte helpers keep alignment and sign", () => {
    const p = Int16Array.of(-32768, -1, 0, 1, 32767);
    expect(bytesToPcm(pcmToBytes(p))).toEqual(p);
    expect(bytesToPcm(Buffer.from([1, 0, 2])).length).toBe(1);
  });
});
