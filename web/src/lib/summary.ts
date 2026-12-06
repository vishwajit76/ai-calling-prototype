import type { Outcome, Summary, ToolStatus } from './types'

export const OUTCOME_META: Record<Outcome, { label: string; color: string }> = {
  resolved: { label: 'Resolved', color: 'success' },
  ticket_created: { label: 'Ticket created', color: 'processing' },
  escalated: { label: 'Escalated', color: 'warning' },
  abandoned: { label: 'Abandoned', color: 'default' },
  info_only: { label: 'Info only', color: 'cyan' },
}
export function outcomeMeta(o: Outcome | null | undefined) {
  return o ? (OUTCOME_META[o] ?? { label: humanize(String(o)), color: 'default' }) : { label: 'No outcome', color: 'default' }
}

export const SENTIMENT_META: Record<Summary['sentiment'], { label: string; color: string }> = {
  positive: { label: 'Positive', color: 'success' },
  neutral: { label: 'Neutral', color: 'default' },
  negative: { label: 'Negative', color: 'error' },
}

export function humanize(s: string): string {
  const t = s.replace(/[_-]+/g, ' ').trim()
  return t ? t[0].toUpperCase() + t.slice(1) : ''
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !isFinite(sec)) return '—'
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function prettyJson(v: unknown): string {
  if (v === undefined) return ''
  try { return JSON.stringify(v, null, 2) } catch { return String(v) }
}

export function detailEntries(d: Record<string, string> | undefined): [string, string][] {
  return Object.entries(d ?? {}).filter(([, v]) => v != null && String(v).trim() !== '').map(([k, v]) => [humanize(k), String(v)])
}

export const TOOL_STATUS_META: Record<ToolStatus, { label: string; color: string }> = {
  started: { label: 'Running', color: 'processing' },
  ok: { label: 'OK', color: 'success' },
  rejected: { label: 'Rejected', color: 'warning' },
  error: { label: 'Error', color: 'error' },
}

export const TOOL_LABEL: Record<string, string> = { lookup_order: 'Order lookup', create_support_ticket: 'Support ticket' }
export const toolLabel = (name: string) => TOOL_LABEL[name] ?? humanize(name)
/** Status-pill copy while a tool runs. */
export const toolBusyLabel = (name: string) => (name === 'lookup_order' ? 'Looking up order…' : name === 'create_support_ticket' ? 'Creating ticket…' : `Running ${humanize(name)}…`)

const rec = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {})
/** One readable line for a tool card; raw JSON stays behind "Details". */
export function toolHeadline(t: { name: string; args: unknown; status: ToolStatus; result?: unknown; error?: string }): string {
  const a = rec(t.args), r = rec(t.result)
  const id = a.order_id ? String(a.order_id) : ''
  if (t.status === 'started') return t.name === 'lookup_order' ? `Looking up order ${id}…` : t.name === 'create_support_ticket' ? 'Creating a support ticket…' : 'Running…'
  if (t.status !== 'ok') return t.error || r.error || (t.status === 'rejected' ? 'Rejected by validation' : 'Failed')
  if (t.name === 'lookup_order') {
    if (!r.found) return `No order ${id} in the demo data`
    const o = rec(r.order)
    return [`Order ${o.orderId ?? id}`, o.status ? humanize(String(o.status)) : '', o.eta ? `ETA ${niceDate(o.eta)}` : '', orderReason(o)].filter(Boolean).join(' · ')
  }
  if (t.name === 'create_support_ticket') {
    if (r.ok === false) return r.error ? String(r.error) : 'Ticket not created'
    return `Ticket ${r.ticket_ref ?? ''} ${r.duplicate ? 'already exists' : 'created'}${a.priority ? ` · ${humanize(String(a.priority))} priority` : ''}`
  }
  return 'Done'
}

export const relTime = (sec: number | undefined) => (sec == null ? '' : `+${formatDuration(sec)}`)

/** Seed dates arrive as ISO strings; show them as "8 Dec". Anything else passes through. */
export function niceDate(s: string | null | undefined): string {
  if (!s) return ''
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return s
  const d = new Date(s.length === 10 ? `${s}T12:00:00` : s)
  return isNaN(+d) ? s : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}
/** Why an order is where it is: the note if there is one, else the last update when it is prose. */
export const orderReason = (o: { note?: string; lastUpdate?: string }) => o.note || (o.lastUpdate && !/^\d{4}-\d{2}-\d{2}/.test(o.lastUpdate) ? o.lastUpdate : '')
