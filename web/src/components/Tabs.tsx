import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Alert, Button, Descriptions, Drawer, Empty, Form, Input, Modal, Popconfirm, Progress, Select, Skeleton, Table, Tag, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { CheckCircleFilled, CustomerServiceOutlined, DeleteOutlined, EditOutlined, ImportOutlined, PlusOutlined, ReloadOutlined, SoundOutlined, StopOutlined, UndoOutlined } from '@ant-design/icons'
import { api, friendly } from '../lib/api'
import { useApp } from '../ctx'
import type { Agent, CallDetail, CallRow, Faq, Order, Ticket } from '../lib/types'
import { OUTCOME_META, formatDuration, humanize, niceDate, outcomeMeta } from '../lib/summary'
import { monFromDetail } from '../lib/transcript'
import { ANSWER_MAX, FAQ_CAP, QUESTION_MAX, agentDirty, parseImport, validateAgent } from '../lib/forms'
import type { ImportResult } from '../lib/forms'
import { FeedView } from './Monitor'

function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T>()
  const [err, setErr] = useState<string>()
  const [loading, setLoading] = useState(true)
  const load = useCallback(() => {
    setLoading(true)
    api.get<T>(path).then((d) => { setData(d); setErr(undefined) }).catch((e) => setErr(friendly(e))).finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps])
  useEffect(load, [load])
  return { data, err, loading, load, setData }
}

function useNarrow() {
  const q = '(max-width: 640px)'
  const [n, setN] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q); const f = () => setN(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return n
}

const ErrBar = ({ err, retry }: { err?: string; retry: () => void }) => err ? <Alert type="error" showIcon title={err} style={{ marginBottom: 12 }} action={<Button size="small" onClick={retry}>Retry</Button>} /> : null
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const has = (q: string, ...v: (string | null | undefined)[]) => !q || v.some((x) => x?.toLowerCase().includes(q.toLowerCase()))

/** Table on wide screens, a list of tappable cards below 640px (no sideways scrolling on phones). */
function DataView<T extends object>({ rows, rowKey, columns, card, onOpen, empty, rowClassName, pageSize = 10 }: { rows: T[]; rowKey: (r: T) => string; columns: TableColumnsType<T>; card: (r: T) => ReactNode; onOpen: (r: T) => void; empty: ReactNode; rowClassName?: (r: T) => string; pageSize?: number }) {
  const narrow = useNarrow()
  if (narrow) return rows.length
    ? <ul className="cards">{rows.map((r) => <li key={rowKey(r)} className={rowClassName?.(r)}><button className="rowcard" onClick={() => onOpen(r)}>{card(r)}</button></li>)}</ul>
    : <div className="empty-block">{empty}</div>
  return <Table rowKey={rowKey} size="middle" columns={columns} dataSource={rows} rowClassName={rowClassName}
    pagination={rows.length > pageSize ? { pageSize, hideOnSinglePage: true } : false}
    onRow={(r) => ({ onClick: () => onOpen(r), onKeyDown: (e) => { if (e.key === 'Enter') onOpen(r) }, tabIndex: 0, style: { cursor: 'pointer' } })}
    locale={{ emptyText: <div className="empty-block">{empty}</div> }} />
}

/* ---------------- Agent ---------------- */
function pickVoice(lang: string) {
  const vs = speechSynthesis.getVoices()
  return vs.find((v) => v.lang === lang) ?? vs.find((v) => v.lang.startsWith(lang.slice(0, 2)))
}

