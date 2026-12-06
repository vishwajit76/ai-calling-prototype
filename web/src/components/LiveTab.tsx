import { useState } from 'react'
import { Alert, Button, Collapse, Tag, Tooltip, message } from 'antd'
import { AudioOutlined, CopyOutlined, PhoneOutlined, StopOutlined } from '@ant-design/icons'
import { useApp } from '../ctx'
import { useCall } from '../audio/useCall'
import { useMonitor } from '../audio/useMonitor'
import { formatDuration } from '../lib/summary'
import { workspaceId } from '../lib/api'
import Orb from './Orb'
import { Monitor } from './Monitor'

const STATUS: Record<string, { label: string; color: string }> = {
  idle: { label: 'Ready', color: 'default' }, connecting: { label: 'Connecting', color: 'processing' },
  live: { label: 'Live', color: 'success' }, ending: { label: 'Wrapping up', color: 'warning' },
  ended: { label: 'Ended', color: 'default' }, error: { label: 'Error', color: 'error' },
}

export default function LiveTab({ onFinished }: { onFinished: () => void }) {
  const { config, dark } = useApp()
  const call = useCall(onFinished)
  const phone = useMonitor()
  const [line, setLine] = useState<string>()
  const busy = call.phase === 'connecting' || call.phase === 'live' || call.phase === 'ending'
  const max = call.mon.session?.maxSeconds || config?.limits.maxCallSeconds || 180
  const left = Math.max(0, max - call.elapsed)
  const showPhone = !busy && !call.mon.feed.length && phone.mon.feed.length > 0
  const mon = showPhone ? phone.mon : call.mon
  const phoneLive = showPhone && !phone.mon.ended
  const st = STATUS[call.phase]
  const agent = config?.agent
  const twiml = `${location.origin}/api/carrier/twiml?workspace=${workspaceId()}`

  return (
    <div className="live-grid">
      <section className="card pad call-card" aria-label="Call controls">
        <div className="call-top">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', textAlign: 'left' }}>
            <div className="avatar" aria-hidden>{(agent?.name ?? 'A')[0]}</div>
            <div><div style={{ fontWeight: 600 }}>{agent?.name ?? 'Agent'}</div><div className="muted" style={{ fontSize: 12.5 }}>{agent?.business ?? 'Loading…'}</div></div>
          </div>
          <Tag color={st.color} variant="filled" style={{ marginInlineEnd: 0 }} role="status">{st.label}</Tag>
        </div>
        <div className="orb-wrap"><Orb levels={call.levels} phase={call.phase} dark={dark} /></div>
        <div className="timer" aria-label="Call time">
          {formatDuration(call.elapsed)} <small>/ {formatDuration(max)}{busy && call.elapsed > 0 ? ` · ${formatDuration(left)} left` : ''}</small>
        </div>
        <div style={{ margin: '16px 0 14px' }}>
          {busy
            ? <Button className="call-btn" danger type="primary" icon={<StopOutlined />} onClick={call.end} disabled={call.phase === 'ending'} loading={call.phase === 'ending'}>{call.phase === 'ending' ? 'Wrapping up…' : 'End call'}</Button>
            : <Button className="call-btn" type="primary" icon={call.phase === 'ended' || call.phase === 'error' ? <AudioOutlined /> : <PhoneOutlined />} onClick={call.start} disabled={!config}>{call.phase === 'ended' || call.phase === 'error' ? 'Start new call' : 'Start call'}</Button>}
        </div>
        {call.phase === 'error' && <Alert type="error" showIcon style={{ textAlign: 'left', marginBottom: 12 }} title="Call could not start" description={call.message} />}
        {call.phase === 'idle' && <div className="muted" style={{ fontSize: 13, marginBottom: 12 }}>You'll be asked for microphone access. Use headphones to avoid echo.</div>}
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Try saying</div>
        <div className="chips">
          {(config?.demo.sampleLines ?? []).map((l) => (
            <button key={l} className="chip" onClick={() => { setLine(l); void navigator.clipboard?.writeText(l).catch(() => {}) }} title="Click to copy, then say it out loud">“{l}”</button>
          ))}
        </div>
        {line && <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }} role="status">Copied. Now say it out loud into the mic.</div>}
        <Collapse ghost style={{ marginTop: 14, textAlign: 'left' }} items={[{
          key: 'phone', label: <span><PhoneOutlined /> Phone / SIP bridge {phone.connected && <Tag color="success" style={{ marginLeft: 6 }}>monitor on</Tag>}</span>,
          children: (
            <div className="phone">
              <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Point a Twilio number (or any carrier that speaks Media Streams) at this TwiML URL. Calls arrive in the same pipeline and show up live in the monitor. Not tested against a real carrier.</p>
              <code>{twiml}</code>
              <div style={{ marginTop: 8 }}><Button size="small" icon={<CopyOutlined />} onClick={() => { void navigator.clipboard?.writeText(twiml); message.success('TwiML URL copied') }}>Copy URL</Button></div>
            </div>
          ),
        }]} />
      </section>
      <Monitor
        mon={mon}
        title="Live monitor"
        pendingSummary={call.phase === 'ending'}
        extra={phoneLive ? <Tag color="processing">Phone call live</Tag> : showPhone ? <Tag>Phone call</Tag> : mon.session ? <Tooltip title={mon.session.model}><Tag>{mon.session.model}</Tag></Tooltip> : null}
        empty={<div><div style={{ fontSize: 15, color: 'var(--text)', fontWeight: 600, marginBottom: 4 }}>Nothing yet</div>Start a call and the conversation, tool calls and summary appear here in real time.</div>}
      />
    </div>
  )
}
