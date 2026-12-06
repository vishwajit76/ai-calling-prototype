# Contract between `server/` and `web/` (source of truth for both workers)

Product: **Cora Call — Gemini Voice Agent prototype** (Build with Gemini hackathon, challenge
"Customer & Frontline Voice Agents"). Gemini is the ONLY AI provider. Public open-source repo:
write everything fresh and minimal; never copy code from the private Cora Call platform.

## Stack
- `server/`: Node 22, TypeScript (ESM, run with `tsx`, build with `tsc`), Fastify 5 + `@fastify/websocket`,
  official `@google/genai` SDK (Live API: `ai.live.connect`), SQLite via built-in `node:sqlite`
  (no native deps), zod for validation, vitest for tests. Serves the built `web/dist` statically in prod.
- `web/`: React 19 + Vite + TypeScript + Ant Design 6 (`antd`), no router lib needed (tabs).
- Env (server): `GEMINI_API_KEY` (required), `GEMINI_LIVE_MODEL`, `GEMINI_TEXT_MODEL`, `PORT` (default 8787),
  `DATA_DIR` (default ./data), `MAX_CALL_SECONDS` (default 180), `MAX_CONCURRENT_CALLS` (default 4),
  `CALLS_PER_IP_PER_HOUR` (default 8). Server fails fast on boot if GEMINI_API_KEY missing.
- Dev: server on 8787, Vite on 5173 proxying `/api`, `/ws`, `/healthz` to 8787 (ws: true).

## Workspaces (visitor sandbox)
Every browser generates a uuid in localStorage (`cora_ws`) and sends it as header `x-workspace` on REST and
`?workspace=` on WebSockets. First use creates + seeds the workspace (agent, FAQs). Rows are scoped by workspace;
visitors can never see each other's data. Idle workspaces are purged after 24h. Caps: 50 FAQs, 2 KB per answer.

## REST (JSON, all under /api)
- `GET  /api/config` -> `{ agent, models:{live,text}, limits:{maxCallSeconds}, voices:string[] , demo:{ orders:Order[], sampleLines:string[] } }`
- `PUT  /api/agent` body `Agent` -> `Agent`
- `GET/POST /api/knowledge`, `PUT/DELETE /api/knowledge/:id`; item `{id, question, answer}`
- `GET  /api/tickets` -> `Ticket[]` (this workspace)
- `GET  /api/calls` -> `CallRow[]` newest first; `GET /api/calls/:id` -> `CallDetail`
- `POST /api/reset` -> reseed workspace to defaults
- `GET  /healthz` -> `{ok:true, model}`
Errors: `{error:{code,message}}` with proper HTTP status. 429 when rate/concurrency limited (`code:"BUSY"|"RATE_LIMIT"`).

Types:
```ts
type Agent = { name:string; business:string; personality:string; languages:("hi"|"en")[]; greeting:string;
  guidelines:string; escalation:string; voice:string }
type Order = { orderId:string; customer:string; status:"processing"|"shipped"|"out_for_delivery"|"delayed"|"delivered"|"cancelled";
  eta:string|null; carrier:string; items:string[]; lastUpdate:string; note?:string }
type Ticket = { ref:string; orderId:string|null; issueType:"delivery_delay"|"damaged"|"wrong_item"|"refund"|"other";
  summary:string; priority:"low"|"normal"|"high"; callId:string; createdAt:string }
type Summary = { text:string; intent:string; language:"hi"|"en"|"mixed"; details:Record<string,string>;
  actionsCompleted:string[]; unresolved:string[]; outcome:"resolved"|"ticket_created"|"escalated"|"abandoned"|"info_only";
  sentiment:"positive"|"neutral"|"negative" }
type CallRow = { id:string; channel:"web"|"carrier"; startedAt:string; durationSec:number|null; outcome:Summary["outcome"]|null; intent:string|null; status:string }
type CallDetail = CallRow & { agentName:string; model:string; transcript:{turnId:string;role:"user"|"agent";text:string}[];
  toolCalls:ToolEvent[]; summary:Summary|null; usage:Record<string,number>|null }
```