export function AgentTab() {
  const { config, reloadConfig } = useApp()
  const [form] = Form.useForm<Agent>()
  const [modal, modalCtx] = Modal.useModal()
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState(false)
  const [preview, setPreview] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window
  const greeting = Form.useWatch('greeting', form)
  const langs = Form.useWatch('languages', form)

  useEffect(() => { if (config) { form.setFieldsValue(config.agent); setDirty(false) } }, [config, form])
  useEffect(() => {
    if (!dirty) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f)
  }, [dirty])
  useEffect(() => () => { if (canSpeak) speechSynthesis.cancel() }, [canSpeak])
  if (!config) return <Skeleton active paragraph={{ rows: 10 }} />

  const rule = (k: keyof Agent) => ({ validator: (_: unknown, v: unknown) => { const e = validateAgent({ ...form.getFieldsValue(), [k]: v })[k]; return e ? Promise.reject(new Error(e)) : Promise.resolve() } })
  const save = async (v: Agent) => {
    setSaving(true)
    try { await api.put('/api/agent', v); setSaved(true); message.success('Agent saved — your next call uses it'); reloadConfig() }
    catch (e) { message.error(friendly(e)) } finally { setSaving(false) }
  }
  const speak = () => {
    if (!canSpeak) return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(greeting ?? '')
    const lang = langs?.[0] === 'en' ? 'en-IN' : 'hi-IN'
    u.lang = lang; const v = pickVoice(lang); if (v) u.voice = v
    u.onend = u.onerror = () => setSpeaking(false)
    setSpeaking(true); speechSynthesis.speak(u)
  }
  const stop = () => { speechSynthesis.cancel(); setSpeaking(false) }
  const confirmReset = () => modal.confirm({
    title: 'Reset this demo workspace?',
    okText: 'Reset demo data', okButtonProps: { danger: true },
    content: (
      <div>
        <p style={{ marginTop: 0 }}>This overwrites:</p>
        <ul style={{ paddingLeft: 18 }}>
          <li>the agent persona (back to the default)</li>
          <li>the knowledge base (your entries are replaced by the sample FAQs)</li>
          <li>the demo orders</li>
          <li>all support tickets (deleted)</li>
        </ul>
        <p>Call history is kept.</p>
        {dirty && <Alert type="warning" showIcon title="You have unsaved changes on this page. They will be lost." />}
      </div>
    ),
    onOk: async () => { try { await api.post('/api/reset'); message.success('Demo data reset'); setSaved(false); reloadConfig() } catch (e) { message.error(friendly(e)) } },
  })

  return (
    <div className="card pad" style={{ maxWidth: 820 }}>
      {modalCtx}
      <div className="section-h"><div><h2>Agent persona</h2><div className="muted sub">What the AI agent is called, how it speaks and what it may do. Saved changes apply to the next call.</div></div></div>
      {saved && !dirty && <Alert type="success" showIcon closable onClose={() => setSaved(false)} style={{ marginBottom: 14 }} title="Saved. Your next call uses this persona." />}
      <Form form={form} layout="vertical" onFinish={save} requiredMark="optional"
        onValuesChange={(_, all) => { setDirty(agentDirty(config.agent, all)); setSaved(false) }}>
        <div className="form-grid">
          <Form.Item name="name" label="Agent name" required rules={[rule('name')]}><Input maxLength={40} /></Form.Item>
          <Form.Item name="business" label="Business" required rules={[rule('business')]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="languages" label="Languages" required rules={[rule('languages')]}><Select mode="multiple" options={[{ value: 'hi', label: 'Hindi' }, { value: 'en', label: 'English' }]} /></Form.Item>
          <Form.Item name="voice" label="Gemini voice"><Select showSearch options={config.voices.map((v) => ({ value: v, label: v }))} /></Form.Item>
        </div>
        <Form.Item name="personality" label="Personality"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        <Form.Item name="greeting" label="Greeting" required rules={[rule('greeting')]} extra="The first thing the agent says when a call connects.">
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} />
        </Form.Item>
        <div className="preview-row">
          <Button size="small" icon={<CustomerServiceOutlined />} onClick={() => setPreview((p) => !p)} aria-expanded={preview}>{preview ? 'Hide greeting preview' : 'Preview greeting'}</Button>
          {preview && canSpeak && (speaking
            ? <Button size="small" icon={<StopOutlined />} onClick={stop}>Stop</Button>
            : <Button size="small" icon={<SoundOutlined />} onClick={speak} disabled={!greeting?.trim()}>Speak it (browser voice)</Button>)}
        </div>
        {preview && (
          <div className="ev ev-turn agent preview" aria-live="polite">
            <div className="ev-h"><span className="ev-ic" aria-hidden><CustomerServiceOutlined /></span><span className="ev-label">{form.getFieldValue('name') || 'Agent'} · AI agent</span></div>
            <div className="ev-body">{greeting?.trim() || 'No greeting yet.'}</div>
            {canSpeak && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Spoken by your browser's voice, not Gemini — on a call the agent uses the voice selected above.</div>}
          </div>
        )}
        <Form.Item name="guidelines" label="Guidelines" extra="What the agent should and should not do."><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1500} /></Form.Item>
        <Form.Item name="escalation" label="Escalation" extra="When to hand off to a human."><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        <div className="actions">
          <Button type="primary" htmlType="submit" loading={saving} disabled={!dirty}>Save agent</Button>
          <Button icon={<UndoOutlined />} disabled={!dirty} onClick={() => { form.resetFields(); form.setFieldsValue(config.agent); setDirty(false) }}>Discard changes</Button>
          {dirty && <span className="muted" role="status">Unsaved changes</span>}
          <span style={{ flex: 1 }} />
          <Button danger icon={<ReloadOutlined />} onClick={confirmReset}>Reset demo data…</Button>
        </div>
      </Form>
    </div>
  )
}

