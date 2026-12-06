import { describe, expect, it } from 'vitest'
import { callReducer, callCopy, initialCall, isActive, QUIET_MS } from './callState'
import type { CallAction, CallState } from './callState'
import { buildScenarios, idlePlayer, monAt, playerReducer, scenarioIdFor } from './scenarios'
import { agentDirty, parseImport, validateAgent, FAQ_CAP } from './forms'
import { niceDate, toolHeadline } from './summary'
import type { Agent, Order, ServerEvent } from './types'

const run = (acts: CallAction[], s: CallState = initialCall) => acts.reduce(callReducer, s)
const ev = (e: ServerEvent, now = 1000): CallAction => ({ type: 'event', ev: e, now })
const live: CallAction[] = [{ type: 'start' }, { type: 'mic-ok' }, ev({ type: 'session', callId: 'c', agentName: 'A', model: 'm', maxSeconds: 180 }), ev({ type: 'status', state: 'live' }, 5000)]
const label = (n: string) => n

describe('call state machine', () => {
  it('ready -> requesting-mic -> connecting -> listening, timer starts only at live', () => {
    let s = run([{ type: 'start' }]); expect(s.phase).toBe('requesting-mic'); expect(s.connectedAt).toBeUndefined()
    s = run([{ type: 'mic-ok' }], s); expect(s.phase).toBe('connecting')
    s = run([ev({ type: 'session', callId: 'c', agentName: 'A', model: 'm', maxSeconds: 180 })], s)
    expect(s.phase).toBe('connecting'); expect(s.maxSeconds).toBe(180); expect(s.connectedAt).toBeUndefined()
    s = run([ev({ type: 'status', state: 'live' }, 5000)], s); expect(s.phase).toBe('listening'); expect(s.connectedAt).toBe(5000)
  })
  it('agent-speaking from playback level with hysteresis, back to listening after quiet', () => {
    let s = run(live)
    s = callReducer(s, { type: 'level', level: 0.05, now: 6000 }); expect(s.phase).toBe('agent-speaking')
    s = callReducer(s, { type: 'level', level: 0.009, now: 6100 }); expect(s.phase).toBe('agent-speaking') // between thresholds
    s = callReducer(s, { type: 'level', level: 0, now: 6200 }); expect(s.phase).toBe('agent-speaking')
    s = callReducer(s, { type: 'level', level: 0.05, now: 6300 }); expect(s.quietSince).toBeUndefined() // a blip resets quiet
    s = callReducer(s, { type: 'level', level: 0, now: 6400 })
    s = callReducer(s, { type: 'level', level: 0, now: 6400 + QUIET_MS }); expect(s.phase).toBe('listening')
  })
  it('interrupted and customer words return to listening immediately', () => {
    let s = callReducer(run(live), { type: 'level', level: 0.05, now: 6000 })
    expect(callReducer(s, ev({ type: 'interrupted' })).phase).toBe('listening')
    expect(callReducer(s, ev({ type: 'transcript', turnId: 'u', role: 'user', text: 'haan', final: false })).phase).toBe('listening')
    expect(callReducer(s, ev({ type: 'transcript', turnId: 'u', role: 'user', text: '', final: true })).phase).toBe('agent-speaking')
  })
  it('tool started -> processing with label, terminal -> back', () => {
    let s = run([...live, ev({ type: 'tool', id: 't1', name: 'lookup_order', args: {}, status: 'started' })])
    expect(s.phase).toBe('processing'); expect(callCopy(s, (n) => `L:${n}`).label).toBe('L:lookup_order')
    s = callReducer(s, { type: 'level', level: 0.05, now: 7000 }); expect(s.phase).toBe('processing') // tools beat speech
    s = callReducer(s, ev({ type: 'tool', id: 't1', name: 'lookup_order', args: {}, status: 'ok' })); expect(s.phase).toBe('agent-speaking')
  })
  it('hang-up -> wrapping up -> ended; timeout explains the demo limit', () => {
    let s = run([...live, { type: 'hangup' }]); expect(s.wrappingUp).toBe(true); expect(isActive(s.phase)).toBe(true)
    expect(callCopy(s, label).button).toBe('Wrapping up…')
    s = callReducer(s, ev({ type: 'ended', reason: 'user' })); expect(s.phase).toBe('ended'); expect(s.wrappingUp).toBe(false)
    const t = run([...live, ev({ type: 'ended', reason: 'timeout' })]); expect(callCopy(t, label).detail).toMatch(/3-minute/)
  })
  it('error paths: mic denied, connection refused, busy, rate limit, server error', () => {
    const mic = run([{ type: 'start' }, { type: 'mic-failed', message: 'blocked' }])
    expect(mic).toMatchObject({ phase: 'failed', reason: 'mic-denied' }); expect(callCopy(mic, label).button).toBe('Retry')
    expect(run([{ type: 'start' }, { type: 'mic-ok' }, { type: 'socket-closed', now: 1 }])).toMatchObject({ phase: 'failed', reason: 'connection-unavailable' })
    const busy = run([{ type: 'start' }, { type: 'mic-ok' }, ev({ type: 'status', state: 'error', message: 'All lines are busy, try again in a minute.' }), ev({ type: 'ended', reason: 'error' }), { type: 'socket-closed', now: 1 }])
    expect(busy).toMatchObject({ phase: 'failed', reason: 'busy' })
    expect(run([{ type: 'start' }, { type: 'mic-ok' }, ev({ type: 'status', state: 'error', message: 'Hourly call limit reached for your network.' })]).reason).toBe('rate-limit')
    expect(run([...live, ev({ type: 'status', state: 'error', message: 'Could not reach the voice model.' })])).toMatchObject({ phase: 'failed', reason: 'server-error', tools: {} })
    expect(run([{ type: 'start' }, { type: 'mic-ok' }, { type: 'setup-failed', message: 'x' }]).reason).toBe('server-error')
    expect(run([{ type: 'start' }, { type: 'mic-ok' }, ev({ type: 'ended', reason: 'error' })]).phase).toBe('failed')
  })
  it('retry and reset start clean; start is ignored while active', () => {
    const f = run([{ type: 'start' }, { type: 'mic-failed', message: 'x' }])
    expect(callReducer(f, { type: 'start' })).toEqual({ ...initialCall, phase: 'requesting-mic' })
    const l = run(live); expect(callReducer(l, { type: 'start' })).toBe(l); expect(callReducer(l, { type: 'reset' })).toBe(l)
    expect(callReducer(f, { type: 'reset' })).toEqual(initialCall)
  })
  it('invariant: an in-call phase always has connectedAt (the timer), whatever the event order', () => {
    const all: CallAction[] = [ev({ type: 'tool', id: 'x', name: 'lookup_order', args: {}, status: 'started' }), { type: 'level', level: 0.05, now: 2 }, ev({ type: 'interrupted' }), ev({ type: 'transcript', turnId: 'a', role: 'agent', text: 'hi', final: false })]
    for (const pre of [[{ type: 'start' }], [{ type: 'start' }, { type: 'mic-ok' }]] as CallAction[][]) {
      const s = run([...pre, ...all])
      expect(['listening', 'agent-speaking', 'processing']).not.toContain(s.phase)
    }
    let s = run(live)
    for (const a of all) { s = callReducer(s, a); if (['listening', 'agent-speaking', 'processing'].includes(s.phase)) expect(s.connectedAt).toBe(5000) }
  })
})

