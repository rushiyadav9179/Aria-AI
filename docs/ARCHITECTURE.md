# Aria application architecture

```mermaid
flowchart LR
  Browser["React shell on 5173"] -->|"GET /api/health"| API["Express API on 4000"]
  Browser <-->|"WebSocket /ws/voice · binary PCM and JSON"| API
  API <-->|"Gemini SDK v1beta"| Gemini
  Shared["Shared TypeScript and Zod contracts"] --> Browser
  Shared --> API
  Env["Ignored root .env"] -->|"Server configuration"| API
  Env -->|"VITE_API_URL only"| Vite["Vite"]
  Vite --> Browser
  subgraph Reference["Phase 0 reference only"]
    Mic["Prototype browser"] <-->|"PCM and events"| Relay["Prototype relay on 3013"]
    Relay <-->|"Gemini Live"| Gemini["Provider"]
  end
```

## Boundaries

The production workspace graph starts with @aria/shared. Its ESM JavaScript and declarations compile into dist before consumers run. The root dev command watches shared, API and web together. The API compiles with NodeNext. Vite compiles the React client and Tailwind CSS. There is one production lockfile. The isolated prototype has its own dependency tree for Express and ws and resolves the pinned Gemini SDK from the root.

The API binds to loopback, validates server configuration with Zod and reads the root environment relative to the module in source and compiled form. Vite resolves its environment directory from its config file. Use only the public API base URL in browser code. Helmet sets response headers. CORS authorizes one configured browser origin and provides no authentication. Request logs include method, route template, status and duration. User paths, query strings, headers and bodies are omitted.

The web shell checks health on mount and manual refresh. Requests time out after five seconds and are aborted on unmount. Success requires an HTTP success and a valid shared health payload. The badge indicates the latest check only. This endpoint makes no Gemini request and cannot certify microphone, provider or quota availability.

## Migration from the prototype

| Source                         | Reusable behavior                                                                                                                         | Destination            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| prototype/public/audio.js      | Mono capture, continuous 64-tap resampling, PCM16 little-endian, 320 samples per 20 ms, 24 kHz playback, speed adjustment and queue reset | Web AudioWorklet       |
| prototype/public/app.js        | Permissions, frame flow, echo control, interruption detection, latency and clock diagnostics, cleanup                                     | Web session controller |
| prototype/public/transcript.js | Interim and incremental transcription assembly                                                                                            | Web transcript state   |
| prototype/server.js            | Origin checks, binary relay, backpressure, monotonic timing and cleanup                                                                   | API WebSocket handler  |
| prototype/live.js              | v1beta setup, VAD, language and tone prompts, voice selection, tool dispatch and safe provider errors                                     | API provider adapter   |
| prototype/test.js and bench.js | Offline regression cases and optional quota-consuming synthetic benchmark                                                                 | Migration validation   |

## Wire protocol

The API attaches a noServer ws hub to the same HTTP server as Express. Only /ws/voice with the exact WEB_ORIGIN and available capacity can upgrade. Each connection owns one provider, one bounded timestamp ring and its own timers. The default server URL is ws://127.0.0.1:4000/ws/voice. The client derives ws or wss from VITE_API_URL.

Zod validates control and event envelopes in packages/shared. No PCM is encoded as JSON between web and API.

| Direction | Message                    | Contract                                                                                                                                      |
| --------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Client    | start                      | voice, tone and boolean preview, once per socket. No client-supplied model or credential.                                                     |
| Client    | tone                       | Requests a style change with a non-final Gemini context instruction. The next answer may vary.                                                |
| Client    | endpoint                   | 1-based frame number of the last active input. Used for timing only.                                                                          |
| Client    | end                        | Close the provider and socket.                                                                                                                |
| Server    | status                     | Reports connection and initial or terminal call state. Local audio events drive Listening, Thinking and Speaking.                             |
| Server    | transcript                 | speaker, text and partial. Interim text replaces a draft. Committed text is assembled per speaker and turn.                                   |
| Server    | first                      | Milliseconds from relay receipt of the endpoint frame to the first provider audio chunk, or null. Includes network, detection and generation. |
| Server    | interrupt, generated, done | Clear playback, flush the generation tail and finish a turn respectively.                                                                     |
| Server    | tool, notice, error        | Verification result, session notice or sanitized terminal failure. Verified views include order status or a simulated handoff.                |
| Both      | Binary                     | Client sends 640 bytes every 20 ms. Server forwards PCM16 mono at 24 kHz in provider-sized chunks. Only the SDK boundary uses base64.         |

