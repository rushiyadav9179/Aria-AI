# Phase 1 architecture

```mermaid
flowchart LR
  Browser["React shell on 5173"] -->|"GET /api/health"| API["Express API on 4000"]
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

## Phase 2 handoff, pending approval

| Source                         | Reusable behavior                                                                                                                         | Destination            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| prototype/public/audio.js      | Mono capture, continuous 64-tap resampling, PCM16 little-endian, 320 samples per 20 ms, 24 kHz playback, speed adjustment and queue reset | Web AudioWorklet       |
| prototype/public/app.js        | Permissions, frame flow, echo control, interruption detection, latency and clock diagnostics, cleanup                                     | Web session controller |
| prototype/public/transcript.js | Interim and incremental transcription assembly                                                                                            | Web transcript state   |
| prototype/server.js            | Origin checks, binary relay, backpressure, monotonic timing and cleanup                                                                   | API WebSocket handler  |
| prototype/live.js              | v1beta setup, VAD, language and tone prompts, voice selection, tool dispatch and safe provider errors                                     | API provider adapter   |
| prototype/test.js and bench.js | Offline regression cases and optional quota-consuming synthetic benchmark                                                                 | Migration validation   |

Port one boundary at a time. Preserve full-duplex capture and turn isolation. Keep the old prototype runnable for comparisons. Do not port the mock order lookup as real customer authentication. No production WebSocket handler exists yet.
