# Aria AI

A multilingual Aura Skincare voice assistant for the Datastraw assessment. The production workspaces currently provide the application shell and health API. The validated Phase 0 voice experiment remains in prototype/. Production calling is reserved for Phase 2.

## Start on Windows

Use Node 22.22.3 and npm 10.9.8 or a compatible release. Run in PowerShell.

```powershell
Set-Location 'D:\04_Projects\aria-ai'
npm.cmd install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

Open [Aria](http://127.0.0.1:5173) and [API health](http://127.0.0.1:4000/api/health). Use the exact frontend origin to match CORS. Stop with Ctrl+C. After installation use npm.cmd run dev for subsequent launches. npm.cmd ci reproduces the root lockfile on clean checkouts. The isolated prototype requires a separate npm.cmd ci --prefix prototype on a fresh machine.

The page shows the result of a real health request. Refresh the connection to recheck, or retry after an error. Voice Agent, Call History and Analytics are placeholders. No customer data, metrics or calls are simulated.

## Environment

Keep the ignored root .env local. Do not overwrite an existing file. Shell variables override file values. Restart the processes after changes. The frontend reads public configuration at dev startup or build time.

| Variable          | Default or purpose                                                            |
| ----------------- | ----------------------------------------------------------------------------- |
| NODE_ENV          | development, test or production                                               |
| PORT              | 4000 on loopback                                                              |
| WEB_ORIGIN        | http://127.0.0.1:5173 without a trailing slash                                |
| GEMINI_API_KEY    | Server only. Optional for health and offline tests. Never add a VITE_ prefix. |
| GEMINI_LIVE_MODEL | gemini-3.1-flash-live-preview, reserved for the voice migration               |
| VITE_API_URL      | http://127.0.0.1:4000 without /api. Update with PORT.                         |

## Workspaces

| Location        | Purpose                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| apps/web        | @aria/web uses React, TypeScript, Vite, Tailwind and Lucide                                                                      |
| apps/api        | @aria/api uses Express, Zod, Helmet and CORS. ws and the Gemini SDK are installed for later use.                                 |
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
