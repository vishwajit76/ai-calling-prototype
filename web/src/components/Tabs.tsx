import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Popconfirm, Select, Skeleton, Table, Tag, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { api, friendly } from '../lib/api'
import { useApp } from '../ctx'
import type { Agent, CallDetail, CallRow, Faq, Order, Ticket } from '../lib/types'
import { formatDuration, humanize, outcomeMeta } from '../lib/summary'
import { monFromDetail } from '../lib/transcript'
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
const ErrBar = ({ err, retry }: { err?: string; retry: () => void }) => err ? <Alert type="error" showIcon title={err} style={{ marginBottom: 12 }} action={<Button size="small" onClick={retry}>Retry</Button>} /> : null
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/* ---------------- Agent ---------------- */
export function AgentTab() {
  const { config, reloadConfig } = useApp()
  const [form] = Form.useForm<Agent>()
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (config) form.setFieldsValue(config.agent) }, [config, form])
  if (!config) return <Skeleton active paragraph={{ rows: 10 }} />
  const save = async (v: Agent) => {
    setSaving(true)
    try { await api.put('/api/agent', v); message.success('Agent saved — the next call uses it'); reloadConfig() }
    catch (e) { message.error(friendly(e)) } finally { setSaving(false) }
  }
  return (
    <div className="card pad" style={{ maxWidth: 820 }}>
      <div className="section-h"><h3>Agent persona</h3>
        <Popconfirm title="Reset demo data?" description="Agent, knowledge, tickets and call history return to defaults." okText="Reset" okButtonProps={{ danger: true }} onConfirm={async () => { try { await api.post('/api/reset'); message.success('Demo data reset'); reloadConfig() } catch (e) { message.error(friendly(e)) } }}>
          <Button danger icon={<ReloadOutlined />}>Reset demo data</Button>
        </Popconfirm>
      </div>
      <Form form={form} layout="vertical" onFinish={save} requiredMark={false}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: '0 16px' }}>
          <Form.Item name="name" label="Agent name" rules={[{ required: true }]}><Input maxLength={40} /></Form.Item>
          <Form.Item name="business" label="Business" rules={[{ required: true }]}><Input maxLength={80} /></Form.Item>
          <Form.Item name="languages" label="Languages" rules={[{ required: true, type: 'array', min: 1 }]}><Select mode="multiple" options={[{ value: 'hi', label: 'Hindi' }, { value: 'en', label: 'English' }]} /></Form.Item>
          <Form.Item name="voice" label="Voice" rules={[{ required: true }]}><Select showSearch options={config.voices.map((v) => ({ value: v, label: v }))} /></Form.Item>
        </div>
        <Form.Item name="personality" label="Personality"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        <Form.Item name="greeting" label="Greeting" rules={[{ required: true }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} /></Form.Item>
        <Form.Item name="guidelines" label="Guidelines" extra="What the agent should and should not do."><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1500} /></Form.Item>
        <Form.Item name="escalation" label="Escalation" extra="When to hand off to a human."><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={600} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={saving}>Save agent</Button>
      </Form>
    </div>
  )
}