## Lifecycle and timing

Start Call resumes browser audio in a user gesture, requests mono capture with echo cancellation, noise suppression and automatic gain, then opens a socket. Preview bypasses microphone access and requests a short sample. The server waits for both SDK connection and setup acknowledgement before accepting audio. It requests automatic VAD with 120 ms prefix and 400 ms silence. Track disablement plus zeroing outgoing PCM protects mute even with queued frames.

The original worklet remains a standalone browser JavaScript module. TypeScript owns the browser and provider adapters. Integer phase and a 64-tap low-pass filter retain sample continuity. Input PCM is signed little-endian. Playback at 1× bypasses stretching. Other speeds use waveform-similarity overlap-add. The worklet caps queued input at 30 seconds. Local detection uses three active frames and 15 quiet frames. Local speech and Gemini interruption invalidate queued audio by generation. Microphone upload continues while speaking.

The client uses performance.now and maps the output worklet clock through getOutputTimestamp when available. Total latency starts at the last active frame and ends at estimated playback of the first non-silent sample. Buffering starts at the first received PCM chunk. First text is relative to local speech onset. The relay uses its own monotonic clock. Do not sum overlapping metrics. Device buffers, background tabs and threshold errors affect timing. Unmatched endpoints remain unavailable.

No microphone recordings are persisted. Transcript data is in memory. Audio frames bypass React state and the meter updates via a ref. End, unmount, socket loss, provider failure and session limits release resources. The relay pings periodically, terminates stale peers and closes sessions on shutdown. Upload backlog over 16,000 bytes or relay backlog over 240,000 bytes ends the call. There is no automatic reconnect or paid fallback.

Customer calls require no login. Manager controls require a server-validated shared code. The API checks synthetic customer evidence per connection before database access. Hosted mode (`PUBLIC_API_ORIGIN`) replaces loopback restrictions with exact HTTPS origin/host checks and requires `NODE_ENV=production` and `MANAGER_ACCESS_CODE`.

## Phase 3 PostgreSQL boundary

