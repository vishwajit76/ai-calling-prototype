# Cora Call - Gemini Voice Agent

A Hindi/Hinglish customer-support voice agent on the Gemini Live API. It answers a call, looks up the
caller's order, tells them the status, offers a support ticket and files exactly one, then writes a
structured summary. Built for the Build with Gemini hackathon, challenge **Customer & Frontline Voice Agents**.

- Live demo: https://prototype.coracall.com (open it, allow the microphone, press Call)
- Demo video: TODO_VIDEO_URL
- Repo: https://github.com/vishwajit76/ai-calling-prototype

## Problem

Small and mid-size Indian online sellers get most support calls as "where is my order?" in Hindi or
Hinglish. A small team cannot pick up every call, so customers wait or call back, and the same few questions
(order status, return window, refund time) eat the day. English-only IVR menus and keyword bots fail on
mixed-language speech. The impact we aim at: answer the repetitive calls instantly, in the caller's
language, with facts from the seller's own data, and hand humans a clean ticket and summary for the rest.

## What it does

- Greets in Hindi and replies in the language the caller last used (Hindi, Hinglish or English).
- Looks up an order by ID with a validated backend tool and reads out the real status, ETA and reason.
- Offers a support ticket, and creates one only after a clear yes. Retries never create a second ticket.
- Answers store-policy questions only from an editable FAQ; if the answer is not there it says so and offers a ticket.
- Lets the caller interrupt (barge-in).
- Shows everything live in a dashboard: transcript, per-turn intent, tool calls with arguments and results, then a call summary.
- Edit the agent (name, voice, greeting, guidelines) and the FAQ in the browser; each visitor gets a private sandbox workspace.
- A bridge for phone calls (Twilio Media Streams style), tested against a simulator only (see below).

## Gemini capabilities used

| Capability | Where |
| --- | --- |
| Live API, native audio in/out (`gemini-3.8-live`, 16 kHz in, 24 kHz out, voice selection) | `server/src/gemini.ts` (`connect`) |
| Function calling (`lookup_order`, `create_support_ticket`) with honest tool responses | `server/src/tools.ts`, `server/src/call.ts` (`handleTools`) |
| Structured output: JSON-schema call summary, and per-turn intent classification (`gemini-3.5-flash-lite`, with a fallback model) | `server/src/gemini.ts` (`SUMMARY_SCHEMA`, `classify`, `summarize`) |
| Grounded knowledge: FAQ injected as fenced data, refuses to invent policy | `server/src/prompt.ts` |
| Multilingual: Hindi / Hinglish / English, follows the caller's language | `server/src/prompt.ts`, `server/src/seed.ts` |
| Barge-in: Live `interrupted` flushes browser playback and carrier audio | `server/src/call.ts`, `web/src/audio/useCall.ts` |
| Input/output transcription, VAD tuning (500 ms silence) | `server/src/gemini.ts` |
| Session resumption + reconnect on `goAway` (written, see limitations) | `server/src/gemini.ts` (`reconnect`) |
| Usage metadata (token counts) stored per call | `server/src/gemini.ts`, `server/src/db.ts` |

## 60-second demo script

1. Open https://prototype.coracall.com, **Live call**, press Call. Aarohi greets in Hindi.
2. Say: "Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai." The tool `lookup_order` fires, and she replies in Hinglish with the delay reason and new ETA, then offers a ticket.
3. Say: "Haan, ticket bana dijiye." One `create_support_ticket` call, she reads back the reference.
4. Ask in English: "What is your return window?" Answer comes from the FAQ (7 days).
5. Ask: "Do you do gift wrapping?" It is not in the FAQ, so she says she does not have that information and offers a ticket instead of guessing.
6. Hang up. The summary appears (outcome `ticket_created`). Check the **Tickets & orders** and **Call history** tabs.

## Architecture

```mermaid
flowchart LR
  B[Browser mic + dashboard] -- "PCM16 16k / events" --> S[Fastify server]
  P[Phone carrier, mu-law 8k] -- "Media Streams WS" --> S
  S -- "Live API (audio, tools)" --> G[(Gemini Live)]
  S -- "classify + summarize" --> T[(Gemini text model)]
  S --> D[(SQLite, per-workspace)]
  S -- "/ws/monitor events" --> B
```

Data flow: the caller's audio goes to the server, which forwards it to Gemini Live. Gemini returns audio,
transcripts and tool-call requests. The server runs the tools against SQLite (Gemini never touches the DB),
sends the result back, streams agent audio to the caller and JSON events to the dashboard, and after
hang-up asks the text model for a structured summary. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Safety design

