import { describe, expect, it } from 'vitest'
import { Resampler, floatToPcm16, pcm16ToFloat, rms } from './pcm'
import { emptyMon, monFromDetail, monReducer } from './transcript'
import { detailEntries, formatDuration, humanize, outcomeMeta, prettyJson } from './summary'
import type { ServerEvent, Summary } from './types'

describe('pcm', () => {
  it('clamps and converts float to int16', () => {
    expect(Array.from(floatToPcm16(Float32Array.of(0, 1, -1, 2, -2, 0.5)))).toEqual([0, 32767, -32768, 32767, -32768, 16384])
  })
  it('round-trips int16 -> float -> int16 and ignores odd trailing byte', () => {
    const src = Int16Array.of(-32768, -1, 0, 1, 12345, 32767)
    const f = pcm16ToFloat(src.buffer)
    const back = floatToPcm16(f) // 1/32768 down vs 32767 up: off by at most one LSB at full scale
    src.forEach((v, i) => expect(Math.abs(back[i] - v)).toBeLessThanOrEqual(1))
    expect(pcm16ToFloat(new ArrayBuffer(5)).length).toBe(2)
  })
  it('is little-endian', () => {
    expect(pcm16ToFloat(Uint8Array.of(0x00, 0x40).buffer)[0]).toBeCloseTo(0.5)
  })
  it('resamples 48k->16k to a third of the length, preserving a ramp, across chunks', () => {
    const ramp = Float32Array.from({ length: 4800 }, (_, i) => i / 4800)
    const one = new Resampler(48000, 16000).process(ramp)
    const r = new Resampler(48000, 16000)
    const parts = [r.process(ramp.slice(0, 1000)), r.process(ramp.slice(1000, 1001)), r.process(ramp.slice(1001))]
    const chunked = Float32Array.from(parts.flatMap((p) => Array.from(p)))
    expect(one.length).toBeGreaterThanOrEqual(1598); expect(one.length).toBeLessThanOrEqual(1600)
    expect(chunked.length).toBe(one.length)
    for (let i = 0; i < one.length; i++) expect(chunked[i]).toBeCloseTo(one[i], 5)
    expect(one[10]).toBeCloseTo((10 * 3) / 4800, 4)
  })
  it('24k->16k and identity ratio', () => {
    const x = Float32Array.from({ length: 480 }, (_, i) => Math.sin(i / 7))
    expect(new Resampler(24000, 16000).process(x).length).toBeGreaterThanOrEqual(318)
    expect(Array.from(new Resampler(16000, 16000).process(x.slice(0, 5)))).toEqual(Array.from(x.slice(0, 4)))
  })
  it('rms', () => { expect(rms(Float32Array.of(1, -1))).toBe(1); expect(rms(new Float32Array(0))).toBe(0) })
})

const T = (turnId: string, text: string, final = false, role: 'user' | 'agent' = 'user'): ServerEvent => ({ type: 'transcript', turnId, role, text, final })
describe('monReducer', () => {
  it('appends deltas per turnId, finalises, ignores empty final for unknown turn', () => {
    let s = emptyMon
    for (const e of [T('a', 'Mera '), T('a', 'order'), T('b', 'Namaste', false, 'agent'), T('a', ' kahan hai', true), T('c', '', true)]) s = monReducer(s, e)
    expect(s.feed).toHaveLength(2)
    expect(s.feed[0]).toMatchObject({ turnId: 'a', text: 'Mera order kahan hai', final: true })
    expect(s.feed[1]).toMatchObject({ turnId: 'b', final: false })
  })
  it('attaches intent, tracks tool lifecycle by id, marks interruption', () => {
    let s = monReducer(emptyMon, T('a', 'hi'))
    s = monReducer(s, { type: 'intent', turnId: 'a', intent: 'order_status', confidence: 0.9 })
    s = monReducer(s, { type: 'tool', id: 't1', name: 'lookup_order', args: { order_id: '12345' }, status: 'started' })
    s = monReducer(s, { type: 'interrupted' })
    s = monReducer(s, { type: 'tool', id: 't1', name: 'lookup_order', args: { order_id: '12345' }, status: 'ok', result: { found: true }, ms: 12 })
    expect(s.feed).toHaveLength(3)
    expect(s.feed[0]).toMatchObject({ intent: 'order_status', confidence: 0.9 })
    expect(s.feed[1]).toMatchObject({ kind: 'tool', status: 'ok', ms: 12 })
    expect(s.feed[2].kind).toBe('interrupted')
  })
  it('session resets, summary and ended stick', () => {
    let s = monReducer(emptyMon, T('a', 'x'))
    s = monReducer(s, { type: 'session', callId: 'c1', agentName: 'A', model: 'm', maxSeconds: 60 })
    expect(s.feed).toHaveLength(0); expect(s.session?.callId).toBe('c1')
    const summary = { text: 't' } as Summary
    s = monReducer(monReducer(s, { type: 'summary', summary }), { type: 'ended', reason: 'user' })
    expect(s.summary).toBe(summary); expect(s.ended).toBe(true)
  })
  it('builds from call detail', () => {
    const m = monFromDetail({ id: 'c', channel: 'web', startedAt: '', durationSec: 1, outcome: null, intent: null, status: 'ended', agentName: 'A', model: 'm', transcript: [{ turnId: '1', role: 'user', text: 'hi' }], toolCalls: [{ id: 't', name: 'n', args: {}, status: 'ok' }], summary: null, usage: null })
    expect(m.feed.map((f) => f.kind)).toEqual(['turn', 'tool'])
  })
})

describe('summary helpers', () => {
  it('formats', () => {
    expect(formatDuration(65)).toBe('1:05'); expect(formatDuration(null)).toBe('—'); expect(formatDuration(-3)).toBe('0:00')
    expect(humanize('order_status')).toBe('Order status')
    expect(outcomeMeta('ticket_created').label).toBe('Ticket created'); expect(outcomeMeta(null).label).toBe('No outcome')
    expect(outcomeMeta('weird' as never).label).toBe('Weird')
    expect(detailEntries({ order_id: '12345', empty: ' ' })).toEqual([['Order id', '12345']])
    expect(prettyJson({ a: 1 })).toBe('{\n  "a": 1\n}'); expect(prettyJson(undefined)).toBe('')
  })
})