const orders: Order[] = [
  { orderId: '12345', customer: 'P', status: 'delayed', eta: '8 Dec', carrier: 'BlueDart', items: ['x'], lastUpdate: 'Held at hub' },
  { orderId: '12346', customer: 'R', status: 'out_for_delivery', eta: 'today', carrier: 'D', items: ['y'], lastUpdate: 'Out with rider' },
  { orderId: '12348', customer: 'V', status: 'processing', eta: '10 Dec', carrier: 'D', items: ['z'], lastUpdate: 'Being packed' },
]
const agent = { name: 'Aarohi', business: 'B', personality: '', languages: ['hi'], greeting: 'Namaste!', guidelines: '', escalation: '', voice: 'Aoede' } as Agent
const lines = ['Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai.', 'What is your return window?', 'Order 12346 kab aayega?', 'I want to cancel order 12348.']
const scs = buildScenarios({ agent, orders, sampleLines: lines, faqs: [{ id: '1', question: 'What is the return window?', answer: '7 days.' }] })

describe('scenario engine', () => {
  it('maps every sample line to a scenario', () => { expect(lines.map(scenarioIdFor)).toEqual(['delayed', 'return-window', 'out-for-delivery', 'cancel']) })
  it('delayed: deterministic order, values from config, simulated ticket ref, summary last', () => {
    const d = scs.find((s) => s.id === 'delayed')!
    expect(d.steps.map((s) => s.kind)).toEqual(['say', 'say', 'tool', 'say', 'say', 'ticket', 'say', 'summary'])
    const m = monAt(d.steps, d.steps.length)
    expect(m.feed.every((f) => f.sim)).toBe(true)
    expect(m.feed.map((f) => f.kind)).toEqual(['turn', 'turn', 'tool', 'turn', 'turn', 'tool', 'turn'])
    const agentTurn = m.feed[3] as { text: string }; expect(agentTurn.text).toContain('8 Dec'); expect(agentTurn.text).toContain('Held at hub')
    const ticket = m.feed[5] as { result: { ticket_ref: string } }; expect(ticket.result.ticket_ref).toBe('DEMO-0001')
    expect(m.summary?.outcome).toBe('ticket_created')
    expect(JSON.stringify(monAt(d.steps, 8))).toBe(JSON.stringify(m)) // deterministic
    const ats = m.feed.map((f) => f.at!); expect(ats[0]).toBe(0); expect([...ats].sort((a, b) => a - b)).toEqual(ats)
  })
  it('return window uses the knowledge base, and is honest when no entry exists', () => {
    const r = scs.find((s) => s.id === 'return-window')!
    expect(monAt(r.steps, 9).feed.find((f) => f.kind === 'knowledge')).toMatchObject({ answer: '7 days.' })
    const none = buildScenarios({ agent, orders, sampleLines: lines, faqs: [] }).find((s) => s.id === 'return-window')!
    expect(monAt(none.steps, 9).feed.find((f) => f.kind === 'knowledge')).toMatchObject({ answer: '' })
  })
  it('missing seed orders drop their scenarios instead of inventing data', () => { expect(buildScenarios({ agent, orders: [], sampleLines: lines, faqs: [] }).map((s) => s.id)).toEqual(['return-window']) })
  it('player: play shows step 1, ticks to the end, pause/resume, skip, reset, reduced motion completes instantly', () => {
    let p = playerReducer(idlePlayer, { type: 'play', id: 'delayed', reduced: false, len: 3 }); expect(p).toEqual({ id: 'delayed', n: 1, playing: true })
    p = playerReducer(p, { type: 'pause' }); expect(p.playing).toBe(false)
    p = playerReducer(p, { type: 'resume', len: 3 }); expect(p.playing).toBe(true)
    p = playerReducer(p, { type: 'tick', len: 3 }); p = playerReducer(p, { type: 'tick', len: 3 }); expect(p).toEqual({ id: 'delayed', n: 3, playing: false })
    expect(playerReducer(p, { type: 'resume', len: 3 }).playing).toBe(false)
    expect(playerReducer(playerReducer(idlePlayer, { type: 'play', id: 'x', reduced: false, len: 5 }), { type: 'skip', len: 5 })).toEqual({ id: 'x', n: 5, playing: false })
    expect(playerReducer(idlePlayer, { type: 'play', id: 'x', reduced: true, len: 5 })).toEqual({ id: 'x', n: 5, playing: false })
    expect(playerReducer(p, { type: 'reset' })).toEqual(idlePlayer)
  })
})