## WebSocket `/ws/call?workspace=<uuid>`  (browser microphone, channel "web")
Client -> server:
- **binary**: PCM16 little-endian mono **16 000 Hz**, any chunk size (client sends ~40 ms chunks, AudioWorklet).
- text JSON `{"type":"end"}` to hang up. Closing the socket also ends the call.
Server -> client:
- **binary**: PCM16 LE mono **24 000 Hz** agent speech (Gemini Live native output rate); play gapless via AudioWorklet queue.
- text JSON events (every event has `type`):
  - `{type:"session", callId, agentName, model, maxSeconds}`  first message
  - `{type:"status", state:"connecting"|"live"|"ended"|"error", message?}`
  - `{type:"transcript", turnId, role:"user"|"agent", text, final:boolean}`  `text` is a DELTA to append for that turnId; `final:true` closes the turn (text may be "")
  - `{type:"interrupted"}`  user barged in: client must flush its playback queue immediately
  - `{type:"intent", turnId, intent, confidence}`  async classification of a user turn (`confidence` 0..1)
  - `{type:"tool", id, name, args, status:"started"|"ok"|"rejected"|"error", result?, error?, ms?}`  one `started` then one terminal event per call id
  - `{type:"summary", summary:Summary}`  after hang-up (best-effort within ~10 s)
  - `{type:"ended", reason:"user"|"timeout"|"gemini_closed"|"error"|"agent"|"idle"}`  last message (`agent` = the model called `end_call` after a goodbye, `idle` = ~30 s of silence), then server closes
Limits: `MAX_CALL_SECONDS` hard stop (reason `timeout`); 429 JSON body on upgrade failure is not possible, so send `{type:"status",state:"error",message}` + `{type:"ended"}` instead.

## Carrier / SIP bridge `/ws/carrier/twilio?workspace=<uuid>`
Speaks the Twilio Media Streams JSON protocol (also what Plivo/Vobiz-style `<Stream>` use): inbound `connected|start|media|stop`
(media payload = base64 **μ-law 8 kHz**), outbound `{event:"media",streamSid,media:{payload}}` and `{event:"clear",streamSid}` on barge-in.
Same call pipeline and DB rows with `channel:"carrier"`. Also `POST /api/carrier/twiml` returns `<Response><Connect><Stream url=wss://HOST/ws/carrier/twilio?workspace=..."/></Connect></Response>`
so a SIP/PSTN number can be pointed at the prototype. Tested with `scripts/simulate-carrier.ts` (macOS `say` audio -> μ-law -> bridge); NOT tested against a real carrier — say so in docs.
Monitor events for carrier calls are available at `GET /ws/monitor?workspace=<uuid>` (server->client only, same JSON events as above plus `{type:"session"}` per call), so the dashboard can watch a phone call live.

## Tools declared to Gemini (two business tools + one call-control tool)
1. `lookup_order({order_id:string})` — backend validates `^[A-Za-z0-9-]{3,20}$`, normalises (upper-case), looks up in the workspace's demo orders.
   Returns `{found:true, order:Order}` or `{found:false}`. Hindi digits / spoken digits are Gemini's job; backend only validates.
2. `create_support_ticket({order_id?:string, issue_type:enum, summary:string(<=300), priority:enum})` — validated by zod, order must exist if given,
   idempotent per call: same normalised args in one call return the SAME ticket (`duplicate:true`), never a second row. Returns `{ok:true, ticket_ref}`; on failure `{ok:false, error}`.
3. `end_call()` — call control only, no business effect: the model calls it after the customer says they need nothing else and a goodbye was said; the server lets the goodbye finish playing, then ends the call (`ended` reason `agent`). It emits no `tool` event.
Tool results must be honest; the system prompt forbids claiming success unless `ok:true`. Gemini never touches the DB: only these handlers do.

## Demo data (seed, fictional)
Orders `12345` (status `delayed`, eta +2 days, courier delay at hub), `12346` (out_for_delivery), `12347` (delivered), `12348` (processing), `55555` (shipped).
FAQs (~8): return window 7 days, refund 5-7 business days, COD available, delivery 3-5 days, free shipping above ₹499, support hours 9am-9pm IST,
cancellation before shipping only, how to track. Business: "Bazaar Basket" (fictional e-commerce store). Agent name "Aarohi", languages hi+en.
