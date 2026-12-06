import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Alert, Button, Collapse, Tag, Tooltip, message } from 'antd'
import { AudioOutlined, CaretRightOutlined, CloseOutlined, CopyOutlined, LockOutlined, PauseOutlined, PhoneOutlined, PlayCircleOutlined, ReloadOutlined, StepForwardOutlined, StopOutlined } from '@ant-design/icons'
import { useApp } from '../ctx'
import { useCall } from '../audio/useCall'
import { useMonitor } from '../audio/useMonitor'
import { formatDuration, toolBusyLabel } from '../lib/summary'
import { api, workspaceId } from '../lib/api'
import { callCopy } from '../lib/callState'
import { SIM_BANNER, buildScenarios, idlePlayer, monAt, playerReducer, scenarioIdFor, totalMs } from '../lib/scenarios'
import { emptyMon } from '../lib/transcript'
import type { Faq } from '../lib/types'
import Orb from './Orb'
import { Monitor } from './Monitor'

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const WAITING: Record<string, string> = {
  'requesting-mic': 'Allow the microphone when your browser asks.',
  connecting: 'Connecting to the agent…',
  listening: 'Waiting for the agent to greet you…',
  'agent-speaking': 'Waiting for the agent to greet you…',
  processing: 'Waiting for the agent to greet you…',
}

