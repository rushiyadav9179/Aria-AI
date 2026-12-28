# Implementation progress

## Phase 0 evidence

Checkpoint 1504414 contains the reference prototype. It captures 16 kHz mono PCM16 in 20 ms blocks and plays 24 kHz audio. The earlier browser benchmark with synthetic speech recorded six turns between 1,103 and 1,496 ms with a median of 1,208 ms. The candidate separately reported 11/11 physical checks passed and approximately 1,508 ms average latency. These are historical results. Phase 1 does not retest live Gemini or physical audio.

## Proposed internal roadmap, Phases 0–14

This is the team’s proposed sequence. Datastraw has not supplied an official roadmap. Phase 3 is the current stopping point. Phases 4–14 require approval.

| Phase | Scope                                                                        | Status                               |
| ----- | ---------------------------------------------------------------------------- | ------------------------------------ |
| 0     | Validate the standalone voice prototype                                      | Completed                            |
| 1     | Workspace foundation, typed contracts, shell, API health and offline tests   | Implemented                          |
| 2     | Migrate the validated voice pipeline with regression comparisons             | Implemented, live validation pending |
| 3     | PostgreSQL database and synthetic business data on Neon                      | Implemented and verified             |
| 4     | Improve multilingual response consistency and transcript handling            | Proposed                             |
| 5     | Review brand knowledge and policy boundaries                                 | Proposed                             |
| 6     | Validate order verification and tool behavior                                | Proposed                             |
| 7     | Define data retention and persistence requirements                           | Proposed                             |
| 8     | Implement approved storage contracts                                         | Proposed                             |
| 9     | Develop call history                                                         | Proposed                             |
| 10    | Define and implement approved analytics                                      | Proposed                             |
| 11    | Refine accessibility and responsive interaction                              | Proposed                             |
| 12    | Review privacy, misuse prevention and permission boundaries                  | Proposed                             |
| 13    | Benchmark sustained latency, reliability and free-tier capacity              | Proposed                             |
| 14    | Run end-to-end assessment scenarios and prepare a candidate-reviewed handoff | Proposed                             |

## Known issues to carry forward

Language matching is occasionally inconsistent. Return versus cancellation context needs improvement. Monitor transcript delivery latency independently of playback. Sustained free-tier quota remains unverified. A voice change requires a new session. No new brand rules should be inferred from these issues.

## Phase 1 validation

The foundation includes a React shell with three placeholder sections, a real API status and retry action, Express health and error handling, and a shared contract package. No production voice or storage integration was started.

| Check                      | Observed result                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root install               | Windows denied npm workspace junction creation with EPERM. The standard lockfile resolved with npm install --package-lock-only. npm ci --dry-run passed. The candidate subsequently reported successful local installation. Phase 2 found native workspace junctions and verified npm install on the existing tree. |
| Local validation setup     | Installed the locked third-party dependencies via npm ci in a temporary staging directory without workspace links, copied them into ignored node_modules and pointed an ignored @aria/shared package entry at the real shared build. No fallback code is required in the production sources.                        |
| npm audit on the root lock | Zero reported vulnerabilities after updating Vitest to 4.1.12                                                                                                                                                                                                                                                       |
| TypeScript and ESLint      | Passed for all three workspaces                                                                                                                                                                                                                                                                                     |
| npm test                   | 16 passed, including 2 shared, 10 API and 4 web tests. No Gemini calls.                                                                                                                                                                                                                                             |
| npm run build              | All three workspaces built. Rollup removed two unrecognized comment annotations from Zod.                                                                                                                                                                                                                           |
| npm run dev                | Both apps started. Chrome loaded the shell, connected to the real API, switched sections at 375 px, showed an error on a blocked request and recovered on retry.                                                                                                                                                    |
| API checks                 | HTTP 200 on port 4000 in development and on port 4013 from the compiled API. Validation servers stopped.                                                                                                                                                                                                            |
| Prototype                  | 13/13 offline checks passed. Git showed no changes under prototype/.                                                                                                                                                                                                                                                |
| Secrets                    | The ignored root environment remained untracked. The configured key was absent from checked repository and browser build files.                                                                                                                                                                                     |

## Phase 2 validation

Starting checkpoint e41f9ec. The application now streams binary PCM through /ws/voice, with shared validated control contracts, a server-side Gemini adapter and an ephemeral React session. See ARCHITECTURE.md for the migration map and README.md for manual checks.

