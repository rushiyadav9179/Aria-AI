# Aria AI

A multilingual Aura Skincare voice assistant for the Datastraw assessment. The React application streams voice through an Express WebSocket relay to Gemini Live. The validated Phase 0 experiment remains independently runnable in prototype/.

## Start on Windows

Use Node 22.22.3 and npm 10.9.8 or a compatible release. Run in PowerShell.

```powershell
Set-Location 'D:\04_Projects\aria-ai'
npm.cmd install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

Open [Aria](http://127.0.0.1:5173) and [API health](http://127.0.0.1:4000/api/health). Use the exact frontend origin to match CORS. Stop with Ctrl+C. After installation use npm.cmd run dev for subsequent launches. npm.cmd ci reproduces the root lockfile on clean checkouts. The isolated prototype requires a separate npm.cmd ci --prefix prototype on a fresh machine.

The page shows the result of a real health request. Refresh the connection to recheck, or retry after an error. Voice Agent opens a real session only after Start Call or Preview. Call History and Analytics remain placeholders. Use synthetic customer information. Confirm free quota before starting a session, including previews. There is no paid fallback.

## Environment

Keep the ignored root .env local. Do not overwrite an existing file. Shell variables override file values. Restart the processes after changes. The frontend reads public configuration at dev startup or build time.

| Variable          | Default or purpose                                                            |
| ----------------- | ----------------------------------------------------------------------------- |
| NODE_ENV          | development, test or production                                               |
| PORT              | 4000 on loopback                                                              |
| WEB_ORIGIN        | http://127.0.0.1:5173 without a trailing slash                                |
| GEMINI_API_KEY    | Server only. Optional for health and offline tests. Never add a VITE_ prefix. |
| GEMINI_LIVE_MODEL | gemini-3.1-flash-live-preview, selected at session setup                      |
| VITE_API_URL      | http://127.0.0.1:4000 without /api. Update with PORT.                         |

DATABASE_URL is a backend-only variable required for the database commands. It has no default.

The API uses these optional numeric limits from the same root file. VOICE_MAX_CONNECTIONS defaults to 4, VOICE_MAX_MESSAGE_BYTES to 4096, VOICE_MESSAGES_PER_SECOND to 120, VOICE_SESSION_SECONDS to 600 and VOICE_HEARTBEAT_SECONDS to 15. A microphone message must always contain exactly 640 bytes.

## PostgreSQL setup and verification

The Phase 3 database is Neon PostgreSQL on the Free plan in AWS Singapore. The candidate had reached the Supabase free-project limit. No Supabase account features, plugins or RLS helpers are used.

1. In Neon’s Connect dialog select the intended database and the pooled endpoint. Copy the unmasked URL into DATABASE_URL in the ignored root .env. Keep the TLS and channel binding options. Do not put the value in a command, a screenshot, a VITE_ variable or source control.
2. From the root run the commands below. The initial migration role must have database CREATE permission. Subsequent runs require access to the private aria schema. These commands are explicit. Normal application startup never runs them.
3. Verify that the second seed reports zeros. Run the integration checks only on an authorized development database. They create a uniquely named schema in a rollback-only transaction and confirm removal. They need permission to create schemas.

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

### Fictional orders for later testing

| Order   | Last four | Status     | Lines                    | Total |
| ------- | --------- | ---------- | ------------------------ | ----- |
| ORD-103 | 1177      | Processing | Cloud Cleanser + Dew Gel | ₹548  |
| ORD-104 | 0832      | Shipped    | Day Veil                 | ₹499  |
| ORD-105 | 5421      | Delivered  | 2 × Rose Mist            | ₹538  |
| ORD-106 | 6940      | Cancelled  | 2 × Cloud Cleanser       | ₹598  |

Keep leading zeros when entering verification digits. These are test records, not brand policies. Only ORD-103 is recognized by the current voice mock. No SQL-backed voice tool, cancellation workflow, settings editor or history UI is enabled. Calls do not automatically write to PostgreSQL.

## Phase 4 intelligence

One Gemini Live session uses the server-built prompt in apps/api/src/intelligence. All seven Aura rules come from section 5 of the assessment. See [policy coverage and dialogue checks](docs/REQUIREMENTS.md) and [security boundaries](docs/ARCHITECTURE.md). No extra inference, database query or audio buffer was added to the voice path.

Ask “Track my order ORD-103” followed by “1177”. Only the synthetic lookup is active. Incomplete transcripts or unsupported phrasing may require a retry. No cancellation, refund, transfer or replacement is executed. The table above shows Phase 3 fixtures and differs from the assessment data. Do not use those rows to evaluate the final order scenarios.

Existing tone controls remain live. Language, length and restricted custom instructions are server builder options only. The settings UI, persistence and full tool integration are pending. Use npm.cmd test for offline validation. Only try physical calls after checking free quota.

### Phase 4.2 voice verification

Automatic language selection is the default. To exercise a fixed manager preference for this process, set $env:ARIA_LANGUAGE = 'Hindi' in PowerShell before starting the API. English, Hinglish and auto are also valid. Return to auto before the multilingual tests. No manager UI or settings database read is required.

For a tracking lookup, say “Track my order”, then “ORD103”, then “Phone number is 1177.” If Aria is unsure what you need, repeat the tracking request. For uncertain prefixes, spell the complete ID again. A bare yes never confirms a guessed ID. No more than three lookup attempts are allowed per call. Only ORD-103 is active.

Start with $env:NODE_ENV = 'development' and npm.cmd run dev. In Technical diagnostics, read the Verification entries in order. Look for transcript arrival, detected intent, exact or ambiguous identification, missing evidence, state changes, lookup wait and outcome. These categorical messages omit caller text and credentials. The separate live transcript still contains customer speech. Use synthetic data only. See [Phase 4.2 retests](docs/REQUIREMENTS.md#phase-42-retest).

After about 15 seconds of inactivity the browser checks in once. Continuing silence for about 15 more seconds after the check-in triggers a farewell and automatic disconnect. Muting counts as silence. New speech interrupts the notice. These are implementation defaults. Notices use local system voices where available and always appear in the transcript. A suitable installed voice is needed for audible notices. No additional AI request is sent.

## Manual voice checks

Only run these checks with verified free quota. Use headphones in Chrome or Edge on the exact loopback URL above. The API connection badge checks HTTP health only. The voice indicator changes separately.

- [ ] Preview Kore and Aoede, then start a call. Grant microphone access and wait for Listening. Verify that the level meter moves. Permission denial should show a recoverable error.
- [ ] Ask about ₹498 and ₹499 shipping in English. Ask “डिलीवरी में कितने दिन लगते हैं?” and “Unopened product ka return kaise hoga?” Check both language and policy accuracy against docs/REQUIREMENTS.md.
- [ ] Speak over a reply. Confirm immediate silence from the prior turn and a clean response to the new question. Mute, speak, unmute and verify microphone recovery.
- [ ] Move speed between 0.7×, 1× and 1.3×. Check perceived pitch and pauses. Switch Friendly, Formal and Empathetic between turns. End the call before changing voice.
- [ ] Use only the test order ORD-103. Provide 1177 when asked and expect Processing. In a fresh session try 9999 and expect no order details. Review tool events in diagnostics.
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