/* ---------------- Knowledge ---------------- */
export function KnowledgeTab() {
  const { data, err, loading, load } = useLoad<Faq[]>('/api/knowledge')
  const [editing, setEditing] = useState<Partial<Faq> | null>(null)
  const [viewing, setViewing] = useState<Faq | null>(null)
  const [form] = Form.useForm<Faq>()
  const [saving, setSaving] = useState(false)
  const [q, setQ] = useState('')
  const [importing, setImporting] = useState(false)
  const open = (f: Partial<Faq>) => { setViewing(null); setEditing(f); form.setFieldsValue({ question: '', answer: '', ...f }) }
  const save = async (v: Faq) => {
    setSaving(true)
    try {
      if (editing?.id) await api.put(`/api/knowledge/${editing.id}`, v); else await api.post('/api/knowledge', v)
      setEditing(null); load(); message.success('Saved')
    } catch (e) { message.error(friendly(e)) } finally { setSaving(false) }
  }
  const del = async (f: Faq) => { try { await api.del(`/api/knowledge/${f.id}`); setViewing(null); load(); message.success('Entry deleted') } catch (e) { message.error(friendly(e)) } }
  const n = data?.length ?? 0
  const rows = (data ?? []).filter((f) => has(q, f.question, f.answer))
  const actions = (r: Faq) => (
    <span style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
      <Button type="text" aria-label={`Edit: ${r.question}`} icon={<EditOutlined />} onClick={() => open(r)} />
      <Popconfirm title="Delete this entry?" description="The agent will no longer know this answer." okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => del(r)}>
        <Button type="text" danger aria-label={`Delete: ${r.question}`} icon={<DeleteOutlined />} />
      </Popconfirm>
    </span>)
  const cols: TableColumnsType<Faq> = [
    { title: 'Question', dataIndex: 'question', width: '34%', sorter: (a, b) => a.question.localeCompare(b.question) },
    { title: 'Answer', dataIndex: 'answer', render: (v: string) => <span className="clamp">{v}</span> },
    { title: <span className="sr">Actions</span>, width: 96, render: (_, r) => actions(r) },
  ]
  const near = n >= FAQ_CAP * 0.8
  return (
    <div className="card pad">
      <div className="section-h">
        <div><h2>Knowledge base</h2>
          <div className="muted sub">The agent answers store questions only from these entries. Anything not covered gets a safe fallback and an offer to raise a ticket — it never invents policy.</div></div>
        <div className="actions">
          <Button icon={<ImportOutlined />} disabled={n >= FAQ_CAP} onClick={() => setImporting(true)}>Import</Button>
          <Button type="primary" icon={<PlusOutlined />} disabled={n >= FAQ_CAP} onClick={() => open({})}>Add entry</Button>
        </div>
      </div>
      <div className="toolbar">
        <Input.Search allowClear placeholder="Search questions and answers" aria-label="Search knowledge" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 340 }} />
        <span className="muted cap">{n} of {FAQ_CAP} entries used{n >= FAQ_CAP ? ' — the workspace is full; delete one to add more.' : ` · room for ${FAQ_CAP - n} more`}</span>
      </div>
      {near && n < FAQ_CAP && <Alert type="warning" showIcon style={{ marginBottom: 12 }} title={`Almost full: ${FAQ_CAP - n} entries left in this demo workspace.`} />}
      <ErrBar err={err} retry={load} />
      {loading && !data ? <Skeleton active /> : (
        <DataView rows={rows} rowKey={(r) => r.id} columns={cols} onOpen={setViewing}
          card={(r) => <><strong>{r.question}</strong><span className="muted clamp">{r.answer}</span></>}
          empty={q ? <Empty description={`No entries match “${q}”.`} /> : <Empty description="No entries yet."><Button type="primary" onClick={() => open({})}>Add the first entry</Button></Empty>} />
      )}
      <Drawer title="Knowledge entry" size={520} open={!!viewing} onClose={() => setViewing(null)}
        extra={viewing && <span className="actions"><Button icon={<EditOutlined />} onClick={() => open(viewing)}>Edit</Button>
          <Popconfirm title="Delete this entry?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => del(viewing)}><Button danger icon={<DeleteOutlined />}>Delete</Button></Popconfirm></span>}>
        {viewing && <><div className="muted ev-sub">Question</div><p className="big">{viewing.question}</p><div className="muted ev-sub">Answer</div><p style={{ whiteSpace: 'pre-wrap' }}>{viewing.answer}</p></>}
      </Drawer>
      <Modal title={editing?.id ? 'Edit entry' : 'Add entry'} open={!!editing} onCancel={() => setEditing(null)} onOk={() => form.submit()} confirmLoading={saving} okText="Save" destroyOnHidden forceRender>
        <Form form={form} layout="vertical" onFinish={save} requiredMark={false}>
          <Form.Item name="question" label="Question" rules={[{ required: true, whitespace: true, message: 'Enter a question' }]}><Input maxLength={QUESTION_MAX} /></Form.Item>
          <Form.Item name="answer" label="Answer" extra={`Up to ${ANSWER_MAX} characters (about 2 KB).`} rules={[{ required: true, whitespace: true, message: 'Enter the answer' }, { max: ANSWER_MAX, message: `Keep it under ${ANSWER_MAX} characters` }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>
        </Form>
      </Modal>
      <ImportModal open={importing} existing={n} onClose={() => setImporting(false)} onDone={load} />
    </div>
  )
}

function ImportModal({ open, existing, onClose, onDone }: { open: boolean; existing: number; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('')
  const [run, setRun] = useState<{ done: number; total: number; failed: string[] } | null>(null)
  const parsed: ImportResult = useMemo(() => parseImport(text, existing), [text, existing])
  const busy = !!run && run.done < run.total
  const go = async () => {
    const items = parsed.items, failed: string[] = []
    setRun({ done: 0, total: items.length, failed })
    for (let i = 0; i < items.length; i++) { // sequential: the server caps entries, so order decides what fits
      try { await api.post('/api/knowledge', items[i]) } catch (e) { failed.push(`“${items[i].question.slice(0, 60)}”: ${friendly(e)}`) }
      setRun({ done: i + 1, total: items.length, failed: [...failed] })
    }
    onDone()
  }
  const close = () => { if (busy) return; setText(''); setRun(null); onClose() }
  const finished = run && run.done === run.total
  return (
    <Modal title="Import knowledge entries" open={open} onCancel={close} mask={{ closable: !busy }} closable={!busy}
      footer={finished ? <Button type="primary" onClick={close}>Done</Button> : <><Button onClick={close} disabled={busy}>Cancel</Button><Button type="primary" onClick={go} loading={busy} disabled={!parsed.items.length}>Import {parsed.items.length || ''} {parsed.items.length === 1 ? 'entry' : 'entries'}</Button></>}>
      {!run ? <>
        <p className="muted" style={{ marginTop: 0 }}>Paste one entry per line as <code>Question | Answer</code>, or CSV <code>question,answer</code> (quote answers that contain commas).</p>
        <label className="sr" htmlFor="kb-import">Entries to import</label>
        <Input.TextArea id="kb-import" value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 6, maxRows: 14 }} placeholder={'Do you ship abroad? | Not yet — India only.\n"Can I change my address?","Yes, before the order ships."'} />
        <div className="import-sum" role="status">
          {text.trim() ? <>
            <div><CheckCircleFilled style={{ color: 'var(--ok)' }} /> {parsed.items.length} ready to import · {FAQ_CAP - existing} slots free</div>
            {parsed.overCap > 0 && <div className="warn-t">{parsed.overCap} more would exceed the {FAQ_CAP}-entry limit and will be skipped.</div>}
            {parsed.errors.length > 0 && <ul className="err-list">{parsed.errors.slice(0, 6).map((e) => <li key={e}>{e}</li>)}{parsed.errors.length > 6 && <li>…and {parsed.errors.length - 6} more</li>}</ul>}
          </> : <span className="muted">Nothing pasted yet.</span>}
        </div>
      </> : <>
        <Progress percent={Math.round((run.done / Math.max(1, run.total)) * 100)} status={finished ? (run.failed.length ? 'exception' : 'success') : 'active'} />
        <p role="status">{finished ? `Imported ${run.total - run.failed.length} of ${run.total}.` : `Importing ${run.done + 1} of ${run.total}…`}</p>
        {run.failed.length > 0 && <ul className="err-list">{run.failed.map((f) => <li key={f}>{f}</li>)}</ul>}
      </>}
    </Modal>
  )
}

