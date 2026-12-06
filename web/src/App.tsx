import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, ConfigProvider, Skeleton, Tabs, Tag, Tooltip, theme as antTheme } from 'antd'
import { BulbFilled, BulbOutlined, CloseOutlined, GithubOutlined, PlayCircleOutlined } from '@ant-design/icons'
import { AppCtx } from './ctx'
import { api, friendly } from './lib/api'
import type { Config } from './lib/types'
import LiveTab from './components/LiveTab'
const L = (k: 'AgentTab' | 'KnowledgeTab' | 'TicketsTab' | 'HistoryTab') => lazy(() => import('./components/Tabs').then((m) => ({ default: m[k] })))
const AgentTab = L('AgentTab'), KnowledgeTab = L('KnowledgeTab'), TicketsTab = L('TicketsTab'), HistoryTab = L('HistoryTab')

const REPO = 'https://github.com/vishwajit76/ai-calling-prototype'

function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <path d="M6.5 16h2M11 11v10M15.5 7.5v17M20 11v10M24 14v4M27 16h-.5" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  )
}

function useDark() {
  const [pref, setPref] = useState<string | null>(() => localStorage.getItem('cora_theme'))
  const [sys, setSys] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)'); const f = () => setSys(m.matches)
    m.addEventListener('change', f); return () => m.removeEventListener('change', f)
  }, [])
  const dark = pref ? pref === 'dark' : sys
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  return { dark, toggle: () => { const n = dark ? 'light' : 'dark'; localStorage.setItem('cora_theme', n); setPref(n) } }
}

function Welcome({ onDemo }: { onDemo: () => void }) {
  const [hide, setHide] = useState(() => localStorage.getItem('cora_welcome') === '1')
  if (hide) return null
  return (
    <div className="banner" role="note" aria-label="How this demo works">
      <div className="banner-lead">
        <strong>See it in 25 seconds</strong>
        <span className="muted">A customer calls about a late order. The AI agent looks it up, apologises and raises a ticket — all visible in the monitor.</span>
      </div>
      <Button type="primary" icon={<PlayCircleOutlined />} onClick={onDemo}>Watch the example</Button>
      <ol aria-label="Or try a real call">
        <li><b>1</b>Press Start call and allow the mic</li>
        <li><b>2</b>Ask about order 12345, in Hindi or English</li>
        <li><b>3</b>Say yes when offered a ticket</li>
      </ol>
      <Button type="text" aria-label="Dismiss" icon={<CloseOutlined />} onClick={() => { localStorage.setItem('cora_welcome', '1'); setHide(true) }} />
    </div>
  )
}

export default function App() {
  const { dark, toggle } = useDark()
  const [config, setConfig] = useState<Config | null>(null)
  const [err, setErr] = useState<string>()
  const [refreshKey, setKey] = useState(0)
  const [tab, setTab] = useState('live')
  const reloadConfig = useCallback(() => { api.get<Config>('/api/config').then((c) => { setConfig(c); setErr(undefined) }).catch((e) => setErr(friendly(e))); setKey((k) => k + 1) }, [])
  useEffect(reloadConfig, [reloadConfig])
  const ctx = useMemo(() => ({ config, dark, refreshKey, reloadConfig }), [config, dark, refreshKey, reloadConfig])
  const bump = useCallback(() => setKey((k) => k + 1), [])
  const [demoReq, setDemoReq] = useState(0)
  const runDemo = () => { setTab('live'); setDemoReq((n) => n + 1) }

  const tokens = { colorPrimary: dark ? '#8b8cf8' : '#4f46e5', borderRadius: 10, fontFamily: 'inherit', colorBgBase: dark ? '#151722' : '#ffffff', colorBgLayout: dark ? '#0d0e14' : '#f6f7fb', colorTextLightSolid: dark ? '#0d0e14' : '#ffffff' }
  return (
    <ConfigProvider theme={{ algorithm: dark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm, token: tokens }}>
      <AppCtx.Provider value={ctx}>
        <header className="hdr">
          <div className="hdr-in">
            <div className="brand"><Logo />Cora Call</div>
            <Tag color="geekblue" variant="filled" style={{ marginInlineEnd: 0 }}><span className="hdr-long">Powered by Google </span>Gemini Live</Tag>
            <span className="hdr-sp" />
            <span className="proto-note">Open prototype — demo data only. Don't share personal details.</span>
            <Tooltip title="Source on GitHub"><Button type="text" href={REPO} target="_blank" rel="noreferrer" aria-label="GitHub repository" icon={<GithubOutlined />} /></Tooltip>
            <Tooltip title={dark ? 'Switch to light' : 'Switch to dark'}><Button type="text" aria-label="Toggle theme" onClick={toggle} icon={dark ? <BulbFilled /> : <BulbOutlined />} /></Tooltip>
          </div>
        </header>
        <main className="shell">
          <Welcome onDemo={runDemo} />
          {err && <Alert type="error" showIcon style={{ marginTop: 16 }} title="Cannot load the demo" description={err} action={<Button size="small" onClick={reloadConfig}>Retry</Button>} />}
          <Tabs activeKey={tab} onChange={(k) => { setTab(k); if (k === 'tickets' || k === 'history') bump() }} items={[
            { key: 'live', label: 'Live call', children: <LiveTab onFinished={bump} demoReq={demoReq} /> },
            { key: 'agent', label: 'Agent', children: <Suspense fallback={<Skeleton active />}><AgentTab /></Suspense> },
            { key: 'kb', label: 'Knowledge', children: <Suspense fallback={<Skeleton active />}><KnowledgeTab /></Suspense> },
            { key: 'tickets', label: 'Tickets & orders', children: <Suspense fallback={<Skeleton active />}><TicketsTab /></Suspense> },
            { key: 'history', label: 'Call history', children: <Suspense fallback={<Skeleton active />}><HistoryTab /></Suspense> },
          ]} />
        </main>
      </AppCtx.Provider>
    </ConfigProvider>
  )
}