Neon Free in AWS Singapore replaces the planned Supabase project because the free-project limit was reached. Only the API workspace imports pg. The production voice adapter uses this pool for live tool actions.

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--o{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : identifies
  CALL_RECORDS ||--o{ TRANSCRIPTS : orders
  CALL_RECORDS |o--o{ TOOL_EXECUTION_LOGS : records
  CUSTOMERS {
    text id PK
    text name
    text phone_last4
  }
  PRODUCTS {
    text id PK
    text name
    int price_paise
  }
  ORDERS {
    uuid id PK
    text order_id UK
    text customer_id FK
    text status
    int total_paise
    text payment
    text delivery_note
    boolean assessment_fixture
    timestamptz ordered_at
    timestamptz cancelled_at
  }
  ORDER_ITEMS {
    uuid order_ref PK,FK
    text product_id PK,FK
    int quantity
    int unit_price_paise
  }
  VOICE_SETTINGS {
    boolean singleton PK
    text voice
    numeric speed
    text tone
    text language
    text response_length
    text custom_instructions
  }
  CALL_RECORDS {
    uuid id PK
    timestamptz started_at
    timestamptz ended_at
    bigint duration_ms
    text status
    text language
    text sentiment
    text summary
    text outcome
    jsonb latency_metrics
  }
  TRANSCRIPTS {
    uuid id PK
    uuid call_id FK
    int sequence_no
    text speaker
    text content
  }
  TOOL_EXECUTION_LOGS {
    uuid session_id
    uuid correlation_id UK
    text outcome
    text error_category
    text handoff_reason
    uuid id PK
    uuid call_id FK
    text tool_name
    jsonb sanitized_arguments
    jsonb sanitized_result
    text status
    int duration_ms
  }
```

Prices and line snapshots are integer paise. Order IDs are unique public references distinct from internal UUIDs. The composite order-item primary key allows one line per product. Order totals are computed from seed line snapshots. Customer and product deletion is restricted while referenced. The settings table has one row for the current local application. A call's duration derives from timestamps. Transcript sequence is unique within a call. Deleting a call cascades to its transcript and tool rows. No retention policy or deletion endpoint is implemented.

### Transactions and migrations

Use transaction(async client => { const repo = repositories(client) ... }) in backend code. A checked-out client owns the transaction, including its local search path, statement and lock limits. This avoids reliance on persistent session state on a pooled endpoint. The application pool allows four clients per process, a 12-second acquisition timeout and 15-second idle expiry. Transient acquisition failures get one retry after 500 ms. In-flight writes are never replayed. A failed rollback discards the connection. API shutdown and CLI completion drain the pool.

The db:migrate command takes a transaction-scoped advisory lock and creates the private aria schema and schema_migrations ledger. Contiguous numbered SQL files under apps/api/migrations run in order, together with their tracking rows. Changed history fails closed using SHA-256 checksums normalized for Windows line endings. Add new migrations instead of editing applied ones. No automatic resets or drops occur. The first two migrations define business records and call storage. The third adds tool support.

The seed transaction takes the same advisory lock and locks the affected tables before examining old fixtures. Phase 5 describes the limited one-time replacement allowed for original demo rows.

### Access and failure handling

The connection URL stays in the backend. The pool pins remote TLS to verify-full, preserves the Neon channel_binding parameter and enables node-postgres channel binding when offered. Only loopback test connections may explicitly disable TLS. The private schema and tables revoke PUBLIC access. No roles, grants to other users or provider-specific policies are added. Use a separate least-privileged runtime role before exposing business operations beyond this local assessment.

SQL values are parameterized. The migration schema identifier is restricted to aria or a generated test name. Database errors are mapped to safe messages at command boundaries. No customer routes are registered. Verification requires an exact order and four-digit match and returns the same absence for mismatches. Sanitized JSON contains only boolean indicators for argument presence and verification. Neither raw payloads nor verification digits belong in logs. Transcript content and summaries can carry sensitive information. Recording them automatically requires a future approved privacy and retention design.

## Phase 4 intelligence boundary

At setup, voice/gemini.ts builds a single instruction for the selected Live voice. The existing SDK configuration retains automatic language detection. Session setup adds no second agent, classifier request, transcript rewrite, database fetch or response buffer.

1. Security and the seven mandatory rules in intelligence/policies.ts take precedence.
2. Verified business information and current backend results are the only source for order facts.
3. intelligence/prompt.ts supplies Aria’s identity, active conversation context, intent distinctions, clarification and language switching.
4. intelligence/preferences.ts validates settings with Zod. Auto follows the latest clear turn. English, Hindi or Hinglish can be fixed. The public contract exposes Short and Detailed. The older internal prompt builder retains balanced for compatibility. Existing tone changes use a non-final style note and cannot grant tool access.
5. Customer requests are last. Spoken “manager” messages have no settings channel.

The server builder accepts one directive per line. Supported forms include “Use simple words”, “Avoid jargon” and one numeric offer such as “Offer: 10% off orders above ₹999”. This is a syntax example only. Unknown lines invalidate the whole custom block. Only canonical wording and validated offer fields enter the prompt. There is no free-text passthrough. Production manager instructions come only from the validated PostgreSQL row.

### What code enforces

Each production connection owns a ToolSession and Verification instance. The original standalone mock now lives in test code. See Phase 5 below for the three available functions.

Speech recognition can be wrong or arrive after a tool request. Unsupported phrasing, explicitly unfinished transcripts, missing digits and ambiguity fail closed. An omitted finished flag relies on the available non-interim text. Last-four matching is demo verification only. A caller who knows the pair can impersonate its owner. Each voice connection has its own attempt counter. The relay also limits new connections per process. Captions can contain spoken identifiers. Use synthetic data only. The prompt guides refusals, language, farewells and policy wording. Streamed audio is not independently checked, so prompt adherence and resistance to spoken injection require live evaluation.

Only verified database results authorize protected output. Tool execution remains independent of model-generated claims.

### Voice observations

The browser previously cleared and logged playback again on provider interruption after local speech had already cleared it. It now clears only pending playback while still accepting the provider signal to resume new audio. The 300 ms local silence window can end after playback begins, leaving a stale endpoint for another turn. Ignore that late timestamp, reset stale metrics on onset and distinguish missing onset from early playback. Keep unmeasured values null.

The prior prompt did not explicitly handle repeated farewells, unclear input or returns tied to an ID. The new prompt addresses those cases. High provider start sensitivity, echo, noise, low speech levels and automatic recognition are possible contributors to unexpected language fragments and missing endpoints. No recordings establish a unique cause. Keep multilingual captions intact and compare microphones, speakers and headphones before retuning detection.

## Phase 4.1 timing and language

The [Live reference](https://ai.google.dev/api/live) specifies independent input transcription delivery. In the old adapter a tool call consumed evidence immediately. A valid pair failed in an offline replay when its transcript came later. The actual physical responses and timing were not recorded. There is no evidence of a disclosure.

The adapter allows one pending lookup with an absolute 1,200 ms cap. A finished matching-shaped pair can be evaluated immediately. Non-interim text without a finished flag is evaluated at the deadline. Explicitly unfinished or missing evidence fails closed. Cancel, interrupt and close clear waiting work. A completed turn rejects a pending lookup. Completed pairs never carry over. An incomplete tracking request can accept a follow-up within 30 seconds. Both current text and carry-over have an expiry. A completed attempt consumes its evidence. Multiple simultaneous calls are denied. No audio is held. These bounds are engineering choices and delayed or misrecognized speech may still require a retry.

intelligence/evidence.ts handles spoken letters, digit words, Devanagari, punctuation and selected hundreds forms as strings. The whitelist applies only to lookup authorization. Caller evidence must match both normalized string arguments and the synthetic fixture. Arbitrary paraphrases, numeric JSON and uncertain prefixes fail closed. This cannot establish identity or prevent a model from repeating information already in its context.

The saved language supplies the prompt preference and is reported on connected status when fixed. ARIA_LANGUAGE remains a fallback for the standalone adapter. Automatic input transcription stays enabled for all preferences. Answer language follows sentence grammar, with a Hindi business-day glossary. The prompt asks for intent clarification on incomplete speech. Existing echo cancellation, noise suppression, gain controls, provider VAD and local thresholds remain unchanged. There is no acoustic evidence to justify tuning them.

The browser owns the idle cycle. The one-second call clock checks a 15-second deadline outside previews, active microphone speech and queued playback. Fresh activity interrupts and resets notices. After the check-in, allow 15 seconds for a reply. Fixed notices use local synthesis only and always appear as transcript lines. Auto notice language uses a script heuristic, so romanized Hindi may select English. A four-second text farewell or speech completion ends the call. Watchdogs bound stalled synthesis. No local voice guarantees the same sound as Gemini. The existing hard session cap still applies independently.

## Phase 4.2 verification

The following supersedes the Phase 4.1 lookup timing and retry rules. The browser renders captions independently. Gemini input transcription events reach a per-connection Verification instance. Interim captions can indicate progress but never provide evidence. The server merges non-interim fragments, accepts cumulative prefixes and separates completed sentences. The 512-character bound and 30-second expiry remain. Cancellation, interruption and disconnect discard pending work.

| State                | Meaning                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------- |
| intent_unknown       | Require a clear tracking request. Distinguish general questions, returns, refunds and cancellations.       |
| awaiting_order       | Keep tracking intent while waiting for an exact order identifier.                                          |
| clarify_identifier   | For ORT, OID or RD, confirm the proposed ORD identifier before lookup. For PORD ask for the full spelling. |
| awaiting_suffix      | Hold the exact order for the next caller turn.                                                             |
| verification_pending | Compare both supplied strings against caller evidence, then check the synthetic pair.                      |
| verified             | One successful result. Discard credentials. New speech invalidates this state.                             |
| verification_failed  | No protected output. A failed match can retain the tracking intent only for a fresh pair.                  |

An incomplete lookup may retain a single unambiguous field. ORT, OID and RD with one clear numeric portion produce a proposal only. The pending identifier and previously supplied digits stay in the current call's 30-second evidence window. Only a final affirmative answer to an exact matching ID question or a one-use on-screen ID confirmation accepts that proposal. A rejection, interruption, expiry or unrelated answer clears it. A separate cancellation challenge is still required. PORD and missing or conflicting numbers require restatement. If no tracking intent was captured, ask what help is needed first. Unrelated input invalidates prior context. The three-attempt budget counts complete evidence pairs, including mismatched tool arguments. Clarifications cannot reach an order query. A completed pair without a tool request is discarded at turn end. A tool result consumes the turn once. A subsequent turnComplete cannot erase a retry.

A pending tool request resolves immediately on complete finalized evidence. Otherwise it gets up to 1,000 ms for missing or explicitly partial input and a 450 ms quiet interval for non-interim text, refreshed by incoming transcription progress, with an absolute 1,200 ms cap. These are engineering bounds. A first event after the quiet deadline still needs a retry. At timeout unflagged non-interim text is checked strictly. Explicitly unfinished input cannot authorize a lookup. No delay is added to non-tool turns.

Incomplete evidence produces verified false, no status and a fixed next code indicating intent clarification, ID restatement, a missing field or repetition. A mismatch has a generic failure, with no field hints. Development notices travel on the existing socket only. Times are relative to session setup, first evidence or lookup request as labelled. No new transcript storage or credential logging. Spoken replies remain model-generated. The gate can prevent a lookup but cannot force the wording of already streamed audio or erase prior speech from the model context.

## Phase 5 live tools

The official assessment specifies the functions and their behavior. The following JSON shapes are local choices. Gemini Live 3.12.0 SDK declarations in intelligence/executor.ts are disabled for previews. A separate ToolSession exists per connection. The adapter preserves the provider function name and ID in responses. Strict Zod objects reject unknown fields. No client control can call tools directly.

| Function          | Arguments                                       | Contract                                                                                                                                                                                                                                                                                                      |
| ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| get_order_details | order_id and phone_digits as strings            | Caller evidence must normalize to the same order and four digits. For tracking, lookup_success returns status, item names and quantities, prices and total in paise, payment and the assessment note. No phone, customer name, internal IDs or grant reaches the model.                                       |
| cancel_order      | order_id as a string                            | Requires a pending verified cancellation and the next eligible yes. Never accepts a model confirmation flag. Only cancelled indicates a new committed change.                                                                                                                                                 |
| transfer_to_human | reason equal to damaged, requested or uncovered | Caller evidence must support the category. Record one simulated handoff per session. A fixed summary and reason go to the screen. Attach customer and order only after an immediately relevant verified lookup, a compatible follow-up and another database check. Otherwise display unverified placeholders. |

### Authorization and failure handling

The Phase 4.2 evidence gate handles tracking and explicit cancellation preparation. The caller may supply credentials over several turns. Three attempts and a 30-second lifetime bound the evidence. Missing details yield verification_incomplete and a fixed next step. Invalid schema yields invalid_arguments. Unknown orders and wrong suffixes yield the same verification_failed. Model arguments never fill gaps in caller evidence.

For a cancellation request, get_order_details checks current status. Only Processing yields confirmation_required. The session stores the exact verified pair, internal record reference and PostgreSQL row version in memory. The assistant must ask the order-specific cancellation question. The adapter checks its output transcription against constrained English, Hindi or Hinglish readbacks and the exact normalized ID. An unambiguous final spoken answer or explicit on-screen consent tied to a single-use readback token is required within 30 seconds. The initial request, interim text, unspecified finality, a different order, added credentials, extra claims, an interruption or an unrelated turn cannot confirm. This tests transcript evidence. It cannot prove the caller actually heard the readback.

The executor consumes consent once. A verified query locks the order for update and customer for share, rechecks both credentials, status, internal reference and row version and conditionally updates only Processing. Concurrent losers see already_cancelled or cancellation_not_allowed. A changed version requires fresh verification. Cancelled rows cannot be reopened by the repository. No lock spans a conversation. The audit and mutation commit together. Interruption detected before commit can roll back pending work. After commit begins the result may be uncertain. Recheck status before taking further action.

Provider ID repeats, concurrent or bundled calls cannot execute multiple actions from one turn. Repeated IDs return duplicate without replaying protected output. Unsupported names are blocked. The adapter returns structured failures for interrupted, temporary_failure or unexpected_error. Acquisition alone can retry once. No uncertain writes are replayed. The browser receives a typed tool event with execution duration and the appropriate verified view. Model speech remains probabilistic.

### Reconciliation and audit

003_live_tools.sql extends status, payment and delivery data. Unknown order timestamps are nullable. The six synthetic notes are relative to the assessment scenario and do not advance with wall time. The combined wash and toner is a single line because there is only one specified value. Original 001 and 002 checksums remain intact.

The seed inserts missing fixtures and replaces only exact original demo fingerprints, checking original timestamps, status, customer association, suffix, totals, product names, quantities and prices. Legacy order UUIDs survive. Original standalone catalog and customer rows remain untouched. A changed legacy row or key collision aborts the transaction for review. The assessment_fixture flag prevents future seeds from overwriting runtime changes. No startup migration, reset, or public write route exists.

Tool execution uses the existing private log table. Legacy call-linked logs retain their foreign key. Session-linked rows require a server session UUID, unique execution correlation UUID and outcome. There are no placeholder call records. Logs record tool, timestamp, status, execution time through the business operation, sanitized presence and verification booleans, outcome, error category and optional simulated reason. Phase 5 session-only logs store no provider argument payload, phone suffix, raw transcript, name or order ID. Phase 7 adds verified references only for linked calls. The summary is derived from the recorded reason. Full latency including audit and commit appears in diagnostics. A database outage can prevent durable logging. A sanitized warning includes session and correlation IDs. Replays rejected before execution do not create another business audit row.

The pool uses transaction-local timeouts and a validated schema path in one setup round trip. Integration tests use rollback for ordinary checks. A separate generated schema permits real transaction commits on independent connections, then is removed and checked in finally. Performance observations are in IMPLEMENTATION_PROGRESS.md.

## Phase 6 manager controls

The shared Zod contract supplies validation and the defaults used by React, prompt construction, seeding and reset. The original assessment specifies supported choices and timing. The application chose the defaults in README. PostgreSQL retains the existing singleton. The repository maps brief to short, detailed to detailed and reads any legacy standard as short without rewriting it on unrelated partial edits. No migration is needed.

### REST contract

Send JSON with the configured local browser Origin. Manager settings, history, analytics, access checks and demo reset require a bearer code matching MANAGER_ACCESS_CODE. The UI remembers it only in memory. Public calls read saved defaults on the server. Manager preview and tone frames require the code, which the relay removes before provider setup. Never use remote plaintext connections. The process allows 30 WebSocket upgrades per minute and eight failed code checks per minute separately for HTTP and WebSocket. Restarting clears the counters. The code is a local demo control with no individual identities or account recovery.

POST /api/manager/reset accepts exactly {"confirm":true} and permits six reset attempts per minute. A single transaction locks the four order-related tables with NOWAIT, checks for unrelated references and restores only the assessment fixtures. Busy or conflicting data returns 409. Existing order references survive, but new row versions invalidate pending cancellation and handoff identity. Manager settings, transcripts and audit records are outside the reset.

The API runs on loopback. The settings router requires a local host, a loopback peer, a matching local origin and no forwarding headers (Forwarded or X-Forwarded-For). It permits 90 requests per minute per process. This is a trusted shared demo. A local client can supply its own headers. Public deployment would require independent identity and authorization.

| Method and path                | Body                                                       | Effect                                     |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------------ |
| GET /api/settings/voice        | None                                                       | Return the current six fields and revision |
| PATCH /api/settings/voice      | {"revision":"123","changes":{"speed":1.1,"tone":"Formal"}} | Update only supplied fields                |
| POST /api/settings/voice/reset | {"revision":"123"}                                         | Restore the six defaults only              |

Use the actual returned revision string. Success returns {ok:true,data:{voice,speed,tone,language,responseLength,customInstructions,revision}}. Failure uses {ok:false,error:{code,message}}. Errors include 400 invalid input, 403 origin, 409 conflict, 413 oversized body, 429 rate limit and 503 unavailable. Requests and records are validated strictly. Logs include timing and status without request bodies. Reload after an uncertain write. No automatic replay occurs.

The revision is the exact microsecond timestamp encoded as decimal text. An atomic parameterized UPDATE checks the old revision and advances the timestamp by at least one microsecond. PostgreSQL commits before notification. Unchanged fields survive partial updates. The seed skips existing settings. Call startup retrieves the current row server-side and fails safely on database failure. Previews omit this read. The authoritative settings survive restarts.

### Active calls

Local speed edits post directly to the existing AudioWorklet. The variable analysis hop uses 20 ms synthesis grains and waveform similarity overlap-add to reduce pitch shift. The queue, generation and interrupt path stay intact. Existing synthetic tests check duration and a 230 Hz signal at three rates. Actual voice quality is unverified.

Local tone edits send a validated enum over the active socket. The adapter uses a short user-role sendClientContent note with turnComplete false. Friendly uses warm phrasing, Formal uses precise complete sentences and Empathetic acknowledges the concern. The SDK 3.12.0 method appends context. It provides no acknowledgement of wording compliance or replacement of the initial system prompt. See [Google Live incremental updates](https://ai.google.dev/gemini-api/docs/live-api/capabilities#incremental-updates). There is no separate generation call. Context can consume tokens.

The server publishes committed revisions in-process to active non-preview sessions. A strict settings event contains speed, tone and revision only. The relay suppresses duplicate tone dispatches and both ends ignore older revisions. A different active editor sees the new live values and must reload before editing further. Inactive tabs load on refresh and stale writes return 409. There is no polling or cross-process event transport. Editing speed or tone without saving affects only that call. Saved voice, language, length and approved instructions enter the next call. No control resets the call clock, transcript, verification, confirmation or tool executor.

The shared directive parser accepts the listed phrases and an optional numeric promotion. It rejects the entire block on an unknown line. Only compiled directives enter the lower-priority prompt. Nothing in settings supplies tool evidence or a cancellation grant. The manager can announce an explicit offer under the assessment policy. This never adjusts order amounts.

A preview uses the requested provider voice and a fixed short greeting. The browser starts only an output context. A completed preview caches PCM per voice in page memory before transferring buffers. Replays avoid the network and use the current speed. Refresh clears the cache. Audio and provider errors use the existing cleanup path. Technical diagnostics estimate playback onset from the audio context.

## Phase 7 call lifecycle and history

Migration 004_history.sql extends call_records with a unique nullable session UUID, termination reason, initial voice snapshot, primary intent, analysis state and transcript truncation flag. The partial recent-call index orders by start and UUID. Transcripts gain an interruption flag. Call-linked audit rows can carry a verified order reference and status. Existing foreign keys, unique transcript sequences, session audit index, correlation uniqueness and cancellation transaction remain in force. Only new records with a session appear in history. Older audits are left untouched.

The relay allocates an in-memory journal for a non-preview session. Both provider readiness and an open adapter are required before starting the insert. A call UUID and separate server session UUID belong to that journal. The snapshot contains voice, speed, tone, language preference, reply length and the presence of custom instructions. It omits the instruction text. The browser gets the call ID in the connected event. Health requests, setup failures and previews skip the insert.

The audio path never awaits persistence. Tool execution waits for the initial insert. Its server-only wrapper binds the two UUIDs to the existing store. Each execution still writes exactly one audit in the business transaction. Model arguments cannot set either UUID. Existing replay prevention remains in ToolSession. The audit records field presence and verification booleans, outcome, status, error, handoff reason, timing and correlation. An unavailable database can prevent audit persistence. The model receives no success on an uncertain write.

The shared Transcript class handles incremental and cumulative final text. Interim hypotheses are discarded for history. The first final fragment supplies the row timestamp. One segment per speaker per provider turn is ordered by first appearance. Completion, interruption, local inactivity messages and close flush segments. Fixed check-in and farewell text is reconstructed from validated language and message kind. The browser supplies no transcript prose for these events. Output captions describe generated text and cannot prove playback. Late or incorrect provider turn boundaries may fragment speech. No audio buffers go to PostgreSQL.

The history-only redactor masks numeric characters, common spoken digits in English, Hindi and transliteration, email and URL patterns, common key prefixes, and text following credential or personal-information markers. Redaction runs before writing and again when reading. The separate live verification path uses original evidence. Plain numbers and some ordinary words can be overmasked. Names, nonstandard spellings, secrets split across turns and unrecognized identifiers can escape detection. Use only synthetic data. No automatic retention or purge is configured.

A serialized writer batches up to 100 rows per statement with unique call and sequence conflict protection. Each call allows up to 1,000 segments, 15,000 input characters per segment and 256,000 input characters overall. Caps or failed batches flag incomplete records. The normal close path captures the end time before waiting for pending writes and tool completion. The journal closes once and a conditional SQL update finalizes only an open call. The existing database states are mapped to Active, Completed, Disconnected and Failed. Explicit end, silence, page exit, socket disconnect, time limit, provider failure, shutdown and other errors are distinguished when observable. A lost browser end message falls back to disconnect.

### Post-call processing

A separate transaction locks an ended pending row, reads sanitized text and committed tool actions, then saves analysis. One worker processes up to 32 queued jobs, with existing pool acquisition, lock and statement timeouts. Queue overflow leaves analysis pending. Shutdown closes sockets then drains tracked work before releasing PostgreSQL. Startup marks active rows older than 61 minutes stale using the latest known event as an estimated end, beyond the one-hour maximum session. Startup also picks up at most ten pending ended calls. Younger orphan records require a later restart after the cutoff. Failed analysis is marked failed when possible. A crash or outage can lose unsaved turns, prevent initial creation, or leave a pending record. No durable automatic retry service is present.

Deterministic templates were chosen over a Gemini text request or hybrid fallback. They need no additional quota, send no transcript to another model, and never execute text as instructions. Up to 64,000 sanitized customer characters supply keyword and script cues. Negative cues take precedence over positive cues, otherwise sentiment is Neutral or Unknown. Mixed scripts and common Latin Hindi words suggest Hinglish. The primary topic uses tool events and a fixed priority among keywords. Ambiguity, multiple issues, sarcasm, negation and recognition errors can mislead these estimates. A caller-reported resolution requires explicit wording after an Aria response. A lookup alone never resolves a call. Only a committed verified cancel_order success with Cancelled status proves a new cancellation. Only a recorded transfer marks escalation, always simulated. The most recent order tool drives the verification field. The timeline retains earlier attempts. Other outcomes include Verification failed, Abandoned, Error, Unresolved and Unknown.

### Read-only API

GET /api/calls accepts page (1–10000), size (1–50, default 10), date (UTC YYYY-MM-DD), q (80 characters, literal case-insensitive ID, intent or summary search), sentiment, outcome, intent and language. The shared schemas define allowed categories. A single paged query returns {ok:true,data:{rows,more}} with metadata and counts in descending start order. No transcript bodies are listed. Concurrent inserts can move page boundaries.

GET /api/calls/:id accepts a UUID and no query fields. A repeatable-read transaction uses three queries for the record, ordered transcript and ordered tools. The response adds summary, snapshot, verification, order, simulated handoff and both timelines. Stored timestamps are ISO UTC in JSON. The UI computes elapsed transcript time. Invalid requests, missing calls, forbidden access, throttling and database failure use safe structured 400, 404, 403, 429 and 503 errors. Query values are parameterized. HTTP logs omit query strings and identifiers. The shared local router uses loopback, the configured local browser origin, forwarding-header exclusions, no-store and a per-router rate limit of 90 requests per minute. In hosted mode an exact HTTPS API host and frontend origin replace the development loopback restrictions. The shared manager router enforces the access code, no-store and a common request limit. Public access requires authenticated roles, per-record authorization, retention rules and deployment-specific controls.

## Phase 8 analytics

GET /api/analytics accepts only range=today, 7d (default), 30d or all. It reuses the local history router, rate limits and no-store policy. The API returns validated aggregate counts, nullable rates, averageMs and daily volume. Invalid filters return 400 and storage errors return 503. A single parameterized SQL statement uses the existing pool and indexes. It groups calls separately from their linked tool executions to avoid counting calls twice. It returns no identifiers, free text, audio or customer details.

- Total and daily counts include all session-linked calls started in the selected UTC calendar window, including active calls. All time begins with the earliest recorded call. Category shares and follow-up percentages use the same total. Missing labels appear as Unknown.
- Average duration uses ended calls. Resolution divides Resolved by ended calls with a known outcome. A confirmed cancellation is a separate known outcome. Escalation divides distinct ended calls with a successful simulated handoff audit by all ended calls.
- Tool success and failure rates use linked success plus failure executions for the selected calls. Cancelled executions are excluded. Rates are percentages rounded to one decimal. Zero denominators yield null.
- Follow-up groups are local review criteria. Escalated, Unresolved, Verification failed and Error are suggestions for review. They do not create tickets. Sentiment, language and intent reflect the stored Phase 7 inferences.

### In-call assistance

The relay accepts strict assist controls on connected non-preview sessions. Typed verification provides an explicit request, canonical order ID and four-character suffix directly to the same ToolSession. It shares the attempt limit, expiry, database checks, audit transaction and interruption handling. The UI clears the fields immediately. The provider receives a constrained request to read the result in the current Live session. Typed digits do not go to the provider or transcript. Cancellation still needs an exact provider readback before any affirmative decision is valid. The handoff control is an explicit customer request for a person. A committed card is emitted before provider acknowledgement. History uses the committed tool records, including the simulated reason.