- **Gemini never touches the database.** Only the two server-side tool handlers do, scoped by workspace and call id that the server supplies, never the model.
- **Validation:** tool args go through zod (`order_id` pattern, ticket enum/length); unknown tools and bad args are `rejected`.
- **Workspace isolation:** every row is scoped by a per-browser UUID; visitors cannot see each other's data; idle workspaces are purged after 24 h.
- **Idempotent tickets:** deduplicated per call on (order, issue type), so a model retry returns the same ticket.
- **Honest tool results:** the prompt forbids claiming success unless the tool said so; the summary is generated from the tool log.
- **Prompt-injection guard for FAQ text:** fenced as data, fence-closing sequences stripped, instruction says to ignore commands inside it.
- **Limits:** max call length, max concurrent calls, calls per IP per hour, 64 KB body/WS message caps, 50 FAQs, 2 KB per answer.

## Phone / SIP bridge: what is tested

`/ws/carrier/twilio` speaks the Twilio Media Streams JSON protocol (mu-law 8 kHz, `media`/`clear`), and
`POST /api/carrier/twiml` returns the TwiML that points a number at it.

- Tested: `scripts/simulate-carrier.ts` plays macOS `say` audio, mu-law encoded, into the bridge and the dashboard watches via `/ws/monitor`. The Hindi flow passes through it.
- **Not tested: any real carrier or phone number.** Treat it as a protocol-compatible bridge, not a verified telephony integration.

## Quick start

Requires Node >= 22.5 (built-in `node:sqlite`) and a Gemini API key.

```bash
cp server/.env.example server/.env        # set GEMINI_API_KEY (the server reads the process environment)
(cd web && npm ci && npm run build)       # produces web/dist, served by the server
cd server && npm ci
export $(grep -v '^#' .env | xargs) && npm start   # http://localhost:8787
```

Development: `npm run dev` in `server/` (port 8787) and in `web/` (Vite on 5173, proxies `/api`, `/ws`, `/healthz`).
The browser microphone needs `localhost` or HTTPS.

### Docker

```bash
docker build -t cora-prototype:1 .
docker run --rm -p 8787:8787 -e GEMINI_API_KEY=... -v cora_data:/data cora-prototype:1
```

Runs as a non-root user, data in `/data`. Production recipe (compose + nginx): [deploy/README.md](deploy/README.md).

### Configuration

`GEMINI_API_KEY` (required), `GEMINI_LIVE_MODEL`, `GEMINI_TEXT_MODEL`, `GEMINI_TEXT_FALLBACK_MODEL`,
`PORT`, `HOST`, `DATA_DIR`, `MAX_CALL_SECONDS` (180), `MAX_CONCURRENT_CALLS` (4), `CALLS_PER_IP_PER_HOUR` (8).
See `server/.env.example`.

## Tests

```bash
cd server && npm test     # 30 unit tests, no network (fake Live session)
cd web && npm test        # 11 tests
```

Live scripts need a running server with a real key, macOS `say` and `ffmpeg`:

```bash
npx tsx scripts/e2e-live.ts            # Hindi flow over /ws/call
npx tsx scripts/knowledge-live.ts      # FAQ answer, unknown-policy refusal, barge-in
npx tsx scripts/simulate-carrier.ts    # same flow through the carrier bridge
```

## Project layout

```
server/src   Fastify app, call pipeline, Gemini adapter, tools, prompt, SQLite, audio (mu-law/resampler)
server/test  vitest unit tests
web/src      React 19 + Ant Design 6 dashboard, AudioWorklet mic/playback
scripts      live end-to-end scripts
docs         CONTRACT.md (server/web contract), ARCHITECTURE.md, API.md, DEMO_SCRIPT.md, SUBMISSION.md
deploy       docker-compose + nginx + deploy steps
```

## Known limitations

- Rate and concurrency limits are in memory in one process; run a single instance.
- Reconnect-on-`goAway` (session resumption) is implemented but was never triggered in a live run.
- The phone bridge is untested against a real carrier.
- Latency: first agent audio about 1.0-1.4 s after the caller stops, measured client-side in our runs, including a 500 ms VAD silence window. Not a benchmark.
- Only two business tools (plus an `end_call` hang-up control) and one fictional store (Bazaar Basket, five demo orders); the order data is seed data, not a real integration.
- Hindi quality was checked on a handful of runs with synthetic (macOS `say`) and human speech, not a formal evaluation.
- Intent labels are a fixed list of 11; the text model can mislabel.

## Simulated vs live

| Live (real Gemini) | Simulated / seeded |
| --- | --- |
| Voice conversation, transcription, tool calls, intent, summary | Orders and FAQ are fictional seed data |
| Browser mic call end to end | Carrier path exercised with a local simulator, no real carrier |
| | Order "delivery" status is static, nothing ships |

## Relation to Cora Call

Cora Call is a separate, private commercial platform. This repository is a fresh, minimal prototype
written for the hackathon: it contains no production code, customer data or credentials from that platform.

## License

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Digi Bulk Marketing.

## Acknowledgements

Google Gemini Live API and `@google/genai`, Fastify, Ant Design, React, Vite, zod, vitest, Node's built-in SQLite.