export default function LiveTab({ onFinished, demoReq }: { onFinished: () => void; demoReq: number }) {
  const { config, dark, refreshKey } = useApp()
  const call = useCall(onFinished)
  const phone = useMonitor()
  const [faqs, setFaqs] = useState<Faq[]>([])
  useEffect(() => { api.get<Faq[]>('/api/knowledge').then(setFaqs).catch(() => setFaqs([])) }, [refreshKey])

  // ---- simulated scenarios (read-only: no mic, no socket, no writes)
  const scenarios = useMemo(() => (config ? buildScenarios({ agent: config.agent, orders: config.demo.orders, sampleLines: config.demo.sampleLines, faqs }) : []), [config, faqs])
  const [player, pd] = useReducer(playerReducer, idlePlayer)
  const sc = scenarios.find((s) => s.id === player.id)
  const len = sc?.steps.length ?? 0
  useEffect(() => {
    if (!player.playing || !sc) return
    const t = window.setTimeout(() => pd({ type: 'tick', len }), sc.steps[player.n - 1]?.delay ?? 0)
    return () => clearTimeout(t)
  }, [player, sc, len])
  const simMon = useMemo(() => (sc ? monAt(sc.steps, player.n) : emptyMon), [sc, player.n])
  const simRunning = player.playing
  const play = (id: string) => { const s = scenarios.find((x) => x.id === id); if (s && !call.active) pd({ type: 'play', id, reduced: reducedMotion(), len: s.steps.length }) }
  // The banner can be clicked before /api/config arrives: hold the request until scenarios exist.
  const handled = useRef(0)
  useEffect(() => { if (demoReq > handled.current && scenarios.length) { handled.current = demoReq; play('delayed') } }, [demoReq, scenarios.length]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what the monitor shows: a real call wins, then the demo, then a phone call
  const realShown = call.active || call.state.phase === 'ended' && call.mon.feed.length > 0 || call.state.phase === 'failed' && call.mon.feed.length > 0
  const simShown = !realShown && !!sc
  const showPhone = !realShown && !simShown && phone.mon.feed.length > 0
  const mon = realShown ? call.mon : simShown ? simMon : showPhone ? phone.mon : call.mon

  const st = call.state
  const copy = callCopy(st, toolBusyLabel)
  const max = st.maxSeconds || config?.limits.maxCallSeconds || 180
  const connected = st.connectedAt != null && call.active
  const agent = config?.agent
  const twiml = `${location.origin}/api/carrier/twiml?workspace=${workspaceId()}`
  const inCall = st.phase === 'listening' || st.phase === 'agent-speaking' || st.phase === 'processing'
  const tone = st.phase === 'failed' ? 'bad' : inCall ? (st.phase === 'processing' ? 'work' : 'live') : st.phase === 'ready' || st.phase === 'ended' ? 'idle' : 'work'

  const button = (() => {
    if (inCall || st.phase === 'connecting') return <Button className="call-btn" danger={inCall} type={inCall ? 'primary' : 'default'} icon={<StopOutlined />} onClick={call.end} loading={st.wrappingUp} disabled={st.wrappingUp}>{copy.button}</Button>
    if (st.phase === 'requesting-mic') return <Button className="call-btn" type="primary" loading disabled>{copy.button}</Button>
    const icon = st.phase === 'failed' ? <ReloadOutlined /> : st.phase === 'ended' ? <AudioOutlined /> : <PhoneOutlined />
    return <Button className="call-btn" type="primary" icon={icon} onClick={() => { pd({ type: 'reset' }); void call.start() }} disabled={!config || simRunning}>{copy.button}</Button>
  })()

  const controls = simShown && sc ? (
    <div className="player" role="group" aria-label="Demo scenario controls">
      {player.playing
        ? <Button size="small" icon={<PauseOutlined />} onClick={() => pd({ type: 'pause' })}>Pause</Button>
        : player.n < len ? <Button size="small" icon={<CaretRightOutlined />} onClick={() => pd({ type: 'resume', len })}>Resume</Button>
          : <Button size="small" icon={<ReloadOutlined />} onClick={() => play(sc.id)}>Replay</Button>}
      {player.n < len && <Button size="small" icon={<StepForwardOutlined />} onClick={() => pd({ type: 'skip', len })}>Skip to end</Button>}
      <Tooltip title="Close demo"><Button size="small" type="text" aria-label="Close demo scenario" icon={<CloseOutlined />} onClick={() => pd({ type: 'reset' })} /></Tooltip>
    </div>
  ) : null

  const chips = (config?.demo.sampleLines ?? []).map((l) => ({ line: l, id: scenarioIdFor(l) })).filter((c): c is { line: string; id: string } => !!c.id && scenarios.some((s) => s.id === c.id))

  return (
    <div className="live-grid">
      <section className="card pad call-card" aria-label="Call controls">
        <div className="call-top">
          <div className="who-row">
            <div className="avatar" aria-hidden>{(agent?.name ?? 'A')[0]}</div>
            <div><div style={{ fontWeight: 600 }}>{agent?.name ?? 'Agent'}</div><div className="muted" style={{ fontSize: 12.5 }}>{agent?.business ?? 'Loading…'}</div></div>
          </div>
          <span className={`pill pill-${tone}`}><span className="dot" aria-hidden />{copy.label}</span>
        </div>
        <div className="sr" aria-live="polite" aria-atomic="true">{`Call status: ${copy.label}`}</div>
        <div className="orb-wrap"><Orb levels={call.levels} live={inCall} dark={dark} /></div>
        {connected
          ? <div className="timer" aria-label="Call time">{formatDuration(call.elapsed)} <small>/ {formatDuration(max)} · {formatDuration(Math.max(0, max - call.elapsed))} left</small></div>
          : <div className="limit-note">Demo calls end automatically after {max % 60 ? formatDuration(max) : `${max / 60} minutes`}.</div>}
        <div style={{ margin: '14px 0 8px' }}>{button}</div>
        {simRunning && !call.active && <div className="muted note">A demo scenario is playing. Pause or close it to start a real call.</div>}
        {st.phase === 'failed' && (
          <Alert type="error" showIcon style={{ textAlign: 'left', marginBottom: 8 }} title={copy.label}
            description={<>{copy.detail}{st.message && st.reason !== 'mic-denied' && <div className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>Server said: {st.message}</div>}{st.reason === 'mic-denied' && st.message && <div className="muted" style={{ marginTop: 4, fontSize: 12.5 }}>{st.message}</div>}</>} />
        )}
        {st.phase === 'ended' && copy.detail && <Alert type="info" showIcon style={{ textAlign: 'left', marginBottom: 8 }} title={copy.detail} />}

        <details className="privacy">
          <summary><LockOutlined /> Mic is used only during the call. <span className="link">Privacy details</span></summary>
          <ul>
            <li>Your voice streams to Google Gemini through this demo's server, only while a call is live. This server does not save audio recordings.</li>
            <li>The call's transcript, tool results and summary are saved in a private demo workspace identified by a random id stored in this browser. Other visitors can't see it.</li>
            <li>Idle workspaces are deleted after 24 hours. "Reset demo data" restores the agent, knowledge and orders and deletes tickets; call history stays until that 24-hour cleanup.</li>
            <li>Everything here is sample data. Please don't share payment or other sensitive personal details.</li>
          </ul>
        </details>

        <div className="demo-box">
          <div className="demo-h"><PlayCircleOutlined /> Run a demo scenario <span className="muted">— no mic needed</span></div>
          <Button block onClick={() => play('delayed')} disabled={call.active || !scenarios.length} icon={<PlayCircleOutlined />}>Watch a {Math.round(totalMs(scenarios.find((s) => s.id === 'delayed')?.steps ?? []) / 1000)}-second example</Button>
          <div className="chips">
            {chips.map((c) => (
              <button key={c.line} className="chip" disabled={call.active} onClick={() => play(c.id)} aria-label={`Run simulated scenario: ${c.line}`}>“{c.line}”</button>
            ))}
          </div>
          <div className="muted note">{call.active ? 'Demo scenarios are paused while a real call is live.' : 'Plays a scripted, simulated call in the monitor. On a real call, say any of these lines yourself.'}</div>
        </div>

        <Collapse ghost style={{ marginTop: 8, textAlign: 'left' }} items={[{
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
        title={simShown ? `Demo: ${sc?.title}` : 'Live monitor'}
        agentName={agent?.name}
        banner={simShown ? <div className="sim-banner" role="note">{SIM_BANNER}</div> : null}
        pendingSummary={realShown && st.wrappingUp}
        extra={controls ?? (showPhone ? <Tag color={phone.mon.ended ? 'default' : 'processing'}>{phone.mon.ended ? 'Phone call' : 'Phone call live'}</Tag> : realShown && call.mon.session ? <Tooltip title="Gemini Live model"><Tag>{call.mon.session.model}</Tag></Tooltip> : null)}
        waiting={realShown && call.active ? <div className="empty"><div className="waiting">{WAITING[st.phase] ?? ''}</div></div> : undefined}
        empty={<div><div className="empty-t">The call timeline appears here</div><p>Customer and agent turns, order lookups, knowledge answers, tickets and the final outcome — live, as they happen.</p><div className="empty-cta"><Button type="primary" icon={<PlayCircleOutlined />} onClick={() => play('delayed')} disabled={!scenarios.length}>Run demo scenario</Button><span className="muted">or press <b>Start call</b> and talk to the agent.</span></div></div>}
      />
    </div>
  )
}
