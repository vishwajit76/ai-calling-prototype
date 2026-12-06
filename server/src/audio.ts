// G.711 mu-law and a small stateful PCM16 resampler for the carrier bridge.

const BIAS = 0x84;
const CLIP = 32635;

export function mulawEncodeSample(s: number): number {
  const sign = s < 0 ? 0x80 : 0;
  let x = Math.min(Math.abs(s), CLIP) + BIAS;
  let exp = 7;
  for (let mask = 0x4000; (x & mask) === 0 && exp > 0; mask >>= 1) exp--;
  const mant = (x >> (exp + 3)) & 0x0f;
  return ~(sign | (exp << 4) | mant) & 0xff;
}

export function mulawDecodeSample(u: number): number {
  u = ~u & 0xff;
  const sign = u & 0x80;
  const exp = (u >> 4) & 0x07;
  const mant = u & 0x0f;
  const x = (((mant << 3) + BIAS) << exp) - BIAS;
  return sign ? -x : x;
}

export function mulawEncode(pcm: Int16Array): Buffer {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = mulawEncodeSample(pcm[i]);
  return out;
}

export function mulawDecode(buf: Uint8Array): Int16Array {
  const out = new Int16Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = mulawDecodeSample(buf[i]);
  return out;
}

/** Buffer (LE bytes) -> Int16Array, copying so odd offsets are safe. A trailing odd byte is dropped. */
export function bytesToPcm(b: Uint8Array): Int16Array {
  const n = b.length >> 1;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = (b[2 * i] | (b[2 * i + 1] << 8)) << 16 >> 16;
  return out;
}

export function pcmToBytes(p: Int16Array): Buffer {
  return Buffer.from(p.buffer, p.byteOffset, p.byteLength);
}

/**
 * Linear-interpolation resampler that carries phase and the previous sample across chunks,
 * so chunked output equals one-shot output. When downsampling, a moving-average pre-filter
 * (length = rounded ratio, history kept across chunks) suppresses aliasing.
 * ponytail: box filter + linear interp; swap in a windowed-sinc if carrier audio sounds dull.
 */
export class Resampler {
  private readonly step: number; // input samples per output sample
  private pos = 0; // position of the next output sample, relative to `prev` (index -1 => prev)
  private prev = 0;
  private readonly taps: number;
  private hist: number[] = [];
  private sum = 0;

  constructor(readonly inRate: number, readonly outRate: number) {
    this.step = inRate / outRate;
    this.taps = inRate > outRate ? Math.max(1, Math.round(this.step)) : 1;
    this.pos = 1; // the first output lands on the first input sample
  }

  private filter(x: number): number {
    if (this.taps === 1) return x;
    this.hist.push(x);
    this.sum += x;
    if (this.hist.length > this.taps) this.sum -= this.hist.shift()!;
    return this.sum / this.hist.length;
  }

  process(input: Int16Array): Int16Array {
    if (this.inRate === this.outRate) return input;
    const xs = new Float64Array(input.length);
    for (let i = 0; i < input.length; i++) xs[i] = this.filter(input[i]);
    const out: number[] = [];
    // sample at virtual index k: k=0 is prev, k=i+1 is xs[i]
    while (this.pos <= input.length) {
      const k = Math.floor(this.pos);
      const f = this.pos - k;
      const a = k === 0 ? this.prev : xs[k - 1];
      const b = f === 0 ? a : xs[k]; // k < input.length when f > 0
      out.push(Math.round(a + (b - a) * f));
      this.pos += this.step;
    }
    if (input.length) this.prev = xs[input.length - 1];
    this.pos -= input.length;
    return Int16Array.from(out, (v) => Math.max(-32768, Math.min(32767, v)));
  }

  reset() {
    this.pos = 1;
    this.prev = 0;
    this.hist = [];
    this.sum = 0;
  }
}
