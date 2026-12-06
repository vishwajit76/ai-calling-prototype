// Pure audio helpers. Resampler and floatToPcm16 are stringified into the capture worklet,
// so they must stay self-contained (no outer references, no class fields).

/** Streaming linear-interpolation resampler; keeps phase and last sample across chunks. */
export class Resampler {
  step: number
  pos: number
  prev: number
  constructor(from: number, to: number) {
    this.step = from / to
    this.pos = 0
    this.prev = 0
  }
  process(inp: Float32Array): Float32Array {
    const n = inp.length
    if (n === 0) return new Float32Array(0)
    const out: number[] = []
    let p = this.pos
    while (p < n - 1) {
      const i = Math.floor(p)
      const a = i < 0 ? this.prev : inp[i]
      const b = inp[i + 1]
      out.push(a + (b - a) * (p - i))
      p += this.step
    }
    this.pos = p - n
    this.prev = inp[n - 1]
    return Float32Array.from(out)
  }
}

export function floatToPcm16(f: Float32Array): Int16Array {
  const o = new Int16Array(f.length)
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]))
    o[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767)
  }
  return o
}

export function pcm16ToFloat(buf: ArrayBuffer): Float32Array {
  const n = buf.byteLength >> 1 // ignore a dangling odd byte
  const v = new DataView(buf)
  const o = new Float32Array(n)
  for (let i = 0; i < n; i++) o[i] = v.getInt16(i * 2, true) / 32768
  return o
}

export function rms(f: Float32Array): number {
  if (!f.length) return 0
  let s = 0
  for (let i = 0; i < f.length; i++) s += f[i] * f[i]
  return Math.sqrt(s / f.length)
}