/* ---------------- Tickets & orders ---------------- */
const ORDER_COLOR: Record<string, string> = { delayed: 'error', delivered: 'success', shipped: 'processing', out_for_delivery: 'cyan', processing: 'default', cancelled: 'default' }
const PRIORITY_COLOR = (v: string) => (v === 'high' ? 'error' : v === 'low' ? 'default' : 'warning')
export function TicketsTab() {
  const { config, refreshKey } = useApp()
  const { data, err, loading, load } = useLoad<Ticket[]>('/api/tickets', [refreshKey])
  useEffect(() => { const f = () => document.visibilityState === 'visible' && load(); window.addEventListener('focus', f); document.addEventListener('visibilitychange', f); return () => { window.removeEventListener('focus', f); document.removeEventListener('visibilitychange', f) } }, [load])
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<string>()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const orders = config?.demo.orders ?? []
  const sayLine = config?.demo.sampleLines.find((l) => l.includes('12345'))
  const tickets = (data ?? []).filter((t) => has(q, t.ref, t.orderId, t.summary, t.issueType))
  const shownOrders = orders.filter((o) => (!status || o.status === status) && has(q, o.orderId, o.customer, o.carrier, ...o.items))
  const oc: TableColumnsType<Order> = [
    { title: 'Order', dataIndex: 'orderId', render: (v) => <strong>{v}</strong>, width: 90, sorter: (a, b) => a.orderId.localeCompare(b.orderId) },
    { title: 'Customer', dataIndex: 'customer', sorter: (a, b) => a.customer.localeCompare(b.customer) },
    { title: 'Status', dataIndex: 'status', render: (v) => <Tag color={ORDER_COLOR[v]}>{humanize(v)}</Tag>, sorter: (a, b) => a.status.localeCompare(b.status) },
    { title: 'ETA', dataIndex: 'eta', render: (v) => niceDate(v) || '—' },
    { title: 'Carrier', dataIndex: 'carrier' },
    { title: 'Items', dataIndex: 'items', render: (v: string[]) => v.join(', ') },
  ]
  const tc: TableColumnsType<Ticket> = [
    { title: 'Ref', dataIndex: 'ref', render: (v) => <strong>{v}</strong> },
    { title: 'Order', dataIndex: 'orderId', render: (v) => v ?? '—' },
    { title: 'Type', dataIndex: 'issueType', render: humanize },
    { title: 'Summary', dataIndex: 'summary', width: '34%', render: (v: string) => <span className="clamp">{v}</span> },
    { title: 'Priority', dataIndex: 'priority', render: (v) => <Tag color={PRIORITY_COLOR(v)}>{humanize(v)}</Tag>, sorter: (a, b) => ['low', 'normal', 'high'].indexOf(a.priority) - ['low', 'normal', 'high'].indexOf(b.priority) },
    { title: 'Created', dataIndex: 'createdAt', render: when, sorter: (a, b) => a.createdAt.localeCompare(b.createdAt), defaultSortOrder: 'descend' },
  ]
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div className="toolbar">
        <Input.Search allowClear placeholder="Search tickets and orders" aria-label="Search tickets and orders" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 340 }} />
      </div>
      <div className="card pad">
        <div className="section-h"><div><h2>Support tickets</h2><div className="muted sub">Created by the agent during real calls (simulated demos never create one). Refreshes when a call ends and when you return to this tab.</div></div><Button icon={<ReloadOutlined />} onClick={load} loading={loading}>Refresh</Button></div>
        <ErrBar err={err} retry={load} />
        {loading && !data ? <Skeleton active /> : (
          <DataView rows={tickets} rowKey={(r) => r.ref} columns={tc} onOpen={setTicket}
            card={(t) => <><span className="card-top"><strong>{t.ref}</strong><Tag color={PRIORITY_COLOR(t.priority)}>{humanize(t.priority)}</Tag></span><span className="clamp">{t.summary}</span><span className="muted">{humanize(t.issueType)} · {t.orderId ?? 'no order'} · {when(t.createdAt)}</span></>}
            empty={q ? <Empty description={`No tickets match “${q}”.`} /> : <Empty description={<>No tickets yet. Start a call, report order 12345 as late, and say yes to a ticket.</>} />} />
        )}
      </div>
      <div className="card pad">
        <div className="section-h"><div><h2>Demo orders</h2><div className="muted sub">Fictional sample orders the agent can look up — read-only. 12345 is the delayed one.</div></div>
          <Select allowClear placeholder="All statuses" aria-label="Filter orders by status" value={status} onChange={setStatus} style={{ width: 180 }} options={[...new Set(orders.map((o) => o.status))].map((s) => ({ value: s, label: humanize(s) }))} />
        </div>
        {sayLine && <div className="say-hint"><b>Say this on a call:</b> “{sayLine}”</div>}
        <DataView rows={shownOrders} rowKey={(r) => r.orderId} columns={oc} onOpen={setOrder} rowClassName={(r) => (r.orderId === '12345' ? 'row-hl' : '')}
          card={(o) => <><span className="card-top"><strong>{o.orderId}</strong><Tag color={ORDER_COLOR[o.status]}>{humanize(o.status)}</Tag></span><span>{o.customer} · {o.items.join(', ')}</span><span className="muted">{o.carrier} · ETA {niceDate(o.eta) || '—'}</span></>}
          empty={<Empty description="No orders match this filter." />} />
      </div>
      <Drawer title={ticket ? `Ticket ${ticket.ref}` : ''} size={480} open={!!ticket} onClose={() => setTicket(null)}>
        {ticket && <Descriptions column={1} size="small" items={[
          { label: 'Summary', children: ticket.summary }, { label: 'Type', children: humanize(ticket.issueType) },
          { label: 'Priority', children: <Tag color={PRIORITY_COLOR(ticket.priority)}>{humanize(ticket.priority)}</Tag> },
          { label: 'Order', children: ticket.orderId ?? '—' }, { label: 'Created', children: when(ticket.createdAt) }, { label: 'From call', children: <code>{ticket.callId}</code> },
        ]} />}
      </Drawer>
      <Drawer title={order ? `Order ${order.orderId}` : ''} size={480} open={!!order} onClose={() => setOrder(null)}>
        {order && <>
          {order.orderId === '12345' && sayLine && <div className="say-hint">This is the delayed demo order. On a call, say: “{sayLine}”</div>}
          <Descriptions column={1} size="small" items={[
            { label: 'Status', children: <Tag color={ORDER_COLOR[order.status]}>{humanize(order.status)}</Tag> }, { label: 'Customer', children: order.customer },
            { label: 'ETA', children: niceDate(order.eta) || '—' }, { label: 'Carrier', children: order.carrier }, { label: 'Last update', children: /^\d{4}-/.test(order.lastUpdate) ? when(order.lastUpdate) : order.lastUpdate },
            { label: 'Items', children: order.items.join(', ') }, ...(order.note ? [{ label: 'Note', children: order.note }] : []),
          ]} />
          <p className="muted" style={{ fontSize: 12.5 }}>Fictional demo data, read-only.</p>
        </>}
      </Drawer>
    </div>
  )
}

