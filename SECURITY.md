# Pathwise Security Architecture & Verification

## 1. Threat Model & Trust Boundaries
| Entry Point | Trust Level | Enforcement Control |
|---|---|---|
| Browser Simulation Inputs / Scenarios | Untrusted Client | Zod schema bounds (`runInputSchema`), Float64 numeric finiteness checks, worker memory budgets |
| URL Share State (`?s=`) & JSON Import | Untrusted External | 24 KB URL / 1 MB file byte cap, recursive `sanitizeJsonValue` stripping `__proto__`/`constructor`/`prototype`, nesting depth cap (24), Zod schema check |
| CSV Price History Uploads | Untrusted File | Parsed in isolated Web Worker (`workers/csv.worker.ts`), 50 MB size limit, 1,000,000 row cap |
| `/api/prices` Ticker Lookup | Untrusted Query | Strict GET-only handler, uppercase regex `/^[A-Z0-9.^_-]{1,12}$/`, fixed HTTPS Alpha Vantage origin, 10s `AbortSignal.timeout`, 5 MB upstream cap, bounded 250-entry LRU cache, 30 req/min/IP rate limiter |
| `/api/ai/analyze` AI Commentary | Untrusted JSON POST | 64 KB body cap, `parseSafeJson` prototype guard, strict Zod digest schema, 10 req/min/IP rate limiter, server-only `GEMINI_API_KEY` |
| CSV & BI Spreadsheet Exports | Export Sink | Formula-injection prefix neutralization (`=`, `+`, `-`, `@`, `\t`, `\r` escaped with leading `'`) across all single-file & BI bundle writers |

## 2. Response & Browser Hardening (`next.config.mjs`)
- **Build Type Enforcement**: Removed `ignoreBuildErrors: true`; TypeScript strict mode (`tsc --noEmit`) must pass on every build.
- **Security Headers** applied globally via `async headers()`:
  - `Content-Security-Policy`: `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `worker-src 'self' blob:`, and explicit `frame-ancestors`.
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **No Raw HTML Sinks**: Zero `dangerouslySetInnerHTML`, `eval`, or `new Function` usage; GPU canvas mounting uses `replaceChildren()`.

## 3. Secret Management
- Private credentials (`ALPHAVANTAGE_API_KEY`, `GEMINI_API_KEY`) are accessed exclusively in server Route Handlers and documented cleanly in `.env.example` with blank values.
- Client code and UI contain no API keys and never prompt the user for API keys.
- Verified with `npm run scan:secrets` and unit tests in `tests/security.test.ts` + `tests/ai-route.test.ts` + `tests/prices-route.test.ts`.
