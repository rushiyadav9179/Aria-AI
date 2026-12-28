# Aria AI project instructions

Aria is a multilingual voice support application for the Datastraw assessment. Keep the architecture small, maintainable and within the ₹0 target.

## Before changing code

- Read the user’s current phase brief, this file, README.md and docs/IMPLEMENTATION_PROGRESS.md. Inspect Git status and the relevant implementation, tests and contracts first.
- Work only on the explicitly approved phase. Stop after validation and reporting. Proposed roadmap entries are not approval.
- Preserve user changes and working behavior. Keep prototype/ and its lockfile intact as the voice regression reference. Reuse validated components in Phase 2 when approved.
- Do not commit, push, deploy or enable paid services automatically. Never enable billing or buy credits.

## Architecture and conventions

Use npm workspaces and the production root lockfile. Keep the prototype outside the workspace list. Use strict TypeScript, ESM, small functions and explicit interfaces across boundaries. Keep React and Tailwind in apps/web, Express and provider access in apps/api, and platform-neutral Zod schemas and types in packages/shared. Keep request handling independent of process startup. Prefer existing libraries and built-ins. Avoid speculative abstractions and unnecessary dependencies. Use ESLint and Prettier.

## Safety

- Never expose keys, .env contents or customer data in browser bundles, logs, fixtures, commits, screenshots or documentation. Only public API configuration belongs in VITE_ variables. Keep .env ignored and use placeholders in .env.example.
- Use synthetic data. Never invent brand policies, assessment criteria or sample orders. Distinguish user reports from reproduced measurements.
- Keep normal tests offline. Do not use Gemini quota in automated checks. Do not create candidate-owned decision notes on the candidate’s behalf.

## Completion

Run npm run typecheck, npm run lint, npm run format:check, npm test, npm run build and npm run test:prototype from the root. Validate relevant browser and HTTP flows, stop temporary servers and inspect the final diff. Record actual results, failures, limitations and remaining manual checks in docs/IMPLEMENTATION_PROGRESS.md. Do not claim physical tests unless performed.
