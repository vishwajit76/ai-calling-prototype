import type { ServerEvent } from './types'

// The live-call state machine. Pure, so every transition is unit-tested; useCall feeds it.
export type CallPhase = 'ready' | 'requesting-mic' | 'connecting' | 'listening' | 'agent-speaking' | 'processing' | 'ended' | 'failed'
export type FailReason = 'mic-denied' | 'connection-unavailable' | 'busy' | 'rate-limit' | 'server-error'

export type CallState = {
  phase: CallPhase
  reason?: FailReason
  message?: string
  endReason?: 'user' | 'timeout' | 'gemini_closed' | 'error' | 'agent' | 'idle'
  /** Set at server `status:live`; the timer exists only after this. */
  connectedAt?: number
  maxSeconds?: number
  /** Running tool calls by id -> name; non-empty means "processing". */
  tools: Record<string, string>
  speaking: boolean
  quietSince?: number
  /** Hang-up sent, waiting for summary + `ended`. */
  wrappingUp: boolean
}

export type CallAction =
  | { type: 'start' }
  | { type: 'mic-ok' }
  | { type: 'mic-failed'; message: string }
  | { type: 'setup-failed'; message: string }
  | { type: 'event'; ev: ServerEvent; now: number }
  | { type: 'level'; level: number; now: number }
  | { type: 'hangup' }
  | { type: 'socket-closed'; now: number }
  | { type: 'reset' }

export const initialCall: CallState = { phase: 'ready', tools: {}, speaking: false, wrappingUp: false }

// Playback RMS hysteresis: speaking above ON, back to listening after QUIET_MS below OFF.
export const LEVEL_ON = 0.012, LEVEL_OFF = 0.006, QUIET_MS = 700

export const isActive = (p: CallPhase) => p === 'requesting-mic' || p === 'connecting' || p === 'listening' || p === 'agent-speaking' || p === 'processing'
const inCall = (p: CallPhase) => p === 'listening' || p === 'agent-speaking' || p === 'processing'

export function classifyError(message = ''): FailReason {
  if (/busy/i.test(message)) return 'busy'
  if (/limit/i.test(message)) return 'rate-limit'
  return 'server-error'
}

/** Derived phase once connected: tools beat speech beat listening. */
function settle(s: CallState): CallState {
  if (!inCall(s.phase)) return s
  const phase: CallPhase = Object.keys(s.tools).length ? 'processing' : s.speaking ? 'agent-speaking' : 'listening'
  return phase === s.phase ? s : { ...s, phase }
}