/* ---------------- Knowledge ---------------- */
const FAQ_CAP = 50
export function KnowledgeTab() {
  const { data, err, loading, load } = useLoad<Faq[]>('/api/knowledge')
  const [editing, setEditing] = useState<Partial<Faq> | null>(null)
  const [form] = Form.useForm<Faq>()
  const [saving, setSaving] = useState(false)
  const open = (f: Partial<Faq>) => { setEditing(f); form.setFieldsValue({ question: '', answer: '', ...f }) }
  const save = async (v: Faq) => {
    setSaving(true)
    try {
      if (editing?.id) await api.put(`/api/knowledge/${editing.id}`, v); else await api.post('/api/knowledge', v)
      setEditing(null); load(); message.success('Saved')
    } catch (e) { message.error(friendly(e)) } finally { setSaving(false) }
  }
  const n = data?.length ?? 0
  const cols: TableColumnsType<Faq> = [
    { title: 'Question', dataIndex: 'question', width: '34%' },
    { title: 'Answer', dataIndex: 'answer' },
    { title: '', width: 96, render: (_, r) => (
      <span style={{ whiteSpace: 'nowrap' }}>
        <Button type="text" aria-label={`Edit ${r.question}`} icon={<EditOutlined />} onClick={() => open(r)} />
        <Popconfirm title="Delete this entry?" okButtonProps={{ danger: true }} onConfirm={async () => { try { await api.del(`/api/knowledge/${r.id}`); load() } catch (e) { message.error(friendly(e)) } }}>
          <Button type="text" danger aria-label={`Delete ${r.question}`} icon={<DeleteOutlined />} />
        </Popconfirm>
      </span>) },
  ]
  return (
    <div className="card pad">
      <div className="section-h">
        <div><h3>Knowledge base <Tag>{n} / {FAQ_CAP}</Tag></h3>
          <div className="muted" style={{ fontSize: 13, marginTop: 4, maxWidth: 640 }}>The agent answers store questions only from these entries. Anything not covered gets a safe fallback and an offer to raise a ticket — it never invents policy.</div></div>
        <Button type="primary" icon={<PlusOutlined />} disabled={n >= FAQ_CAP} onClick={() => open({})}>Add entry</Button>
      </div>
      <ErrBar err={err} retry={load} />
      {loading && !data ? <Skeleton active /> : <Table rowKey="id" size="middle" columns={cols} dataSource={data ?? []} pagination={n > 10 ? { pageSize: 10, hideOnSinglePage: true } : false} scroll={{ x: 560 }} locale={{ emptyText: <Empty description="No entries yet. Add the first FAQ." /> }} />}
      <Modal title={editing?.id ? 'Edit entry' : 'Add entry'} open={!!editing} onCancel={() => setEditing(null)} onOk={() => form.submit()} confirmLoading={saving} okText="Save" destroyOnHidden forceRender>
        <Form form={form} layout="vertical" onFinish={save} requiredMark={false}>
          <Form.Item name="question" label="Question" rules={[{ required: true, message: 'Enter a question' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="answer" label="Answer" extra="Max 2 KB." rules={[{ required: true, message: 'Enter the answer' }, { max: 2000 }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

/* ---------------- Tickets & orders ---------------- */
const ORDER_COLOR: Record<string, string> = { delayed: 'error', delivered: 'success', shipped: 'processing', out_for_delivery: 'cyan', processing: 'default', cancelled: 'default' }
export function TicketsTab() {
  const { config, refreshKey } = useApp()
  const { data, err, loading, load } = useLoad<Ticket[]>('/api/tickets', [refreshKey])
  useEffect(() => { const f = () => document.visibilityState === 'visible' && load(); window.addEventListener('focus', f); document.addEventListener('visibilitychange', f); return () => { window.removeEventListener('focus', f); document.removeEventListener('visibilitychange', f) } }, [load])
  const orders = config?.demo.orders ?? []
  const oc: TableColumnsType<Order> = [
    { title: 'Order', dataIndex: 'orderId', render: (v) => <strong>{v}</strong>, width: 90 },
    { title: 'Customer', dataIndex: 'customer' },
    { title: 'Status', dataIndex: 'status', render: (v) => <Tag color={ORDER_COLOR[v]}>{humanize(v)}</Tag> },
    { title: 'ETA', dataIndex: 'eta', render: (v) => v ?? '—' },
    { title: 'Carrier', dataIndex: 'carrier' },
    { title: 'Items', dataIndex: 'items', render: (v: string[]) => v.join(', ') },
  ]
  const tc: TableColumnsType<Ticket> = [
    { title: 'Ref', dataIndex: 'ref', render: (v) => <strong>{v}</strong> },
    { title: 'Order', dataIndex: 'orderId', render: (v) => v ?? '—' },
    { title: 'Type', dataIndex: 'issueType', render: humanize },
    { title: 'Summary', dataIndex: 'summary', width: '34%' },
    { title: 'Priority', dataIndex: 'priority', render: (v) => <Tag color={v === 'high' ? 'error' : v === 'low' ? 'default' : 'warning'}>{humanize(v)}</Tag> },
    { title: 'Created', dataIndex: 'createdAt', render: when },
  ]
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div className="card pad">
        <div className="section-h"><div><h3>Support tickets</h3><div className="muted" style={{ fontSize: 13 }}>Created by the agent during calls. Refreshes when a call ends and when you return to this tab.</div></div><Button icon={<ReloadOutlined />} onClick={load} loading={loading}>Refresh</Button></div>
        <ErrBar err={err} retry={load} />
        {loading && !data ? <Skeleton active /> : <Table rowKey="ref" size="middle" columns={tc} dataSource={data ?? []} pagination={false} scroll={{ x: 760 }} locale={{ emptyText: <Empty description="No tickets yet. Call and report a delayed order, then agree to a ticket." /> }} />}
      </div>
      <div className="card pad">
        <div className="section-h"><div><h3>Demo orders</h3><div className="muted" style={{ fontSize: 13 }}>Read-only. Say one of these order ids on the call — 12345 is the delayed one.</div></div></div>
        <Table rowKey="orderId" size="middle" columns={oc} dataSource={orders} pagination={false} scroll={{ x: 700 }} rowClassName={(r) => (r.orderId === '12345' ? 'row-hl' : '')} />
      </div>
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
  useEffect(() => {
    setDetail(undefined); setDErr(undefined)
    if (open) api.get<CallDetail>(`/api/calls/${open}`).then(setDetail).catch((e) => setDErr(friendly(e)))
  }, [open])
  const cols: TableColumnsType<CallRow> = [
    { title: 'Channel', dataIndex: 'channel', render: (v) => <Tag color={v === 'carrier' ? 'purple' : 'blue'}>{v === 'carrier' ? 'Phone' : 'Web'}</Tag>, width: 90 },
    { title: 'Started', dataIndex: 'startedAt', render: when },
    { title: 'Duration', dataIndex: 'durationSec', render: formatDuration, width: 100 },
    { title: 'Outcome', dataIndex: 'outcome', render: (v) => { const m = outcomeMeta(v); return <Tag color={m.color}>{m.label}</Tag> } },
    { title: 'Intent', dataIndex: 'intent', render: (v) => (v ? humanize(v) : '—') },
    { title: '', width: 90, render: (_, r) => <Button type="link" onClick={() => setOpen(r.id)}>Open</Button> },
  ]
  return (
    <div className="card pad">
      <div className="section-h"><h3>Call history</h3><Button icon={<ReloadOutlined />} onClick={load} loading={loading}>Refresh</Button></div>
      <ErrBar err={err} retry={load} />
      {loading && !data ? <Skeleton active /> : <Table rowKey="id" size="middle" columns={cols} dataSource={data ?? []} pagination={(data?.length ?? 0) > 10 ? { pageSize: 10 } : false} scroll={{ x: 620 }} onRow={(r) => ({ onClick: () => setOpen(r.id), style: { cursor: 'pointer' } })} locale={{ emptyText: <Empty description="No calls yet. Start one from the Live call tab." /> }} />}
      <Drawer title="Call detail" size={560} open={!!open} onClose={() => setOpen(null)} destroyOnHidden>
        {dErr ? <Alert type="error" showIcon title={dErr} /> : !detail ? <Skeleton active /> : (
          <div className="feed static" style={{ padding: 0 }}>
            <div className="muted" style={{ fontSize: 12.5 }}>{detail.agentName} · {detail.model} · {when(detail.startedAt)} · {formatDuration(detail.durationSec)}</div>
            <FeedView mon={monFromDetail(detail)} empty={<Empty description="No transcript recorded" />} />
          </div>
        )}
      </Drawer>
    </div>
  )
}
