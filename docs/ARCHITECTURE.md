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
| Server    | tool, notice, error        | Verification result, session notice or sanitized terminal failure. No tool arguments are echoed in these events.                              |
| Both      | Binary                     | Client sends 640 bytes every 20 ms. Server forwards PCM16 mono at 24 kHz in provider-sized chunks. Only the SDK boundary uses base64.         |

## Lifecycle and timing

Start Call resumes browser audio in a user gesture, requests mono capture with echo cancellation, noise suppression and automatic gain, then opens a socket. Preview bypasses microphone access and requests a short sample. The server waits for both SDK connection and setup acknowledgement before accepting audio. It requests automatic VAD with 120 ms prefix and 400 ms silence. Track disablement plus zeroing outgoing PCM protects mute even with queued frames.

The original worklet remains a standalone browser JavaScript module. TypeScript owns the browser and provider adapters. Integer phase and a 64-tap low-pass filter retain sample continuity. Input PCM is signed little-endian. Playback at 1× bypasses stretching. Other speeds use waveform-similarity overlap-add. The worklet caps queued input at 30 seconds. Local detection uses three active frames and 15 quiet frames. Local speech and Gemini interruption invalidate queued audio by generation. Microphone upload continues while speaking.

The client uses performance.now and maps the output worklet clock through getOutputTimestamp when available. Total latency starts at the last active frame and ends at estimated playback of the first non-silent sample. Buffering starts at the first received PCM chunk. First text is relative to local speech onset. The relay uses its own monotonic clock. Do not sum overlapping metrics. Device buffers, background tabs and threshold errors affect timing. Unmatched endpoints remain unavailable.

No microphone recordings are persisted. Transcript data is in memory. Audio frames bypass React state and the meter updates via a ref. End, unmount, socket loss, provider failure and session limits release resources. The relay pings periodically, terminates stale peers and closes sessions on shutdown. Upload backlog over 16,000 bytes or relay backlog over 240,000 bytes ends the call. There is no automatic reconnect or paid fallback.

The application is local and unauthenticated. Origin checks are browser protections, not caller identity. The mock tool checks only the two synthetic fields. Do not expose the server publicly.

## Phase 3 PostgreSQL boundary

Neon Free in AWS Singapore replaces the planned Supabase project because the free-project limit was reached. Only the API workspace imports pg. The existing voice adapter continues to use its isolated mock. The following diagram describes the database layer available to future services.

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--o{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : identifies
  CALL_RECORDS ||--o{ TRANSCRIPTS : orders
  CALL_RECORDS ||--o{ TOOL_EXECUTION_LOGS : records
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

The db:migrate command takes a transaction-scoped advisory lock and creates the private aria schema and schema_migrations ledger. Contiguous numbered SQL files under apps/api/migrations run in order, together with their tracking rows. Changed history fails closed using SHA-256 checksums normalized for Windows line endings. Add new migrations instead of editing applied ones. No automatic resets or drops occur. The two files define business records and call storage respectively.

The db:seed command uses the same lock, a transaction and conflict-safe inserts. Existing customer, product, order and settings rows are never updated. Item rows are inserted only for newly created parent orders. Status changes use a single expected-status UPDATE and cannot reopen cancelled orders. This is a concurrency primitive, not a rule about who can cancel an order.

### Access and failure handling

The connection URL stays in the backend. The pool pins remote TLS to verify-full, preserves the Neon channel_binding parameter and enables node-postgres channel binding when offered. Only loopback test connections may explicitly disable TLS. The private schema and tables revoke PUBLIC access. No roles, grants to other users or provider-specific policies are added. Use a separate least-privileged runtime role before exposing business operations beyond this local assessment.

SQL values are parameterized. The migration schema identifier is restricted to aria or a generated test name. Database errors are mapped to safe messages at command boundaries. No customer routes are registered. Verification requires an exact order and four-digit match and returns the same absence for mismatches. Tool metadata stores only boolean indicators for argument presence and verification. Neither raw payloads nor verification digits belong in logs. Transcript content and summaries can carry sensitive information. Recording them automatically requires a future approved privacy and retention design.
