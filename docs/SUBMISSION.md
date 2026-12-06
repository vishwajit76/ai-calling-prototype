# Submission (hack2skill form)

## Challenge

Customer & Frontline Voice Agents

## Prototype Brief (about 230 words)

Cora Call is a Hindi/Hinglish customer-support voice agent on the Gemini Live API. Indian online sellers get a flood of
"where is my order?" calls; small teams cannot answer them quickly, and English-only IVRs fail on mixed-language speech.
Our agent picks up in the browser, greets in Hindi and replies in the language the caller uses. When the caller gives an
order ID it calls a validated `lookup_order` tool and reports the real status, ETA and delay reason; if the caller agrees
it creates exactly one support ticket through `create_support_ticket` and reads the reference back. Policy questions
are answered only from an editable FAQ injected as fenced data; for anything not in it (for example gift wrapping) the agent
says it does not know and offers a ticket instead of inventing. After each call, Gemini returns a structured summary
and per-turn intents, shown live next to the transcript, tool calls and ticket. Gemini never touches the database: server
handlers validate with zod, scope every row to a visitor workspace and deduplicate tickets. A verified live run of the Hindi flow
passes end to end with first audio in roughly 1.0 to 1.4 s. Honest limits: the phone bridge (Twilio Media Streams style)
is tested only against a local simulator, not a real carrier; limits are in memory and single-process; data is fictional
seed data. Stack: Node 22, Fastify, `@google/genai`, React, SQLite. Open source, MIT.

## Links

- Live prototype: https://prototype.coracall.com
- Repository: https://github.com/vishwajit76/ai-calling-prototype
- Demo video: TODO_VIDEO_URL

## Post draft (LinkedIn / X)

Built a Hindi/Hinglish customer-support voice agent on the Gemini Live API for #BuildWithGemini.

Say "Mera order abhi tak deliver nahi hua, ID 12345" and Aarohi looks up the order, explains the delay, offers a ticket and
files exactly one. Ask something outside the FAQ and she says she does not know instead of guessing.

Native audio, function calling, structured summaries, barge-in. Open source (MIT).
Try it: https://prototype.coracall.com
Code: https://github.com/vishwajit76/ai-calling-prototype
Video: TODO_VIDEO_URL

## Judging criteria mapping

| Criterion (weight) | Evidence |
| --- | --- |
| Use case and impact (20) | Concrete, common problem: order-status calls for Indian SMB sellers in Hindi/Hinglish; the flow resolves or ticketizes with no human; README Problem section |
| Gemini capability (25) | Live native audio, function calling with honest results, JSON-schema summary and per-turn intent, FAQ grounding with safe fallback, multilingual, barge-in, transcription, usage metadata, resumption code; table in README with file pointers |
| Product quality and execution (25) | Working public demo, dashboard with live transcript, tools and summary; 30 server + 11 web tests; zod validation, idempotent tickets, workspace isolation, rate limits; Docker and deploy recipe; limitations stated openly |
| Innovation and presentation (20) | Phone-bridge path on the same pipeline, call monitor, editable agent and knowledge, safety-first tool design; demo video and architecture diagram |
| User-generated content (10) | LinkedIn/X post above with video and live link |
