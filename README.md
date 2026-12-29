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

## Phase 5 tools

The API verifies caller speech and Zod-validated tool fields against Neon. get_order_details returns verified order facts. cancel_order persists a cancellation only after an explicit cancellation request, verified Processing order, spoken order readback and a separate clear yes. A confirmed cancellation is durable. Reseeding preserves it. Use an isolated database for a positive physical cancellation test.

transfer_to_human records a simulated handoff and displays the reason, summary and available verified identity. No representative is contacted. Technical diagnostics show tool outcomes and timing. Tool calls use a transaction and a sanitized session audit. Ordinary policy replies and previews do not query PostgreSQL. A database error cannot fall back to mock orders.

See [architecture](docs/ARCHITECTURE.md#phase-5-live-tools), [physical tests](docs/REQUIREMENTS.md#phase-5-physical-tests) and [measured results](docs/IMPLEMENTATION_PROGRESS.md#phase-5-validation). Phase 4.2 passed 6 of 10 physical scenarios. Audio corrections are deferred to Phase 4.3.

Existing tone controls remain live. Language, length and restricted custom instructions are server builder options only. The manager UI, saved preferences and persistent call history are pending. Use npm.cmd test for offline validation. Only try physical calls after checking free quota.

### Phase 4.2 voice verification

Automatic language selection is the default. To exercise a fixed manager preference for this process, set $env:ARIA_LANGUAGE = 'Hindi' in PowerShell before starting the API. English, Hinglish and auto are also valid. Return to auto before the multilingual tests. No manager UI or settings database read is required.

For a tracking lookup, say “Track my order”, then “ORD103”, then “Phone number is 1177.” If Aria is unsure what you need, repeat the tracking request. For uncertain prefixes, spell the complete ID again. A bare yes never confirms a guessed ID. No more than three lookup attempts are allowed per call. All six official IDs are supported.

Start with $env:NODE_ENV = 'development' and npm.cmd run dev. In Technical diagnostics, read the Verification entries in order. Look for transcript arrival, detected intent, exact or ambiguous identification, missing evidence, state changes, lookup wait and outcome. These categorical messages omit caller text and credentials. The separate live transcript still contains customer speech. Use synthetic data only. See [Phase 4.2 retests](docs/REQUIREMENTS.md#phase-42-retest).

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
