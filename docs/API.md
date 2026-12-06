# API

Base URL: `http://localhost:8787` (dev) or `https://prototype.coracall.com`. The shared contract that
drove the implementation is `docs/CONTRACT.md`; this file matches the code.

## Workspaces

Send a UUID as header `x-workspace` on REST and as `?workspace=` on WebSockets. A missing or non-UUID value is
`400 BAD_WORKSPACE`. First use creates and seeds the workspace. Errors are `{error:{code,message}}`
(`INVALID` 400, `NOT_FOUND` 404, `FAQ_LIMIT` 409, `INTERNAL` 500).

## REST

| Method and path | Notes |
| --- | --- |
| `GET /healthz` | `{ok:true, model}` (no workspace needed) |
| `GET /api/config` | `{agent, models:{live,text}, limits:{maxCallSeconds}, voices[], demo:{orders[], sampleLines[]}}` |
| `PUT /api/agent` | body `{name<=40, business<=80, personality<=500, languages:("hi"\|"en")[1..2], greeting<=300, guidelines<=2000, escalation<=500, voice}`; voice one of Kore, Aoede, Leda, Zephyr, Puck, Charon, Fenrir, Orus |
| `GET /api/knowledge` | `[{id, question, answer}]` |
| `POST /api/knowledge` | body `{question<=300, answer<=2048}`; 201; 409 `FAQ_LIMIT` past 50 |
| `PUT /api/knowledge/:id` | same body; 404 if not in this workspace |
| `DELETE /api/knowledge/:id` | 204 |
| `GET /api/tickets` | `[{ref, orderId, issueType, summary, priority, callId, createdAt}]` |
| `GET /api/calls` | newest first, max 100: `[{id, channel, startedAt, durationSec, outcome, intent, status}]` |
| `GET /api/calls/:id` | call row plus `agentName, model, transcript[{turnId,role,text}], toolCalls[], summary, usage` |
| `POST /api/reset` | reseed agent, orders and FAQs, delete tickets; `{ok:true}` |
| `POST /api/carrier/twiml` | needs workspace; returns TwiML `<Connect><Stream url="wss://HOST/ws/carrier/twilio?workspace=..."/>` |

## WebSocket `/ws/call?workspace=<uuid>` (browser mic)

Client to server: binary PCM16 LE mono 16 kHz (any chunk size); text `{"type":"end"}` to hang up (closing also ends it).
Server to client: binary PCM16 LE mono 24 kHz agent audio; JSON events:

- `{type:"session", callId, agentName, model, maxSeconds}` first
- `{type:"status", state:"connecting"|"live"|"ended"|"error", message?}`
- `{type:"transcript", turnId, role:"user"|"agent", text, final}` (`text` is a delta; `final:true` closes the turn)
- `{type:"interrupted"}` flush playback now
- `{type:"intent", turnId, intent, confidence}` (intent in order_status, delivery_issue, return_refund, cancellation, payment, policy_question, ticket_request, human_request, greeting, confirmation, other)
- `{type:"tool", id, name, args, status:"started"|"ok"|"rejected"|"error", result?, error?, ms?}`
- `{type:"summary", summary}` where summary is `{text, intent, language, details, actionsCompleted, unresolved, outcome, sentiment}`; outcome in resolved, ticket_created, escalated, abandoned, info_only
- `{type:"ended", reason:"user"|"timeout"|"gemini_closed"|"error"}` last, then the server closes

Refusals (busy, per-IP limit, bad workspace) arrive as `status:error` + `ended`, then close code 1008. Hard stop at `MAX_CALL_SECONDS`.

## WebSocket `/ws/carrier/twilio?workspace=<uuid>`

Twilio Media Streams JSON. In: `start` (stream sid), `media` (base64 mu-law 8 kHz), `stop`. Out: `media` (same format) and `clear` on barge-in.
The call starts at `start`; a refusal closes with code 1013. Row has `channel:"carrier"`. Not tested against a real carrier.

## WebSocket `/ws/monitor?workspace=<uuid>`

Server to client only: the same JSON events as above for carrier calls in that workspace (no audio).