- npm install succeeded on the existing workspace tree, with no added dependencies and zero reported vulnerabilities. The prototype and both lockfiles are unchanged.
- Type checking, ESLint and the production builds passed. Rollup removed two unsupported Zod annotations. The first validation found a test address narrowing error, a missing URL import and an ambiguous heading query. They were corrected before rerunning.
- npm test passed 43 tests (4 shared, 24 API, 15 web). npm run test:prototype passed 13 of 13. Tests use a mock SDK and mock sessions. No Gemini calls were made.
- npm run dev started Vite and Express. The API returned HTTP 200 and the real /ws/voice upgrade returned a connecting event on port 4000. That handshake was closed without starting a provider. A separate test instance of the compiled relay with an injected mock handled synthetic browser sessions. No mock switch exists in the application.
- Muted Chrome with a fake microphone used the earlier synthetic shipping question, 48 kHz mono capture, 20 ms microphone frames and a mock returning a PCM test signal after 20 quiet frames. The prototype and React checks each covered three turns on one connection at 1×. No slow responses were removed.

| Synthetic browser run                                          | Estimated speech end to playback (ms) | Median | Maximum |
| -------------------------------------------------------------- | ------------------------------------- | ------ | ------- |
| Unmodified prototype with mock                                 | 467, 463, 465                         | 465    | 467     |
| React development client with mock                             | 496, 483, 469                         | 483    | 496     |
| Compiled client, 0.7× and interruption, separate mock scenario | 472, 457                              | 464.5  | 472     |

The two comparable runs differed by 18 ms in their medians. Both reported zero frame gaps and zero peak upload backlog with ten samples near full scale. The third React turn showed 403 ms provider path and 49 ms playback buffering. An early partial arrived before local onset confirmation, so first-text accounting was corrected. The compiled interruption run then showed 27 ms to first mock text, 402 ms provider path and 51 ms playback buffering on the second turn. The mock generated text from audio activity. It did not recognize words.

Chrome also exercised mute/unmute, preview, navigation cleanup and reconnection at 375 px. Each React run closed all three opened sessions. A local check found no configured key in workspace source or built browser files. All validation servers were stopped.

**Readiness:** The migration is ready for a separately approved live check. No live calls were authorized for Phase 2. These mock timings do not establish the 2,000 ms live target, speech accuracy, provider compatibility in a real session, sustained free quota or acoustic playback quality. No physical microphone tests were performed in this phase. The subsequent database phase does not resolve these voice issues.

## Phase 3 validation

Starting checkpoint 7dd5a02. The candidate selected Neon Free in AWS Singapore because the Supabase free-project allowance was exhausted. PostgreSQL remains backend-only. Phase 3 adds no customer endpoints, persisted voice workflow or business decisions to the existing tools.

- Root npm install succeeded with pg 8.23.1 and @types/pg 8.23.1 in the API workspace. npm reported zero vulnerabilities.
- The initial masked connection string failed authentication. After the candidate updated the ignored file, db:check connected successfully using TLS to Neon PostgreSQL 18. The pool validates its configuration only when database access is requested.
- db:migrate applied 001_business.sql and 002_calls.sql. The repeat reported no pending migrations. db:seed inserted four customers, four products, four orders, five item rows and one settings row. The second run inserted zero rows.
- Independent reads matched all four fictional order cases and found no order total mismatches, no PUBLIC table grants and no stored calls, transcripts or tool logs. The two migration ledger rows are separate from the eight application tables.
- db:test passed on Neon PostgreSQL 18 and temporary local PostgreSQL 17. The initial test expected the same SQLSTATE for a restricted delete across both versions. PostgreSQL 18 returned 23001 and PostgreSQL 17 returned 23503. The test now verifies each server’s restriction code and checks a missing foreign key separately. Both rejected the invalid operations. No test schemas remained.
- The rollback-only integration suite verified migration tracking, wrong verification details, compare-and-set conflicts, preservation of edited records and cancelled orders on reseed, line totals, settings changes, call timing, transcript sequence constraints, sanitized logs, referential integrity and rollback of cascades.
- Type checking, ESLint and production builds passed. Rollup reported the two existing Zod annotation warnings. The offline suite passed 63 checks (4 shared, 44 API, 15 web). The isolated prototype passed 13 of 13.
- npm run dev served HTTP 200 on /api/health. The WebSocket handshake reached the initial status without opening a provider. Chrome verified navigation at 375 px, connection failure and retry. A separate compiled browser run with synthetic microphone input and a mock provider handled two interrupted-conversation turns at 0.7×, preview, mute, unmute and reconnection. All three sessions closed. The measured 455 and 454 ms include mock timing only. Frame gaps and peak socket backlog were zero.
- The prototype, web workspace, voice provider and shared contracts are unchanged. Source and compiled output scans found no configured credentials. No live Gemini calls or physical microphone checks were performed. The existing language, interruption, transcript timing and free quota questions remain open. All temporary validation services were stopped.

See README.md for exact commands and sample orders. Phase 4 has not started.
