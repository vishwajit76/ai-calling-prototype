// Tiny stand-in for server/ so the UI can be developed and screenshotted without Gemini. Not part of the build.
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { randomUUID } from 'node:crypto'

const PORT = Number(process.env.MOCK_PORT ?? 8788)
const orders = [
  { orderId: '12345', customer: 'Rohan Mehta', status: 'delayed', eta: 'in 2 days', carrier: 'BlueDart', items: ['Cotton kurta', 'Dupatta'], lastUpdate: 'Held at Pune hub', note: 'courier delay' },
  { orderId: '12346', customer: 'Anita Rao', status: 'out_for_delivery', eta: 'today', carrier: 'Delhivery', items: ['Steel bottle'], lastUpdate: 'Out with rider' },
  { orderId: '12347', customer: 'Kabir Shah', status: 'delivered', eta: null, carrier: 'Ecom Express', items: ['Earbuds'], lastUpdate: 'Delivered yesterday' },
  { orderId: '12348', customer: 'Meera Iyer', status: 'processing', eta: 'in 4 days', carrier: 'Not yet assigned', items: ['Tote bag', 'Notebook'], lastUpdate: 'Being packed' },
  { orderId: '55555', customer: 'Sana Khan', status: 'shipped', eta: 'in 3 days', carrier: 'XpressBees', items: ['Desk lamp'], lastUpdate: 'In transit' },
]
const seed = () => ({
  agent: { name: 'Aarohi', business: 'Bazaar Basket', personality: 'Warm, concise, speaks Hinglish naturally.', languages: ['hi', 'en'], greeting: 'Namaste! Bazaar Basket mein aapka swagat hai. Main Aarohi hoon — aaj main aapki kaise madad kar sakti hoon?', guidelines: 'Only answer from the knowledge base. Never promise refunds. Confirm before creating a ticket.', escalation: 'Hand off to a human for payment disputes or abusive callers.', voice: 'Aoede' },
  faqs: [
    ['What is the return window?', 'Items can be returned within 7 days of delivery in original packaging.'],
    ['How long do refunds take?', 'Refunds reach your original payment method in 5-7 business days.'],
    ['Is cash on delivery available?', 'Yes, COD is available on orders up to ₹5,000.'],
    ['How long is delivery?', 'Standard delivery takes 3-5 days.'],
    ['Is shipping free?', 'Shipping is free above ₹499.'],
    ['What are support hours?', 'Support is open 9am to 9pm IST every day.'],
  ].map(([question, answer]) => ({ id: randomUUID(), question, answer })),
  tickets: [], calls: [],
})
const ws = new Map()
const get = (id) => { if (!ws.has(id)) ws.set(id, seed()); return ws.get(id) }
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { r(JSON.parse(b || '{}')) } catch { r({}) } }) })

