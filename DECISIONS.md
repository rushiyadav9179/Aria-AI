# Aria AI technical decisions

## Who uses this

- **Aura Skincare customers** open the public browser link, click **Start Call**, and speak naturally in English, Hindi, or Hinglish—no login required—to ask policy questions, track or cancel verified orders, or request a simulated human handoff.
- **Support managers** unlock `/manager` with a private access code to tune voice speed, tone, voice, language, reply length, and approved instructions, inspect redacted call history and analytics, and reset the six demo orders.

| Decision                                                | Alternative considered                                          | Consequence                                                                                                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One Gemini Live connection per call                     | Separate transcription, chat and synthesis requests             | Native turn-taking reduces round trips. Gemini availability, transcription quality and quota affect voice calls.                                                                                 |
| Require transcript evidence and an exact database match | Trust model-supplied tool arguments or autocorrect ORD prefixes | A proposed spelling needs assent. Cancellation additionally requires a verified Processing order, separate consent and a version-checked transaction. Typed entry shares the same attempt limit. |
| Use PostgreSQL for business state, audit and analytics  | Keep orders and call records only in process memory             | Transactions preserve cancellations across calls. SQL aggregates avoid extra AI requests. A cold database connection adds latency.                                                               |

## A corrected AI-generated mistake

An earlier generated response filter treated “your order” as evidence of a protected claim. It suppressed valid general delivery replies. The final implementation distinguishes policy questions, uses the documented policy when screening suppresses a valid answer, and generates protected outcomes from backend results. A multi-turn regression covers delivery after a verified product lookup and after failed verification.

## Bottleneck at 50 simultaneous calls

The default four-call admission limit rejects the fifth simultaneous call. Raising it would put up to 50 Live connections on one API process and make concurrent database operations queue for four pool clients. Which resource would saturate next requires a load test. Multiple API instances would also need shared admission controls and settings notifications.

## Measurement and limits

The prototype median was 1,208 ms across six synthetic turns. Final hosted latency needs its own measurement, including provider time, playback and cold starts.
