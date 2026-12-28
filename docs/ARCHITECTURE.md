# Phase 2 voice architecture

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
