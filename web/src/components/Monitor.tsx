import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Spin, Tag } from 'antd'
import { ArrowDownOutlined, BookOutlined, CheckCircleFilled, CloseCircleFilled, CustomerServiceOutlined, ExclamationCircleFilled, FileDoneOutlined, FlagOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons'
import type { FeedItem, MonState } from '../lib/transcript'
import { SENTIMENT_META, TOOL_STATUS_META, detailEntries, humanize, outcomeMeta, prettyJson, relTime, toolHeadline, toolLabel } from '../lib/summary'
import { SIM_BADGE } from '../lib/scenarios'
import type { Summary } from '../lib/types'

const SimTag = () => <Tag className="sim-tag" variant="outlined">{SIM_BADGE}</Tag>

/** Shared event header: icon + text label (never colour alone), relative time, simulated badge. */
function Head({ icon, label, at, sim, extra }: { icon: ReactNode; label: string; at?: number; sim?: boolean; extra?: ReactNode }) {
  return (
    <div className="ev-h">
      <span className="ev-ic" aria-hidden>{icon}</span>
      <span className="ev-label">{label}</span>
      {extra}
      <span style={{ flex: 1 }} />
      {sim && <SimTag />}
      {at != null && <span className="ev-time">{relTime(at)}</span>}
    </div>
  )
}

export function ToolCard({ t }: { t: Extract<FeedItem, { kind: 'tool' }> }) {
  const m = TOOL_STATUS_META[t.status] ?? TOOL_STATUS_META.error
  const icon = t.name === 'create_support_ticket' ? <FileDoneOutlined /> : <SearchOutlined />
  const state = t.status === 'started' ? <Spin size="small" /> : t.status === 'ok' ? <CheckCircleFilled style={{ color: 'var(--ok)' }} /> : t.status === 'rejected' ? <ExclamationCircleFilled style={{ color: 'var(--warn)' }} /> : <CloseCircleFilled style={{ color: 'var(--bad)' }} />
  return (
    <div className={`ev ev-tool${t.name === 'create_support_ticket' && t.status === 'ok' ? ' ev-ticket' : ''}`} role="group" aria-label={`${toolLabel(t.name)}: ${m.label}`}>
      <Head icon={icon} label={toolLabel(t.name)} at={t.at} sim={t.sim} extra={<span className="ev-state">{state}<span>{m.label}</span>{t.ms != null && t.status !== 'started' && <span className="muted">· {t.ms} ms</span>}</span>} />
      <div className="ev-body">{toolHeadline(t)}</div>
      {t.status !== 'started' && (
        <details className="ev-details">
          <summary>Details</summary>
          <div className="muted ev-sub">Arguments</div><pre className="json">{prettyJson(t.args)}</pre>
          {(t.result !== undefined || t.error) && <><div className="muted ev-sub">Result</div><pre className="json">{prettyJson(t.result ?? { error: t.error })}</pre></>}
        </details>
      )}
    </div>
  )
}

export function SummaryCard({ s, sim }: { s: Summary; sim?: boolean }) {
  const o = outcomeMeta(s.outcome), se = SENTIMENT_META[s.sentiment]
  const det = detailEntries(s.details)
  return (
    <div className="ev ev-summary" role="region" aria-label="Call summary">
      <Head icon={<FlagOutlined />} label="Call summary" sim={sim} />
      <div className="sum-outcome"><span className="muted">Outcome</span> <Tag color={o.color} style={{ marginInlineEnd: 0 }}>{o.label}</Tag></div>
      <div className="ev-body">{s.text}</div>
      {det.length > 0 && <div className="kv">{det.map(([k, v]) => [<span key={k}>{k}</span>, <span key={k + 'v'}>{v}</span>])}</div>}
      {s.actionsCompleted.length > 0 && <><div className="ev-sub muted">Actions completed</div><ul>{s.actionsCompleted.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
      {s.unresolved.length > 0 && <><div className="ev-sub muted">Unresolved</div><ul>{s.unresolved.map((a, i) => <li key={i}>{a}</li>)}</ul></>}
      <div className="sum-tags">
        <Tag>{humanize(s.intent)}</Tag>
        {se && <Tag color={se.color}>{se.label} sentiment</Tag>}
        <Tag>{s.language === 'mixed' ? 'Hindi + English' : s.language === 'hi' ? 'Hindi' : 'English'}</Tag>
      </div>
    </div>
  )
}

export function FeedView({ mon, agentName = 'Agent', pendingSummary, empty, waiting }: { mon: MonState; agentName?: string; pendingSummary?: boolean; empty?: ReactNode; waiting?: ReactNode }) {
  const sim = mon.feed.some((f) => f.sim)
  const blank = !mon.feed.length && !mon.summary
  return (
    <>
      {mon.feed.map((f) => {
        if (f.kind === 'interrupted') return <div className="sys" key={f.key}>Customer interrupted — agent stopped speaking</div>
        if (f.kind === 'tool') return <ToolCard key={'t' + f.id} t={f} />
        if (f.kind === 'knowledge') return (
          <div className="ev ev-kb" key={f.key} role="group" aria-label="Knowledge base">
            <Head icon={<BookOutlined />} label="Knowledge base" at={f.at} sim={f.sim} />
            {f.answer ? <><div className="ev-q muted">Matched: “{f.question}”</div><div className="ev-body">{f.answer}</div></> : <div className="ev-body">No matching entry — the agent will not guess.</div>}
          </div>
        )
        const user = f.role === 'user'
        return (
          <div className={`ev ev-turn ${f.role}`} key={f.turnId} role="group" aria-label={user ? 'Customer' : agentName}>
            <Head icon={user ? <UserOutlined /> : <CustomerServiceOutlined />} label={user ? 'Customer' : `${agentName} · AI agent`} at={f.at} sim={f.sim}
              extra={f.intent ? <Tag color="purple" variant="outlined" style={{ marginInlineEnd: 0 }}>{humanize(f.intent)}{f.confidence != null ? ` · ${Math.round(f.confidence * 100)}%` : ''}</Tag> : null} />
            <div className={`ev-body${f.final ? '' : ' caret'}`}>{f.text || '…'}</div>
          </div>
        )
      })}
      {blank && waiting}
      {pendingSummary && !mon.summary && <div className="sys"><Spin size="small" /> Writing the call summary…</div>}
      {mon.summary && <SummaryCard s={mon.summary} sim={sim} />}
      {blank && !waiting && empty}
    </>
  )
}

/** Scrolling timeline that follows new events unless the reader scrolled up; then offers "Jump to latest". */
export function Monitor({ mon, title, extra, banner, agentName, pendingSummary, empty, waiting }: { mon: MonState; title: string; extra?: ReactNode; banner?: ReactNode; agentName?: string; pendingSummary?: boolean; empty: ReactNode; waiting?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [behind, setBehind] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (stick.current) el.scrollTop = el.scrollHeight
    else setBehind(true)
  }, [mon, pendingSummary])
  const jump = () => { const el = box.current; if (el) { stick.current = true; el.scrollTop = el.scrollHeight; setBehind(false) } }
  return (
    <section className="card monitor" aria-label={title}>
      <div className="mon-head"><h2>{title}</h2><span style={{ flex: 1 }} />{extra}</div>
      {banner}
      <div className="feed" ref={box} tabIndex={0} aria-label="Call timeline" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (stick.current) setBehind(false) }}>
        <FeedView mon={mon} agentName={agentName} pendingSummary={pendingSummary} waiting={waiting} empty={<div className="empty">{empty}</div>} />
      </div>
      {behind && <Button className="jump" size="small" shape="round" icon={<ArrowDownOutlined />} onClick={jump}>Jump to latest</Button>}
    </section>
  )
}
