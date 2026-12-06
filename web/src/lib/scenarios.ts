import { emptyMon, monReducer } from './transcript'
import { niceDate, orderReason } from './summary'
import type { MonAction, MonState } from './transcript'
import type { Agent, Faq, Order, Summary } from './types'

// Simulated demo scenarios: all copy lives here as data, built from the workspace's own seed
// orders and knowledge base. Nothing here opens a mic, a socket or writes to the server.

export type Step = { delay: number } & (
  | { kind: 'say'; role: 'user' | 'agent'; text: string }
  | { kind: 'tool'; name: 'lookup_order'; args: unknown; result: unknown }
  | { kind: 'knowledge'; question: string; answer: string }
  | { kind: 'ticket'; ref: string; orderId: string; issueType: string; summary: string; priority: 'low' | 'normal' | 'high' }
  | { kind: 'summary'; summary: Summary })

export type Scenario = { id: string; title: string; line: string; steps: Step[] }
export type ScenarioInput = { agent: Agent; orders: Order[]; sampleLines: string[]; faqs: Faq[] }

export const SIM_BADGE = 'Simulated'
export const SIM_BANNER = 'Simulated demo — not microphone input. Nothing is sent to the server or saved.'
export const DEMO_TICKET_PREFIX = 'DEMO-'

const pace = (text: string) => Math.min(5200, 1300 + text.length * 40)
const say = (role: 'user' | 'agent', text: string): Step => ({ kind: 'say', role, text, delay: pace(text) })
const human = (s: string) => s.replace(/_/g, ' ')

function lookup(o: Order | undefined, id: string): Step {
  return { kind: 'tool', name: 'lookup_order', args: { order_id: id }, result: o ? { found: true, order: o } : { found: false }, delay: 1100 }
}

function summary(text: string, outcome: Summary['outcome'], intent: string, language: Summary['language'], details: Record<string, string>, actions: string[]): Step {
  return { kind: 'summary', delay: 900, summary: { text, intent, language, details, actionsCompleted: actions, unresolved: [], outcome, sentiment: 'neutral' } }
}

/** Order-id scenarios match on the id in the line; the return question on its wording. */
export function scenarioIdFor(line: string): string | null {
  if (/12345/.test(line)) return 'delayed'
  if (/12346/.test(line)) return 'out-for-delivery'
  if (/12348/.test(line)) return 'cancel'
  if (/return/i.test(line)) return 'return-window'
  return null
}

export function buildScenarios({ agent, orders, sampleLines, faqs }: ScenarioInput): Scenario[] {
  const o = (id: string) => orders.find((x) => x.orderId === id)
  const line = (id: string, fallback: string) => sampleLines.find((l) => scenarioIdFor(l) === id) ?? fallback
  const out: Scenario[] = []

  const d = o('12345')
  if (d) {
    const why = orderReason(d), eta = niceDate(d.eta)
    const ref = `${DEMO_TICKET_PREFIX}0001`
    out.push({ id: 'delayed', title: 'Delayed order → priority ticket', line: line('delayed', 'Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai.'), steps: [
      say('agent', agent.greeting),
      say('user', line('delayed', '')),
      lookup(d, d.orderId),
      say('agent', `Maine order ${d.orderId} check kiya. Yeh ${d.carrier} ke saath hai${why ? ` — ${why}` : ''}. Naya delivery estimate: ${eta || 'abhi pata nahi'}. Deri ke liye maafi chahti hoon. Kya main aapke liye ek priority ticket bana doon?`),
      say('user', 'Haan, please bana dijiye.'),
      { kind: 'ticket', ref, orderId: d.orderId, issueType: 'delivery_delay', summary: `Order ${d.orderId} delayed${why ? `: ${why}` : ''}`, priority: 'high', delay: 1100 },
      say('agent', `Ho gaya. Aapka priority ticket ${ref} ban gaya hai. Hamari team jald update degi.`),
      summary(`Customer reported order ${d.orderId} as late. The agent found it ${human(d.status)}${why ? ` (${why})` : ''}, shared the new ETA (${eta || 'unknown'}), apologised and raised a high-priority ticket on request.`,
        'ticket_created', 'order_status', 'mixed', { order_id: d.orderId, eta: eta || '—', ticket_ref: ref }, [`Looked up order ${d.orderId}`, `Created priority ticket ${ref}`]),
    ] })
  }

  const f = o('12346')
  if (f) out.push({ id: 'out-for-delivery', title: 'Where is my order?', line: line('out-for-delivery', 'Order 12346 kab aayega?'), steps: [
    say('user', line('out-for-delivery', 'Order 12346 kab aayega?')),
    lookup(f, f.orderId),
    say('agent', `Achhi khabar! Order ${f.orderId} ${human(f.status)} hai${orderReason(f) ? ` — ${orderReason(f)}` : ''}. Expected: ${niceDate(f.eta) || 'jald'}.`),
    summary(`Customer asked when order ${f.orderId} arrives. The agent confirmed it is ${human(f.status)} (ETA ${niceDate(f.eta) || 'unknown'}).`, 'resolved', 'order_status', 'mixed', { order_id: f.orderId, eta: niceDate(f.eta) || '—' }, [`Looked up order ${f.orderId}`]),
  ] })

  const c = o('12348')
  if (c) {
    const ref = `${DEMO_TICKET_PREFIX}0002`
    out.push({ id: 'cancel', title: 'Cancel an unshipped order', line: line('cancel', 'I want to cancel order 12348.'), steps: [
      say('user', line('cancel', 'I want to cancel order 12348.')),
      lookup(c, c.orderId),
      say('agent', `Order ${c.orderId} is still ${human(c.status)}${orderReason(c) ? ` (${orderReason(c)})` : ''}, so it can be cancelled before it ships. Shall I raise a cancellation request?`),
      say('user', 'Yes, please.'),
      { kind: 'ticket', ref, orderId: c.orderId, issueType: 'other', summary: `Cancellation requested for order ${c.orderId} before shipping`, priority: 'normal', delay: 1100 },
      say('agent', `Done — request ${ref} is raised. You will get a confirmation once it is processed.`),
      summary(`Customer asked to cancel order ${c.orderId}. It had not shipped, so the agent raised a cancellation request.`, 'ticket_created', 'cancellation', 'en', { order_id: c.orderId, ticket_ref: ref }, [`Looked up order ${c.orderId}`, `Created cancellation request ${ref}`]),
    ] })
  }

  const kb = faqs.find((x) => /return/i.test(x.question))
  const q = line('return-window', 'What is your return window?')
  out.push({ id: 'return-window', title: 'Policy question from the knowledge base', line: q, steps: [
    say('user', q),
    kb ? { kind: 'knowledge', question: kb.question, answer: kb.answer, delay: 900 } : { kind: 'knowledge', question: q, answer: '', delay: 900 },
    say('agent', kb ? kb.answer : 'I don\'t have that in my knowledge base, so I won\'t guess. I can raise a ticket for a teammate to confirm.'),
    summary(kb ? 'Customer asked about returns; the agent answered from the knowledge base.' : 'Customer asked about returns; the knowledge base had no entry, so the agent did not guess.', 'info_only', 'return_policy', 'en', {}, kb ? ['Answered from the knowledge base'] : []),
  ] })
  return out
}