describe('agent form', () => {
  it('dirty only when a rendered field differs', () => {
    expect(agentDirty(agent, {})).toBe(false)
    expect(agentDirty(agent, { ...agent })).toBe(false)
    expect(agentDirty(agent, { name: 'X' })).toBe(true)
    expect(agentDirty(agent, { languages: ['hi', 'en'] })).toBe(true)
  })
  it('validates required fields', () => {
    expect(validateAgent(agent)).toEqual({})
    expect(Object.keys(validateAgent({ ...agent, name: ' ', business: '', greeting: '', languages: [] })).sort()).toEqual(['business', 'greeting', 'languages', 'name'])
  })
})

describe('knowledge import', () => {
  it('pipe, CSV with quotes, header skip, blank lines', () => {
    const r = parseImport('question,answer\nQ1 | A1, with comma\n\n"Q2","A ""2"", ok"\nQ3,A3,more', 0)
    expect(r.items).toEqual([{ question: 'Q1', answer: 'A1, with comma' }, { question: 'Q2', answer: 'A "2", ok' }, { question: 'Q3', answer: 'A3,more' }])
    expect(r.errors).toEqual([])
  })
  it('reports malformed and oversize lines with line numbers', () => {
    const r = parseImport(`just a question\n | no question\nQ | ${'x'.repeat(2049)}\n${'q'.repeat(301)} | a`, 0)
    expect(r.items).toEqual([]); expect(r.errors).toHaveLength(4); expect(r.errors[2]).toMatch(/Line 3: answer/)
  })
  it('respects the cap', () => {
    const r = parseImport('a|1\nb|2\nc|3', FAQ_CAP - 2)
    expect(r.items).toHaveLength(2); expect(r.overCap).toBe(1)
    expect(parseImport('a|1', FAQ_CAP).items).toHaveLength(0)
  })
})

describe('tool headline', () => {
  it('reads lookups and tickets in words', () => {
    expect(toolHeadline({ name: 'lookup_order', args: { order_id: '12345' }, status: 'started' })).toBe('Looking up order 12345…')
    expect(toolHeadline({ name: 'lookup_order', args: { order_id: '1' }, status: 'ok', result: { found: false } })).toMatch(/No order 1/)
    expect(toolHeadline({ name: 'create_support_ticket', args: { priority: 'high' }, status: 'ok', result: { ok: true, ticket_ref: 'TCK-1' } })).toBe('Ticket TCK-1 created · High priority')
    expect(toolHeadline({ name: 'create_support_ticket', args: {}, status: 'error', error: 'boom' })).toBe('boom')
  })
})

describe('dates from the real seed', () => {
  it('formats ISO dates and hides ISO last-update stamps', () => {
    expect(niceDate('2026-12-08')).toBe('8 Dec'); expect(niceDate('in 2 days')).toBe('in 2 days')
    expect(toolHeadline({ name: 'lookup_order', args: { order_id: '12345' }, status: 'ok', result: { found: true, order: { orderId: '12345', status: 'delayed', eta: '2026-12-08', lastUpdate: '2026-12-06T12:43:44.737Z', note: 'Courier delay at hub' } } }))
      .toBe('Order 12345 · Delayed · ETA 8 Dec · Courier delay at hub')
  })
})
