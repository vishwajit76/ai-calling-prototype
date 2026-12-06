export type Agent = { name: string; business: string; personality: string; languages: ('hi' | 'en')[]; greeting: string; guidelines: string; escalation: string; voice: string }
export type Order = { orderId: string; customer: string; status: string; eta: string | null; carrier: string; items: string[]; lastUpdate: string; note?: string }
export type Ticket = { ref: string; orderId: string | null; issueType: string; summary: string; priority: 'low' | 'normal' | 'high'; callId: string; createdAt: string }
export type Outcome = 'resolved' | 'ticket_created' | 'escalated' | 'abandoned' | 'info_only'
export type Summary = { text: string; intent: string; language: 'hi' | 'en' | 'mixed'; details: Record<string, string>; actionsCompleted: string[]; unresolved: string[]; outcome: Outcome; sentiment: 'positive' | 'neutral' | 'negative' }
export type ToolStatus = 'started' | 'ok' | 'rejected' | 'error'
export type ToolEvent = { type?: 'tool'; id: string; name: string; args: unknown; status: ToolStatus; result?: unknown; error?: string; ms?: number }
export type CallRow = { id: string; channel: 'web' | 'carrier'; startedAt: string; durationSec: number | null; outcome: Outcome | null; intent: string | null; status: string }
export type CallDetail = CallRow & { agentName: string; model: string; transcript: { turnId: string; role: 'user' | 'agent'; text: string }[]; toolCalls: ToolEvent[]; summary: Summary | null; usage: Record<string, number> | null }
export type Config = { agent: Agent; models: { live: string; text: string }; limits: { maxCallSeconds: number }; voices: string[]; demo: { orders: Order[]; sampleLines: string[] } }
export type Faq = { id: string; question: string; answer: string }

export type ServerEvent =
  | { type: 'session'; callId: string; agentName: string; model: string; maxSeconds: number }
  | { type: 'status'; state: 'connecting' | 'live' | 'ended' | 'error'; message?: string }
  | { type: 'transcript'; turnId: string; role: 'user' | 'agent'; text: string; final: boolean }
  | { type: 'interrupted' }
  | { type: 'intent'; turnId: string; intent: string; confidence: number }
  | ({ type: 'tool' } & ToolEvent)
  | { type: 'summary'; summary: Summary }
  | { type: 'ended'; reason: 'user' | 'timeout' | 'gemini_closed' | 'error' | 'agent' | 'idle' }
