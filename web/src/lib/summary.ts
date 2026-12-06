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