export function callReducer(s: CallState, a: CallAction): CallState {
  switch (a.type) {
    case 'start':
      return isActive(s.phase) ? s : { ...initialCall, phase: 'requesting-mic' }
    case 'mic-ok':
      return s.phase === 'requesting-mic' ? { ...s, phase: 'connecting' } : s
    case 'mic-failed':
      return s.phase === 'requesting-mic' ? { ...s, phase: 'failed', reason: 'mic-denied', message: a.message } : s
    case 'setup-failed':
      return isActive(s.phase) ? { ...initialCall, phase: 'failed', reason: 'server-error', message: a.message } : s
    case 'hangup':
      return inCall(s.phase) || s.phase === 'connecting' ? { ...s, wrappingUp: true } : s
    case 'reset':
      return isActive(s.phase) ? s : initialCall
    case 'socket-closed':
      if (s.phase === 'failed' || s.phase === 'ended' || s.phase === 'ready') return s
      if (s.phase === 'connecting' && !s.wrappingUp) return { ...s, phase: 'failed', reason: 'connection-unavailable', tools: {}, speaking: false }
      return { ...s, phase: 'ended', tools: {}, speaking: false, wrappingUp: false }
    case 'level': {
      if (!inCall(s.phase)) return s
      if (a.level >= LEVEL_ON) return s.speaking && s.quietSince === undefined ? s : settle({ ...s, speaking: true, quietSince: undefined })
      if (!s.speaking || a.level > LEVEL_OFF) return s.quietSince === undefined ? s : { ...s, quietSince: undefined }
      if (s.quietSince === undefined) return { ...s, quietSince: a.now }
      return a.now - s.quietSince >= QUIET_MS ? settle({ ...s, speaking: false, quietSince: undefined }) : s
    }
    case 'event': {
      const ev = a.ev
      if (s.phase === 'failed' || s.phase === 'ended' || s.phase === 'ready') return s
      switch (ev.type) {
        case 'session': return { ...s, maxSeconds: ev.maxSeconds }
        case 'status':
          if (ev.state === 'live' && (s.phase === 'connecting' || s.phase === 'requesting-mic')) return settle({ ...s, phase: 'listening', connectedAt: a.now })
          if (ev.state === 'error') return { ...s, phase: 'failed', reason: classifyError(ev.message), message: ev.message, tools: {}, speaking: false, wrappingUp: false }
          return s
        case 'tool': {
          const tools = { ...s.tools }
          if (ev.status === 'started') tools[ev.id] = ev.name; else delete tools[ev.id]
          return settle({ ...s, tools })
        }
        case 'interrupted': return settle({ ...s, speaking: false, quietSince: undefined })
        case 'transcript':
          // Customer words mean the agent is not talking; agent words alone never flip it (text leads audio).
          return ev.role === 'user' && ev.text && s.speaking ? settle({ ...s, speaking: false, quietSince: undefined }) : s
        case 'ended':
          if (ev.reason === 'error' && !s.wrappingUp && !inCall(s.phase)) return { ...s, phase: 'failed', reason: 'server-error', tools: {}, speaking: false }
          return { ...s, phase: 'ended', endReason: ev.reason, tools: {}, speaking: false, wrappingUp: false }
        default: return s
      }
    }
  }
}

/** One line of copy per state; the component renders it, never invents its own. */
export function callCopy(s: CallState, toolLabel: (name: string) => string): { label: string; button: string; detail?: string } {
  switch (s.phase) {
    case 'ready': return { label: 'Ready', button: 'Start call' }
    case 'requesting-mic': return { label: 'Requesting microphone', button: 'Waiting for microphone…' }
    case 'connecting': return { label: 'Connecting', button: s.wrappingUp ? 'Cancelling…' : 'Cancel' }
    case 'listening': return { label: 'Listening', button: s.wrappingUp ? 'Wrapping up…' : 'End call' }
    case 'agent-speaking': return { label: 'Agent speaking', button: s.wrappingUp ? 'Wrapping up…' : 'End call' }
    case 'processing': {
      const names = Object.values(s.tools)
      return { label: names.length ? toolLabel(names[names.length - 1]) : 'Working…', button: s.wrappingUp ? 'Wrapping up…' : 'End call' }
    }
    case 'ended': return { label: 'Call ended', button: 'Start new call', detail: s.endReason === 'timeout' ? 'The 3-minute demo limit was reached, so the call ended automatically.' : s.endReason === 'gemini_closed' ? 'The voice model closed the session.' : s.endReason === 'agent' ? 'The agent said goodbye and ended the call, since you had nothing else to ask.' : s.endReason === 'idle' ? 'The call ended automatically after about 30 seconds of silence.' : undefined }
    case 'failed': return { label: 'Call failed', button: 'Retry', detail: FAIL_COPY[s.reason ?? 'server-error'] }
  }
}

export const FAIL_COPY: Record<FailReason, string> = {
  'mic-denied': 'The browser did not give us the microphone. Allow microphone access in the address bar, then retry. You can also run a demo scenario without a mic.',
  'connection-unavailable': 'We could not reach the call server. Check your connection and retry in a moment.',
  busy: 'All demo lines are busy right now. Please retry in a minute, or run a demo scenario meanwhile.',
  'rate-limit': 'Your network has used this hour\'s demo calls. Please come back later, or run a demo scenario meanwhile.',
  'server-error': 'Something went wrong on our side and the call could not continue. Please retry.',
}