const SUMMARY = { text: 'Customer asked in Hindi about order 12345. Agent found it delayed at the Pune hub (ETA 2 days) and raised a high-priority ticket on request.', intent: 'order_status', language: 'mixed', details: { order_id: '12345', ticket_ref: 'TCK-1042', eta: 'in 2 days' }, actionsCompleted: ['Looked up order 12345', 'Created delivery_delay ticket TCK-1042'], unresolved: [], outcome: 'ticket_created', sentiment: 'neutral' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function script(sock, w, channel, phoneMonitors) {
  const callId = randomUUID().slice(0, 8)
  const emit = (e) => { if (sock.readyState === 1) sock.send(JSON.stringify(e)); if (channel === 'carrier') for (const m of phoneMonitors) m.readyState === 1 && m.send(JSON.stringify(e)) }
  const t0 = Date.now(); let ended = false, ending = false
  const tone = async (ms) => { // soft pulsing tone as stand-in agent speech, 24 kHz PCM16, 20 ms frames
    for (let f = 0; f < ms / 20 && !ending; f++) {
      const b = new Int16Array(480)
      for (let i = 0; i < 480; i++) b[i] = Math.sin(((f * 480 + i) / 24000) * 2 * Math.PI * 200) * 2500 * (0.5 + 0.5 * Math.sin(f / 4))
      if (sock.readyState === 1) sock.send(Buffer.from(b.buffer)); await sleep(20)
    }
  }
  const words = async (turnId, role, text, ms = 130, speak = false) => {
    for (const wd of text.split(' ')) { if (ending) return; emit({ type: 'transcript', turnId, role, text: wd + ' ', final: false }); if (speak) tone(ms); await sleep(ms) }
    emit({ type: 'transcript', turnId, role, text: '', final: true })
  }
  // listeners first: a hang-up during a scripted pause must still end the call
  const finish = async (reason) => {
    if (ended) return; ended = true; ending = true
    const dur = Math.round((Date.now() - t0) / 1000)
    await sleep(900); emit({ type: 'summary', summary: SUMMARY })
    w.calls.unshift({ id: callId, channel, startedAt: new Date(t0).toISOString(), durationSec: dur, outcome: 'ticket_created', intent: 'order_status', status: 'ended', agentName: w.agent.name, model: 'gemini-live-mock', transcript: [{ turnId: 'u1', role: 'user', text: 'Mera order 12345 abhi tak nahi aaya, kahan hai?' }, { turnId: 'a2', role: 'agent', text: 'Aapka order 12345 Pune hub par ruka hua hai.' }], toolCalls: [{ id: 't1', name: 'lookup_order', args: { order_id: '12345' }, status: 'ok', result: { found: true }, ms: 684 }], summary: SUMMARY, usage: null })
    emit({ type: 'ended', reason }); sock.close()
  }
  sock.on('message', (d, bin) => { if (!bin) { try { if (JSON.parse(d.toString()).type === 'end') { ending = true; finish('user') } } catch {} } })
  sock.on('close', () => { ending = true; ended = true })
  emit({ type: 'session', callId, agentName: w.agent.name, model: 'gemini-live-mock', maxSeconds: 180 })
  emit({ type: 'status', state: 'connecting' }); await sleep(500); emit({ type: 'status', state: 'live' })
  await words('a1', 'agent', w.agent.greeting, 90, true); await sleep(900)
  await words('u1', 'user', 'Mera order 12345 abhi tak nahi aaya, kahan hai?', 110)
  emit({ type: 'intent', turnId: 'u1', intent: 'order_status', confidence: 0.94 })
  emit({ type: 'tool', id: 't1', name: 'lookup_order', args: { order_id: '12345' }, status: 'started' }); await sleep(700)
  emit({ type: 'tool', id: 't1', name: 'lookup_order', args: { order_id: '12345' }, status: 'ok', result: { found: true, order: orders[0] }, ms: 684 })
  await words('a2', 'agent', 'Aapka order 12345 Pune hub par ruka hua hai, courier delay ki wajah se. Kya main ek ticket bana doon?', 100, true); await sleep(400)
  emit({ type: 'interrupted' })
  await words('u2', 'user', 'Haan, bana dijiye.', 120)
  emit({ type: 'tool', id: 't2', name: 'create_support_ticket', args: { order_id: '12345', issue_type: 'delivery_delay', summary: 'Courier delay at Pune hub', priority: 'high' }, status: 'started' }); await sleep(600)
  w.tickets.unshift({ ref: 'TCK-1042', orderId: '12345', issueType: 'delivery_delay', summary: 'Courier delay at Pune hub', priority: 'high', callId, createdAt: new Date().toISOString() })
  emit({ type: 'tool', id: 't2', name: 'create_support_ticket', args: { order_id: '12345', issue_type: 'delivery_delay', summary: 'Courier delay at Pune hub', priority: 'high' }, status: 'ok', result: { ok: true, ticket_ref: 'TCK-1042' }, ms: 551 })
  await words('a3', 'agent', 'Ho gaya. Aapka ticket TCK-1042 ban gaya hai.', 100, true)
  setTimeout(() => { if (!ended) finish('timeout') }, 25000)
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const w = get(req.headers['x-workspace'] ?? u.searchParams.get('workspace') ?? 'anon')
  const p = u.pathname, m = req.method
  if (p === '/healthz') return json(res, 200, { ok: true, model: 'mock' })
  if (p === '/api/config') return json(res, 200, { agent: w.agent, models: { live: 'gemini-live-mock', text: 'mock' }, limits: { maxCallSeconds: 180 }, voices: ['Aoede', 'Puck', 'Kore', 'Charon', 'Fenrir', 'Leda'], demo: { orders, sampleLines: ['Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai.', 'What is your return window?', 'Order 12346 kab aayega?', 'I want to cancel order 12348.'] } })
  if (p === '/api/agent' && m === 'PUT') { w.agent = await body(req); return json(res, 200, w.agent) }
  if (p === '/api/knowledge' && m === 'GET') return json(res, 200, w.faqs)
  if (p === '/api/knowledge' && m === 'POST') { const f = { id: randomUUID(), ...(await body(req)) }; w.faqs.push(f); return json(res, 201, f) }
  const k = p.match(/^\/api\/knowledge\/(.+)$/)
  if (k && m === 'PUT') { const b = await body(req); w.faqs = w.faqs.map((f) => (f.id === k[1] ? { ...f, ...b, id: f.id } : f)); return json(res, 200, w.faqs.find((f) => f.id === k[1])) }
  if (k && m === 'DELETE') { w.faqs = w.faqs.filter((f) => f.id !== k[1]); return json(res, 200, { ok: true }) }
  if (p === '/api/tickets') return json(res, 200, w.tickets)
  if (p === '/api/calls') return json(res, 200, w.calls.map(({ transcript, toolCalls, summary, usage, agentName, model, ...r }) => r))
  const c = p.match(/^\/api\/calls\/(.+)$/); if (c) { const d = w.calls.find((x) => x.id === c[1]); return d ? json(res, 200, d) : json(res, 404, { error: { code: 'NOT_FOUND', message: 'Call not found' } }) }
  if (p === '/api/reset' && m === 'POST') { ws.set(req.headers['x-workspace'], seed()); return json(res, 200, { ok: true }) }
  if (p === '/api/carrier/twiml') { res.writeHead(200, { 'content-type': 'text/xml' }); return res.end('<Response/>') }
  if (p === '/dev/phone-call') { const id = u.searchParams.get('workspace'); get(id); const sock = { readyState: 1, send() {}, on() {}, close() {} }; script(sock, get(id), 'carrier', monitors.get(id) ?? new Set()); return json(res, 200, { ok: true }) }
  if (p === '/dev/busy') return json(res, 429, { error: { code: 'RATE_LIMIT', message: 'x' } })
  json(res, 404, { error: { code: 'NOT_FOUND', message: p } })
})

const wss = new WebSocketServer({ noServer: true }); const monitors = new Map()
server.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url, 'http://x'); const id = u.searchParams.get('workspace') ?? 'anon'
  wss.handleUpgrade(req, sock, head, (s) => {
    if (u.pathname === '/ws/call') script(s, get(id), 'web', new Set())
    else if (u.pathname === '/ws/monitor') { if (!monitors.has(id)) monitors.set(id, new Set()); monitors.get(id).add(s); s.on('close', () => monitors.get(id)?.delete(s)) }
    else s.close()
  })
})
server.listen(PORT, '127.0.0.1', () => console.log(`mock on :${PORT}`))
