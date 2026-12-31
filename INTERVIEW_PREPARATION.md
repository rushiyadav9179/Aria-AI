# Interview preparation

**Walk through one call.** React requests the microphone and the worklet sends 20 ms PCM frames. Express checks the browser origin and host, limits connections and opens Gemini Live. The browser plays returned audio, shows transcripts and measures the local speech endpoint against playback onset.

**How does Aria remember a customer?** Each call has separate evidence, verified identity and an eleven-message rolling window. The adapter sends silent updates for state changes and messages Gemini missed. A changed credential revokes the grant. Two minutes idle or five minutes total require re-verification. Call close clears memory.

**Why can’t “yes” cancel the wrong order?** Confirming a corrected ID only permits lookup. The backend requires a Processing order, an order-specific cancellation readback and an explicit affirmative for that challenge within 30 seconds. The transaction checks the stored identity and row version. Verify persistence by tracking again in a new call.

**What happens if Gemini mishears someone?** ORT103 can prompt a spelling check. Digits stay server-side. A typed fallback enters the same verification flow. Failed checks return no protected status. A customer can still ask about policy or request a simulated handoff.

**How do manager controls work?** PostgreSQL stores global preferences. Tone and speed can change during a call. Voice changes require a new session. A customer language choice applies to one call. Resetting demo orders is a separate confirmed transaction that preserves settings and history.

**How are reports calculated?** History stores redacted text, timings and tool outcomes. Local deterministic analysis estimates intent and sentiment. SQL aggregates produce UTC daily volume and distributions. Resolution uses ended calls with known outcomes. Read the denominator before interpreting a dash or comparing rates.

**What performance can you defend?** The prototype measured a 1,208 ms median across six synthetic turns. A separate isolated database run observed 384–400 ms lookups. Neither measures the final hosted user experience. Show a fresh endpoint-to-playback observation in diagnostics and explain whether it includes a cold start or local synthesis.

**What would break at larger scale?** Active calls, throttles and settings notifications belong to one process. Free hosting can sleep. Real customer use needs stronger authentication than four digits, per-user authorization, retention controls, distributed limits and multi-instance coordination.
