# Architecture

## Components

- `server/` (Node 22, TypeScript, Fastify 5): REST, WebSockets, the call pipeline, SQLite (`node:sqlite`), and the static web build.
- `web/` (React 19, Vite, Ant Design 6): dashboard with tabs Live call, Agent, Knowledge, Tickets & orders, Call history. AudioWorklets capture 16 kHz mic PCM and play 24 kHz agent PCM.
- Gemini: one Live session per call (`gemini-3.8-live`, API version `v1beta`), plus a text model (`gemini-3.5-flash-lite`, fallback `gemini-2.5-flash-lite`) for intent and summary.

## Flow of a web call

1. The browser opens `/ws/call?workspace=<uuid>`. The server checks the uuid, then `admitCall` (concurrency and per-IP hourly limit). Refusals are sent as `status:error` + `ended`, then the socket closes.
2. `startCall` inserts a `calls` row, emits `session` and `status:connecting`, and starts the `MAX_CALL_SECONDS` timer.
3. `buildSystemInstruction` renders the agent config and the workspace FAQs (fenced as data) into the system prompt. `ai.live.connect` opens the Live session with audio output, the chosen voice, the two function declarations, input/output transcription, session resumption and a 500 ms VAD silence window.
4. On connect the server emits `status:live` and sends a text cue so the agent speaks first (the greeting).
5. Mic chunks (PCM16, 16 kHz) are forwarded to Gemini. Odd bytes are carried between chunks to keep sample alignment.
6. Gemini streams back: audio (24 kHz, forwarded as binary frames), input and output transcription deltas (`transcript` events keyed by `turnId`), `interrupted` (barge-in), tool calls, and usage metadata.
7. A user turn is closed on `turnComplete`; the final transcript triggers an async `classify` call that emits `intent`.
8. A tool call emits `tool started`, runs the handler (`runTool`) against SQLite, stores a `tool_events` row, emits the terminal `tool` event and answers Gemini with the honest result. Live sends `turnComplete` right after a `toolCall`, so the server keeps the agent turn open until the model speaks again, otherwise the post-tool reply would land in a new turn.
9. On hang-up, timeout or Gemini close, `end()` closes the link, finalises turns, stores the transcript, waits for pending intent calls, then asks the text model for a JSON-schema `Summary` (10 s timeout). It emits `summary`, stores it with usage, emits `ended`, and closes the socket.

## Carrier calls

`/ws/carrier/twilio` decodes mu-law 8 kHz to PCM16, resamples 8k to 16k for Gemini, and resamples agent 24k to 8k and mu-law encodes the way back. Barge-in sends `{event:"clear"}` and resets the downsampler. The same `startCall` pipeline runs with `channel:"carrier"`; its events are broadcast to `/ws/monitor` sockets of the same workspace instead of to the phone socket. Tested only with a local simulator.

## Event contract (server to browser, JSON)

`session`, `status` (connecting, live, ended, error), `transcript` (delta per `turnId`, `final`), `interrupted`, `intent`, `tool` (started then ok/rejected/error), `summary`, `ended` (reason user, timeout, gemini_closed, error). Binary frames are 24 kHz PCM16. Full shapes in [API.md](API.md).

## Tool contract

| Tool | Args | Behaviour |
| --- | --- | --- |
| `lookup_order` | `order_id` matching `^[A-Za-z0-9-]{3,20}$`, upper-cased | `{found:true, order}` or `{found:false}`, scoped to the workspace |
| `create_support_ticket` | optional `order_id` (must exist), `issue_type` enum, `summary` 1-300, `priority` enum | `{ok:true, ticket_ref}`; same call + order + issue returns the same ticket with `duplicate:true`; bad input gives `{ok:false, error}` with status `rejected` |

Both schemas are `.strict()`: extra keys are rejected. The model never supplies workspace or call id.

## Data model (SQLite, `DATA_DIR/cora.db`, WAL)

`workspaces(id, created_at, last_seen, agent json)`, `orders(workspace, order_id, data json)`, `faqs(id, workspace, question, answer, created_at)`, `tickets(ref, workspace, order_id, issue_type, summary, priority, call_id, created_at, dedupe_key; UNIQUE(workspace, dedupe_key))`, `calls(id, workspace, channel, started_at, duration_sec, status, outcome, intent, agent_name, model, transcript json, summary json, usage json)`, `tool_events(seq, call_id, workspace, data json)`. A workspace is created and seeded on first request; an hourly sweep deletes workspaces idle for 24 h.

## Security model

- Isolation: every query takes the workspace id; ids come from the `x-workspace` header or `?workspace=` and must be a UUID. This is a sandbox identifier, not authentication: anyone who knows a UUID can use that workspace.
- Gemini only sees tool declarations; handlers validate with zod and run server-side.
- FAQ and transcript text are treated as untrusted: FAQs are fenced and stripped of fence-closing sequences; the classifier and summariser prompts mark the text as data.
- Abuse limits: concurrent calls, calls per IP per hour, max call seconds, 64 KB request and WS message caps, FAQ count and size caps.
- `X-Forwarded-For` is trusted only when the direct peer is loopback (the reverse proxy on the same host).
- The API key lives in the server environment only and is never sent to the browser.

## Scaling notes

Calls share nothing but the database; each call is one closure holding one Gemini session. Limits (`activeCalls`, per-IP hits) and the monitor registry are in process memory, and SQLite is a single file, so run one instance. For more: move the limits to Redis, the monitor fan-out to pub/sub, and SQLite to Postgres. Concurrency is bounded mainly by Gemini Live session quotas for your key.