/** Monitor actions for one step, stamped at `at` seconds. Pure: the same step always gives the same actions. */
export function stepActions(step: Step, i: number, at: number): MonAction[] {
  const m = { at, sim: true as const }
  switch (step.kind) {
    case 'say': return [{ type: 'transcript', turnId: `sim-${i}`, role: step.role, text: step.text, final: true, ...m }]
    case 'tool': return [{ type: 'tool', id: `sim-${i}`, name: step.name, args: step.args, status: 'ok', result: step.result, ms: step.delay, ...m }]
    case 'knowledge': return [{ type: 'knowledge', question: step.question, answer: step.answer, ...m }]
    case 'ticket': return [{ type: 'tool', id: `sim-${i}`, name: 'create_support_ticket', args: { order_id: step.orderId, issue_type: step.issueType, summary: step.summary, priority: step.priority }, status: 'ok', result: { ok: true, ticket_ref: step.ref, simulated: true }, ms: step.delay, ...m }]
    case 'summary': return [{ type: 'summary', summary: step.summary, ...m }]
  }
}

/** The monitor after the first `n` steps. A step's `delay` is how long it holds before the next one. */
export function monAt(steps: Step[], n: number): MonState {
  let s = emptyMon, t = 0
  for (let i = 0; i < Math.min(n, steps.length); i++) {
    for (const a of stepActions(steps[i], i, Math.round(t / 1000))) s = monReducer(s, a)
    t += steps[i].delay
  }
  return s
}

export const totalMs = (steps: Step[]) => steps.reduce((a, s) => a + s.delay, 0)

// Player state: which step we are on and whether the clock runs. The hook only owns the timer.
export type Player = { id: string | null; n: number; playing: boolean }
export type PlayerAction = { type: 'play'; id: string; reduced: boolean; len: number } | { type: 'pause' } | { type: 'resume'; len: number } | { type: 'tick'; len: number } | { type: 'skip'; len: number } | { type: 'reset' }
export const idlePlayer: Player = { id: null, n: 0, playing: false }

export function playerReducer(p: Player, a: PlayerAction): Player {
  switch (a.type) {
    case 'play': return a.reduced ? { id: a.id, n: a.len, playing: false } : { id: a.id, n: Math.min(1, a.len), playing: a.len > 1 }
    case 'pause': return p.playing ? { ...p, playing: false } : p
    case 'resume': return p.id && !p.playing && p.n < a.len ? { ...p, playing: true } : p
    case 'tick': { const n = Math.min(a.len, p.n + 1); return { ...p, n, playing: p.playing && n < a.len } }
    case 'skip': return p.id ? { ...p, n: a.len, playing: false } : p
    case 'reset': return idlePlayer
  }
}
