# Aria AI

A multilingual Aura Skincare voice assistant for the Datastraw assessment. The React application streams voice through an Express WebSocket relay to Gemini Live. The validated Phase 0 experiment remains independently runnable in prototype/.

## Evaluator tour

Open `/` to call Aura Skincare in English, Hindi or Hinglish. Track the synthetic order ORD-103 with phone suffix 1177, ask which products it contains and switch to cancellation. The backend checks the order again and waits for separate consent. Ask for a human to create a simulated handoff card. Open `/manager` with the privately supplied access code to change voice settings, review history and analytics, or restore the six demonstration orders.

```mermaid
flowchart LR
  Browser["React + Web Audio"] <-->|"PCM / events over WSS"| API["Express voice relay"]
  API <-->|"Gemini Live session"| Gemini
  API <-->|"Parameterized SQL and transactions"| Neon["Neon PostgreSQL"]
  Manager["React manager portal"] <-->|"HTTPS + manager code"| API
```

Use the [hosting runbook](docs/DEPLOYMENT.md), [technical decisions](DECISIONS.md), [interview notes](INTERVIEW_PREPARATION.md) and [submission checklist and demo script](docs/SUBMISSION.md).

## Performance evidence

The reference prototype measured six synthetic speech turns at 1,103–1,496 ms, median 1,208 ms. An isolated PostgreSQL run measured successful lookups at 384–400 ms and a sequential cancellation at 491 ms. These measurements cover different paths. The final hosted speech-end-to-audible-playback target is below 2,000 ms and awaits physical acceptance. The final release presents committed lookup, mismatch, cancellation and handoff replies immediately. General Gemini PCM waits for completed captions. Protected replies use an installed local voice or visible text.

## Start on Windows

Use Node 22.22.3 and npm 10.9.8 or a compatible release. Run in PowerShell.

