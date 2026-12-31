# Aria AI technical decisions

| Decision                                                             | Alternative considered                                                  | Consequence                                                                                                                                                                                      |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One Gemini Live connection per call                                  | Separate transcription, chat and synthesis requests                     | Native turn-taking reduces round trips. Gemini availability, transcription quality and quota affect voice calls.                                                                                 |
| Stream 20 ms mono PCM from an AudioWorklet through Express           | Send the Gemini key to the browser or upload recordings after each turn | Keeps the key server-side and supports interruption. The backend holds one WebSocket pair per active call.                                                                                       |
| Keep eleven finalized messages locally and send only missing context | Replay the entire transcript after each turn                            | Ten prior messages plus the current one fit the local window. Silent incremental updates carry backend state and locally presented speech. Gemini controls its native context.                   |
| Require transcript evidence and an exact database match              | Trust model-supplied tool arguments or autocorrect ORD prefixes         | A proposed spelling needs assent. Cancellation additionally requires a verified Processing order, separate consent and a version-checked transaction. Typed entry shares the same attempt limit. |
| Use PostgreSQL for business state, audit and analytics               | Keep orders and call records only in process memory                     | Transactions preserve cancellations across calls. SQL aggregates avoid extra AI requests. A cold database connection adds latency.                                                               |
| Use a private manager access code for this synthetic demo            | Add a full identity service                                             | Server checks protect manager endpoints and preview controls. The shared code cannot attribute actions to individual managers.                                                                   |

## A corrected AI-generated mistake

An earlier generated response filter treated “your order” as evidence of a protected claim. It suppressed valid general delivery replies. The final implementation distinguishes policy questions, uses the documented policy when screening suppresses a valid answer, and generates protected outcomes from backend results. A multi-turn regression covers delivery after a verified product lookup and after failed verification.

## Bottleneck at 50 simultaneous calls

At 50 simultaneous calls, the first hard limit is the in-process `VOICE_MAX_CONNECTIONS` default (4) and the per-process PostgreSQL pool (`max: 4` clients). Raising those limits inside one Render Free web service would hit Node event-loop/memory pressure from 50 concurrent WebSocket audio relays (plus 50 outbound Gemini Live connections) and Gemini free-tier quota limits before Neon compute capacity. Multi-instance scaling would also break the single-process rate-limit windows and in-memory settings notifications, so production scale requires shared admission controls, a larger or managed PgBouncer-backed pool, Redis/pub-sub for settings broadcasts, and horizontal API instances behind a WebSocket-capable load balancer.

## Measurement and limits

The prototype median was 1,208 ms across six synthetic turns. Final hosted latency needs its own measurement, including provider time, playback and cold starts. The current demo uses four concurrent calls by default.
