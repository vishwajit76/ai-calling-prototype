import { useEffect, useRef } from 'react'
import { Tag, Spin } from 'antd'
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled } from '@ant-design/icons'
import type { FeedItem, MonState } from '../lib/transcript'
import { SENTIMENT_META, TOOL_STATUS_META, detailEntries, humanize, outcomeMeta, prettyJson } from '../lib/summary'
import type { Summary } from '../lib/types'

export function ToolCard({ t }: { t: Extract<FeedItem, { kind: 'tool' }> }) {
  const m = TOOL_STATUS_META[t.status] ?? TOOL_STATUS_META.error
  const body = t.status === 'started' ? t.args : t.result ?? (t.error ? { error: t.error } : undefined)
  return (
    <div className="tool" role="group" aria-label={`Tool call ${t.name}`}>
      <div className="tool-h">
        {t.status === 'started' ? <Spin size="small" /> : t.status === 'ok' ? <CheckCircleFilled style={{ color: 'var(--ant-color-success)' }} /> : t.status === 'rejected' ? <ExclamationCircleFilled style={{ color: 'var(--ant-color-warning)' }} /> : <CloseCircleFilled style={{ color: 'var(--ant-color-error)' }} />}
        <code>{t.name}</code>
        <Tag color={m.color} variant="filled" style={{ marginInlineEnd: 0 }}>{m.label}</Tag>
        {t.ms != null && <span className="muted" style={{ fontSize: 12 }}>{t.ms} ms</span>}
      </div>
      {t.args !== undefined && t.status !== 'started' && <pre className="json" aria-label="arguments">{prettyJson(t.args)}</pre>}
      {body !== undefined && <pre className="json" aria-label={t.status === 'started' ? 'arguments' : 'result'}>{prettyJson(body)}</pre>}
    </div>
  )
}

export function SummaryCard({ s }: { s: Summary }) {
  const o = outcomeMeta(s.outcome), se = SENTIMENT_META[s.sentiment]
  const det = detailEntries(s.details)
  return (
    <div className="summary" role="region" aria-label="Call summary">
      <h4>Call summary</h4>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Tag color={o.color}>{o.label}</Tag>
        <Tag>{humanize(s.intent)}</Tag>
        {se && <Tag color={se.color}>{se.label}</Tag>}
        <Tag>{s.language === 'mixed' ? 'Hindi + English' : s.language === 'hi' ? 'Hindi' : 'English'}</Tag>
      </div>
      <div style={{ lineHeight: 1.55 }}>{s.text}</div>
      {det.length > 0 && <div className="kv">{det.map(([k, v]) => [<span key={k}>{k}</span>, <span key={k + 'v'}>{v}</span>])}</div>}
      {s.actionsCompleted.length > 0 && <><div className="who" style={{ marginTop: 12 }}>Actions completed</div><ul>{s.actionsCompleted.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
      {s.unresolved.length > 0 && <><div className="who" style={{ marginTop: 12 }}>Unresolved</div><ul>{s.unresolved.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
    </div>
  )
}

export function FeedView({ mon, pendingSummary, empty }: { mon: MonState; pendingSummary?: boolean; empty?: React.ReactNode }) {
  return (
    <>
      {mon.feed.map((f) => {
        if (f.kind === 'interrupted') return <div className="sys" key={f.key}>interrupted</div>
        if (f.kind === 'tool') return <ToolCard key={'t' + f.id} t={f} />
        const who = f.role === 'user' ? 'Customer' : 'Aarohi'
        return (
          <div className={`turn ${f.role}`} key={f.turnId}>
            <span className="who">{f.role === 'user' ? who : 'AI agent'}</span>
            <div className={`bubble${f.final ? '' : ' caret'}`} lang={undefined}>{f.text || '…'}</div>
            {f.intent && <Tag color="purple" variant="outlined" style={{ marginInlineEnd: 0 }}>{humanize(f.intent)}{f.confidence != null ? ` · ${Math.round(f.confidence * 100)}%` : ''}</Tag>}
          </div>
        )
      })}
      {pendingSummary && !mon.summary && <div className="sys"><Spin size="small" /> writing summary…</div>}
      {mon.summary && <SummaryCard s={mon.summary} />}
      {!mon.feed.length && !mon.summary && empty}
    </>
  )
}

/** Scrolling transcript/tool pane that sticks to the bottom unless the user scrolled up. */
export function Monitor({ mon, title, extra, pendingSummary, empty }: { mon: MonState; title: string; extra?: React.ReactNode; pendingSummary?: boolean; empty: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = box.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [mon])
  return (
    <div className="card monitor">
      <div className="mon-head"><strong>{title}</strong><span style={{ flex: 1 }} />{extra}</div>
      <div className="feed" ref={box} aria-live="polite" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        <FeedView mon={mon} pendingSummary={pendingSummary} empty={<div className="empty">{empty}</div>} />
      </div>
    </div>
  )
}
