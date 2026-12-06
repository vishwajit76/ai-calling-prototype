import type { CallDetail, ServerEvent, Summary, ToolEvent } from './types'

/** `at` = seconds since the call connected (absent in history); `sim` marks scripted demo items. */
type Meta = { at?: number; sim?: boolean }
export type FeedItem = Meta & (
  | { kind: 'turn'; turnId: string; role: 'user' | 'agent'; text: string; final: boolean; intent?: string; confidence?: number }
  | ({ kind: 'tool' } & ToolEvent)
  | { kind: 'knowledge'; key: string; question: string; answer: string }
  | { kind: 'interrupted'; key: string })
export type MonAction = (ServerEvent | { type: 'reset' } | { type: 'knowledge'; question: string; answer: string }) & Meta

export type MonState = {
  feed: FeedItem[]
  summary: Summary | null
  session: { callId: string; agentName: string; model: string; maxSeconds: number } | null
  ended: boolean
}

export const emptyMon: MonState = { feed: [], summary: null, session: null, ended: false }

export function monReducer(s: MonState, ev: MonAction): MonState {
  const meta: Meta = { ...(ev.at !== undefined ? { at: ev.at } : {}), ...(ev.sim ? { sim: true } : {}) }
  switch (ev.type) {
    case 'reset':
      return emptyMon
    case 'session':
      return { ...emptyMon, session: { callId: ev.callId, agentName: ev.agentName, model: ev.model, maxSeconds: ev.maxSeconds } }
    case 'transcript': {
      const i = s.feed.findIndex((f) => f.kind === 'turn' && f.turnId === ev.turnId)
      if (i < 0) {
        if (!ev.text && ev.final) return s
        return { ...s, feed: [...s.feed, { kind: 'turn', turnId: ev.turnId, role: ev.role, text: ev.text, final: ev.final, ...meta }] }
      }
      const cur = s.feed[i] as Extract<FeedItem, { kind: 'turn' }>
      const next = { ...cur, text: cur.text + ev.text, final: cur.final || ev.final }
      return { ...s, feed: s.feed.map((f, j) => (j === i ? next : f)) }
    }
    case 'intent': {
      return { ...s, feed: s.feed.map((f) => (f.kind === 'turn' && f.turnId === ev.turnId ? { ...f, intent: ev.intent, confidence: ev.confidence } : f)) }
    }
    case 'interrupted':
      return { ...s, feed: [...s.feed, { kind: 'interrupted', key: `int-${s.feed.length}`, ...meta }] }
    case 'knowledge':
      return { ...s, feed: [...s.feed, { kind: 'knowledge', key: `kb-${s.feed.length}`, question: ev.question, answer: ev.answer, ...meta }] }
    case 'tool': {
      const { type: _t, at: _a, sim: _s, ...t } = ev
      const i = s.feed.findIndex((f) => f.kind === 'tool' && f.id === ev.id)
      if (i < 0) return { ...s, feed: [...s.feed, { kind: 'tool', ...t, ...meta }] }
      return { ...s, feed: s.feed.map((f, j) => (j === i ? { ...f, kind: 'tool', ...t } as FeedItem : f)) }
    }
    case 'summary':
      return { ...s, summary: ev.summary }
    case 'ended':
      return { ...s, ended: true }
    default:
      return s
  }
}

export function monFromDetail(d: CallDetail): MonState {
  const feed: FeedItem[] = d.transcript.map((t) => ({ kind: 'turn', turnId: t.turnId, role: t.role, text: t.text, final: true }))
  for (const t of d.toolCalls) feed.push({ kind: 'tool', ...t })
  return { feed, summary: d.summary, session: { callId: d.id, agentName: d.agentName, model: d.model, maxSeconds: 0 }, ended: true }
}