```powershell
Set-Location 'D:\04_Projects\aria-ai'
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

Open [Aria](http://127.0.0.1:5173) and [API health](http://127.0.0.1:4000/api/health). Use the exact frontend origin to match CORS. Stop with Ctrl+C. After installation use npm.cmd run dev for subsequent launches. npm.cmd ci reproduces the root lockfile on clean checkouts. The isolated prototype requires a separate npm.cmd ci --prefix prototype on a fresh machine.

The page shows the result of a real health request. Refresh the connection to recheck, or retry after an error. Voice Agent opens a real session only after Start Call or Preview. Call History and Analytics use saved call records. Use synthetic customer information. Confirm free quota before starting a session, including previews. There is no paid fallback.

## Environment

Keep the ignored root .env local. Do not overwrite an existing file. Shell variables override file values. Restart the processes after changes. The frontend reads public configuration at dev startup or build time.

| Variable          | Default or purpose                                                            |
| ----------------- | ----------------------------------------------------------------------------- |
| PUBLIC_API_ORIGIN | Exact HTTPS backend origin for hosted mode. Leave unset on localhost.         |
| NODE_ENV          | development, test or production                                               |
| PORT              | 4000 on loopback                                                              |
| WEB_ORIGIN        | http://127.0.0.1:5173 without a trailing slash                                |
| GEMINI_API_KEY    | Server only. Optional for health and offline tests. Never add a VITE_ prefix. |
| GEMINI_LIVE_MODEL | gemini-3.1-flash-live-preview, selected at session setup                      |
| VITE_API_URL      | http://127.0.0.1:4000 without /api. Update with PORT.                         |

DATABASE_URL is a backend-only variable required for database commands, settings and call setup. It has no default.

The API uses these optional numeric limits from the same root file. VOICE_MAX_CONNECTIONS defaults to 4, VOICE_MAX_MESSAGE_BYTES to 4096, VOICE_MESSAGES_PER_SECOND to 120, VOICE_SESSION_SECONDS to 600 and VOICE_HEARTBEAT_SECONDS to 15. A microphone message must always contain exactly 640 bytes.

## PostgreSQL setup and verification

The Phase 3 database is Neon PostgreSQL on the Free plan in AWS Singapore. The candidate had reached the Supabase free-project limit. No Supabase account features, plugins or RLS helpers are used.

1. In Neon’s Connect dialog select the intended database and the pooled endpoint. Copy the unmasked URL into DATABASE_URL in the ignored root .env. Keep the TLS and channel binding options. Do not put the value in a command, a screenshot, a VITE_ variable or source control.
2. From the root run the commands below. The initial migration role must have database CREATE permission. Subsequent runs require access to the private aria schema. These commands are explicit. Normal application startup never runs them.
3. Verify that the second seed reports zeros. Run the integration checks only on an authorized development database. The first suite rolls back. The concurrency suite commits only in a separate, uniquely named schema, then drops that schema and verifies removal. Both need schema creation privileges.

```powershell
Set-Location 'D:\04_Projects\aria-ai'
npm.cmd install
npm.cmd run db:check
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run db:seed
npm.cmd run db:test
```

The pool is lazy. A missing or malformed connection string fails database operations without taking down local voice development. The health endpoint reports HTTP service health only. An idle Neon compute may take time to resume. Connection acquisition retries one transient failure. If authentication fails, check the unmasked URL locally. After a timeout, verify the current state before retrying writes. Free usage is finite. Check the Neon console before extended testing and do not enable billing.

### Official synthetic orders

These are the initial section 5 assessment fixtures. Each listed item is one order line at its full value. Keep suffixes as strings. Actual statuses may change.

| Order   | Last four | Status           | Item                        | Value  | Payment |
| ------- | --------- | ---------------- | --------------------------- | ------ | ------- |
| ORD-101 | 4321      | Out for Delivery | Vitamin C Serum (30ml)      | ₹699   | Prepaid |
| ORD-102 | 8890      | Delivered        | Hydrating Sunscreen SPF 50  | ₹499   | Prepaid |
| ORD-103 | 1177      | Processing       | Green Tea Face Wash + Toner | ₹850   | COD     |
| ORD-104 | 5602      | Delivered        | Night Repair Cream          | ₹1,250 | Prepaid |
| ORD-105 | 7345      | Shipped          | Skincare Gift Box           | ₹2,799 | Prepaid |
| ORD-106 | 2468      | Delivered        | Rose Toner (glass bottle)   | ₹450   | COD     |

## Order tools

The API verifies caller speech and Zod-validated tool fields against Neon. get_order_details returns verified order facts. cancel_order persists a cancellation only after an explicit cancellation request, verified Processing order, spoken order readback and a separate clear yes. A confirmed cancellation is durable. Reseeding preserves it. Use an isolated database for a positive physical cancellation test.

transfer_to_human records a simulated handoff and displays the reason, summary and available verified identity. No representative is contacted. Technical diagnostics show tool outcomes and timing. Tool calls use a transaction and a sanitized session audit. Call setup reads preferences once. Ordinary policy replies and previews do not query PostgreSQL. A database error cannot fall back to mock orders.

See [architecture](docs/ARCHITECTURE.md#phase-5-live-tools), [physical tests](docs/REQUIREMENTS.md#phase-5-physical-tests) and [measured results](docs/IMPLEMENTATION_PROGRESS.md#phase-5-validation). Phase 4.2 passed 6 of 10 physical scenarios. Audio corrections are deferred to Phase 4.3.

## Manager settings

Open `/` to talk to Aria. Choose Manager portal (`/manager`) for voice settings, `/manager/history` for call records or `/manager/analytics` for statistics. Vite supports direct links and refresh. Other static hosts must serve `index.html` for these routes. The demo uses a single shared PostgreSQL row. Use the exact local origin above. Set MANAGER_ACCESS_CODE in the ignored root .env before starting the API. Choose a private random code of 8–128 printable ASCII characters without spaces. Never use a VITE_ variable for this. Missing or empty configuration leaves the manager locked. Customers can still call without a code. Unlock once per tab and use Lock manager after the demo. Reloading also clears access. Hosted assessment demos require the HTTPS configuration in docs/DEPLOYMENT.md. On a fresh empty database run npm.cmd run db:migrate and npm.cmd run db:seed once before calling.

| Control             | Default     | Options and timing                                                     |
| ------------------- | ----------- | ---------------------------------------------------------------------- |
| Speed               | 1.0×        | 0.7–1.3× in the current audio queue                                    |
| Tone                | Friendly    | Friendly, Formal or Empathetic. A style request targets the next reply |
| Voice               | Kore        | Kore or Aoede, next call                                               |
| Language            | Auto-detect | Auto-detect, English, Hindi or Hinglish, next call                     |
| Reply length        | Short       | Short or Detailed, next call                                           |
| Custom instructions | Empty       | Up to 2,000 characters, next call                                      |

Call language on the customer page applies to one call and then resets. Use brand default reads the saved manager preference at connection time. Auto-detect explicitly enables language matching. Call history shows the effective setting under At start and reports transcript language separately.

Try speed or tone during a call. Save settings commits the changes and shares the live pair with active calls on this API. Save or reload edits before starting another call. If another tab saved first, reload the saved version before editing. Reset to defaults immediately saves just the voice controls. Reloading discards local edits. Use the same tab and portal links to keep a call running while adjusting speed and tone. Back and Forward also preserve the session. A full reload disconnects it. Reset demo data requires confirmation and restores the six original assessment orders, including item details and verification digits. It preserves call records, tool logs and manager settings. Finish active calls first. If a transaction is busy, wait for it to finish before trying again. If the result is uncertain, verify the order before repeating the operation.

Use one supported directive per line. Try “Keep responses polite and avoid technical terminology”, “Avoid jargon”, “Use simple words” or one explicit manager offer such as “Offer: 10% off orders above ₹999”. This is an example, not an active promotion. Arbitrary instructions are rejected, including policy changes. Never enter personal data or credentials.

Preview uses a short Gemini Live session without microphone input or tools and consumes provider quota. Stop with Stop voice sample or Stop preview. Completed samples are reused in this page's memory by voice until refresh. Finish a call before previewing. Confirm free quota first. The audio worklet uses waveform overlap to limit pitch changes. Physical intelligibility and tone compliance still need testing. See docs/ARCHITECTURE.md for API details.

### Voice verification

Automatic language selection is the default. Save Hindi under Language, then start a new call. Save Auto-detect before multilingual tests. The saved preference takes precedence over ARIA_LANGUAGE in production calls.

For a tracking lookup, say “Track my order”, then “ORD103”, then “Phone number is 1177.” If Aria is unsure what you need, repeat the tracking request. For ORT, OID or RD with clear digits, Aria can ask “Did you mean ORD-103?” Confirm only if the full ID is right. Say “Yes” after the exact question or use the matching on-screen button. Say “No” for a different ID and supply the correct details. Confirmation triggers exact verification and never approves a cancellation. Three complete verification attempts are allowed per call, shared by voice and typed entry. Incomplete clarifications cannot read an order.

During a call, open **Trouble speaking?** to type the full ORD-prefixed ID (ORD103 or ORD-103) and four digits or request a simulated handoff. Select Request cancellation before verification if needed. After Aria repeats the correct order, answer clearly or use the matching Yes or No control within 30 seconds. If Aria does not repeat the order, do not assume a cancellation. Verify the status again in a new call. Use Technical diagnostics for sanitized verification state, timing and tool outcomes. Never share raw transcripts or recordings containing personal data. All six official IDs are supported.

For a physical verification trace, use synthetic ORD-103/1177 only. In PowerShell, set `$env:NODE_ENV = 'development'` and run `npm.cmd run dev`; open the local app, start a call, and expand **Technical diagnostics** before speaking. Read the `Verification` entries in order and capture only those diagnostic lines. They include turn sequence/correlation, final or interim state and digit count, evidence acceptance, verification transitions, order-presence booleans, reset/interrupt reasons, action and executor decisions, actual verified-order query result, tool outcome, reply source, and available timing. A mocked or denied operation explicitly says the repository query was not executed. Do not copy the Live transcript, raw audio, `.env`, or credentials into notes or screenshots. Retest after a deadline, split transcription, and interruption; report what the microphone actually produced separately from the sanitized trace. See [Phase 4.2 retests](docs/REQUIREMENTS.md#phase-42-retest).

After about 15 seconds of inactivity the browser checks in once. Continuing silence for about 15 more seconds after the check-in triggers a farewell and automatic disconnect. Muting counts as silence. New speech interrupts the notice. These are implementation defaults. Notices use local system voices where available and always appear in the transcript. A suitable installed voice is needed for audible notices. No additional AI request is sent.

## Manual voice checks

Only run these checks with verified free quota. Use headphones in Chrome or Edge on the exact loopback URL above. The API connection badge checks HTTP health only. The voice indicator changes separately.

- [ ] Preview Kore and Aoede, then start a call. Grant microphone access and wait for Listening. Verify that the level meter moves. Permission denial should show a recoverable error.
- [ ] Ask about ₹498 and ₹499 shipping in English. Ask “डिलीवरी में कितने दिन लगते हैं?” and “Unopened product ka return kaise hoga?” Check both language and policy accuracy against docs/REQUIREMENTS.md.
- [ ] Speak over a reply. Confirm immediate silence from the prior turn and a clean response to the new question. Mute, speak, unmute and verify microphone recovery.
- [ ] Move speed between 0.7×, 1× and 1.3×. Check perceived pitch and pauses. Switch Friendly, Formal and Empathetic between turns. End the call before changing voice.
- [ ] For the first check use ORD-103. Provide 1177 when asked and expect Processing unless already cancelled. In a fresh session try 9999 and expect no order details. Review tool events in diagnostics.
- [ ] Compare live transcripts with spoken words. Record all turn latencies, frame gaps, clipping and backlog. Test consecutive turns and retain slow and unmeasured turns in the notes. The target is below 2,000 ms.
- [ ] End during playback, reconnect, then navigate away while connected. Check that playback stops and the browser releases microphone access.

## Workspaces

| Location        | Purpose                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| apps/web        | @aria/web uses React, TypeScript, Vite, Tailwind and Lucide                                                                      |
| apps/api        | @aria/api uses Express, Zod, Helmet, CORS and pg. ws and the Gemini SDK handle live audio.                                       |
| packages/shared | @aria/shared publishes local ESM and TypeScript declarations for both apps                                                       |
| prototype       | Separate voice reference and lockfile. See [its instructions](prototype/README.md).                                              |
| docs            | [Architecture](docs/ARCHITECTURE.md), [requirements](docs/REQUIREMENTS.md) and [phase progress](docs/IMPLEMENTATION_PROGRESS.md) |

## Commands from the root

| npm.cmd command               | Effect                                                         |
| ----------------------------- | -------------------------------------------------------------- |
| run dev                       | Build shared once, then watch all three workspaces             |
| run typecheck                 | Check production and test TypeScript                           |
| run lint                      | ESLint on apps and shared                                      |
| run format:check / run format | Check or apply Prettier without touching the prototype         |
| test                          | Offline Vitest suites with Supertest and React Testing Library |
| run test:prototype            | Offline Node tests for the preserved prototype                 |
| run build                     | Build shared, API and web into each workspace's dist directory |
| start                         | Start the compiled API after a build                           |
| run preview -w @aria/web      | Preview the production frontend locally in a second terminal   |

To start a single app, run npm.cmd run build:shared first, then npm.cmd run dev -w @aria/api or npm.cmd run dev -w @aria/web. Use the root commands for coordinated development. Do not run the prototype probe or benchmark as part of routine testing because those contact Gemini.

## Call History

Run npm.cmd run db:migrate on the configured database before using voice calls. Migration 004 is required. Use npm.cmd run db:check and npm.cmd run dev from the project root. In the local web app use synthetic customer information only. Confirm your free allowance before using Gemini.

1. Start a voice call and finish with End Call. Select View call record or open Call History. Previews do not create records.
2. Refresh after a moment if the call is still active or the summary is pending. History is stored in PostgreSQL and survives a refresh or restart.
3. Search by call ID, intent or summary. Apply filters for UTC date, language, sentiment, intent or outcome. Times on the page use the browser's local time. Open a call to inspect relative timestamps, initial preferences, verification, analysis and tool events.
4. Expand Execution details for sanitized inputs, errors and the correlation ID. Escalations are simulated.

No recording of microphone or playback audio is saved. History masks detected credentials and number words, which can also hide harmless details. The live transcript still displays provider text. Free speech can contain personal data that escapes automatic redaction. Avoid sensitive information in calls and searches. Records remain until an authorized retention process removes them. There is no deletion endpoint.

History uses the same manager code, host and origin checks as settings. Use synthetic data only. A customer production service would also need individual identities, tenant isolation and a retention policy. Analysis runs locally after calls and adds zero Gemini requests. The language, intent and sentiment labels are estimates. See docs/ARCHITECTURE.md for contracts and limitations.

## Manager analytics

Option A (Manager Dashboard) was selected so support managers and founders can monitor total calls handled, resolution share, top customer reasons, and calls needing follow-up from one real PostgreSQL view. It reuses existing call records and deterministic analysis with zero extra AI requests or paid tooling.

Open Analytics, choose Today, Last 7 days (default), Last 30 days or All time, then use Refresh for new records. Dates use UTC call starts including today. Daily bars include days with zero calls and scroll horizontally for longer ranges. Follow-up counts flag unresolved, escalated, error and failed-verification outcomes for review in Call History. A dash indicates no eligible observations. No Gemini requests or additional infrastructure are required. See docs/ARCHITECTURE.md for the rate definitions.
