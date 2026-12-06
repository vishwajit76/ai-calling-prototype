# Demo video script (about 2:45)

Record the screen at 1080p with the system microphone for the caller. Use a fresh browser profile (clean workspace).
Say the Hindi lines naturally; they are what the agent hears.

| Time | Shot | Voiceover | On-screen text |
| --- | --- | --- | --- |
| 0:00-0:15 | Title card, then a stock-free slide: phone icon, "Where is my order?" repeated | "Small Indian sellers get the same call all day: where is my order. In Hindi, in Hinglish, and nobody can pick up fast enough. Customers wait, or hang up." | Problem: repetitive support calls, mixed languages, long waits |
| 0:15-0:35 | Open prototype.coracall.com, Live call tab, show agent card | "This is Cora Call, a voice agent built on the Gemini Live API. Meet Aarohi for a fictional store, Bazaar Basket. No install, just the browser." | Gemini Live, native audio |
| 0:35-1:15 | Press Call. Aarohi greets. Caller: "Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai." Show transcript, intent chip, tool card `lookup_order` ok. Caller: "Haan, ticket bana dijiye." Show `create_support_ticket` ok, reference read back | "She greets in Hindi, understands Hinglish, looks up the order through a validated tool, and explains the delay in the caller's own language. When the customer agrees, she files one ticket and reads back the reference." | Function calling, 1 lookup, 1 ticket |
| 1:15-1:40 | Hang up. Summary card appears. Tickets tab shows the ticket; Call history shows outcome | "After the call, Gemini returns a structured summary with intent, actions and outcome. The ticket is in the dashboard." | Structured output: outcome = ticket_created |
| 1:40-2:05 | Second call. Ask "What is your return window?" then "Do you do gift wrapping?" Show Knowledge tab with the 7-day answer | "Policy answers come only from the store's FAQ, which the owner can edit. Ask something that is not there, like gift wrapping, and she says she does not have that information and offers a ticket instead of making something up." | Grounded in your FAQ, safe fallback |
| 2:05-2:20 | Monitor/Live panel with a simulated phone call (carrier simulator) appearing in the dashboard | "The same pipeline has a Twilio-style phone bridge. We tested it with a simulator, not a real carrier yet, and we say so in the README." | Phone bridge: simulator-tested, honest |
| 2:20-2:40 | Architecture slide (mermaid diagram), then a list of Gemini features | "Gemini never touches the database. Two server-side tools, validated and idempotent. Live audio, function calling, structured output, multilingual, barge-in, and usage metadata." | Live API, function calling, structured output, grounding, barge-in |
| 2:40-2:50 | Close card with links | "Open source, MIT. Try it at prototype.coracall.com." | prototype.coracall.com - github.com/vishwajit76/ai-calling-prototype |

## Shot list notes

1. Pre-seed nothing: show the default workspace so judges see it is the real default.
2. Keep one take for the Hindi call; do not cut inside it. Latency is part of the proof (about 1 to 1.4 s to first audio in our runs).
3. For the phone-bridge shot run `npx tsx scripts/simulate-carrier.ts` on a Mac and keep the Live tab open to show the call arriving.
4. Replace `TODO_VIDEO_URL` in README and SUBMISSION once uploaded.