/* ---------------- Call history ---------------- */
export function HistoryTab() {
  const { refreshKey } = useApp()
  const { data, err, loading, load } = useLoad<CallRow[]>('/api/calls', [refreshKey])
  const [open, setOpen] = useState<string | null>(null)
  const [detail, setDetail] = useState<CallDetail>()
  const [dErr, setDErr] = useState<string>()
  const [q, setQ] = useState('')
  const [channel, setChannel] = useState<string>()
  const [outcome, setOutcome] = useState<string>()
  useEffect(() => {
    setDetail(undefined); setDErr(undefined)
    if (open) api.get<CallDetail>(`/api/calls/${open}`).then(setDetail).catch((e) => setDErr(friendly(e)))
  }, [open])
  const rows = (data ?? []).filter((r) => (!channel || r.channel === channel) && (!outcome || (r.outcome ?? 'none') === outcome) && has(q, r.id, r.intent, r.outcome))
  const cols: TableColumnsType<CallRow> = [
    { title: 'Channel', dataIndex: 'channel', render: (v) => <Tag color={v === 'carrier' ? 'purple' : 'blue'}>{v === 'carrier' ? 'Phone' : 'Web'}</Tag>, width: 90 },
    { title: 'Started', dataIndex: 'startedAt', render: when, sorter: (a, b) => a.startedAt.localeCompare(b.startedAt), defaultSortOrder: 'descend' },
    { title: 'Duration', dataIndex: 'durationSec', render: formatDuration, width: 100, sorter: (a, b) => (a.durationSec ?? 0) - (b.durationSec ?? 0) },
    { title: 'Outcome', dataIndex: 'outcome', render: (v) => { const m = outcomeMeta(v); return <Tag color={m.color}>{m.label}</Tag> } },
    { title: 'Intent', dataIndex: 'intent', render: (v) => (v ? humanize(v) : '—') },
  ]
  const filtered = !!(q || channel || outcome)
  return (
    <div className="card pad">
      <div className="section-h"><div><h2>Call history</h2><div className="muted sub">Real calls in this workspace, newest first. Open one to replay its timeline.</div></div><Button icon={<ReloadOutlined />} onClick={load} loading={loading}>Refresh</Button></div>
      <div className="toolbar">
        <Input.Search allowClear placeholder="Search intent or outcome" aria-label="Search calls" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <Select allowClear placeholder="All channels" aria-label="Filter by channel" value={channel} onChange={setChannel} style={{ width: 150 }} options={[{ value: 'web', label: 'Web' }, { value: 'carrier', label: 'Phone' }]} />
        <Select allowClear placeholder="All outcomes" aria-label="Filter by outcome" value={outcome} onChange={setOutcome} style={{ width: 170 }} options={[...Object.entries(OUTCOME_META).map(([k, m]) => ({ value: k, label: m.label })), { value: 'none', label: 'No outcome' }]} />
      </div>
      <ErrBar err={err} retry={load} />
      {loading && !data ? <Skeleton active /> : (
        <DataView rows={rows} rowKey={(r) => r.id} columns={cols} onOpen={(r) => setOpen(r.id)}
          card={(r) => { const m = outcomeMeta(r.outcome); return <><span className="card-top"><strong>{when(r.startedAt)}</strong><Tag color={m.color}>{m.label}</Tag></span><span className="muted">{r.channel === 'carrier' ? 'Phone' : 'Web'} · {formatDuration(r.durationSec)} · {r.intent ? humanize(r.intent) : 'no intent'}</span></> }}
          empty={filtered ? <Empty description="No calls match these filters." /> : <Empty description="No calls yet. Start one from the Live call tab — demo scenarios are not saved here." />} />
      )}
      <Drawer title="Call detail" size={560} open={!!open} onClose={() => setOpen(null)} destroyOnHidden>
        {dErr ? <Alert type="error" showIcon title={dErr} /> : !detail ? <Skeleton active /> : (
          <div className="feed static">
            <div className="muted" style={{ fontSize: 12.5 }}>{detail.agentName} · {detail.model} · {when(detail.startedAt)} · {formatDuration(detail.durationSec)}</div>
            <FeedView mon={monFromDetail(detail)} agentName={detail.agentName} empty={<Empty description="No transcript recorded" />} />
          </div>
        )}
      </Drawer>
    </div>
  )
}
