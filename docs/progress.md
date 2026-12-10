# Progress (≤30 lines, overwrite each session)

Milestone: M0 done except CodeGraph install (manual, on dev machine) → next M1
Done: monorepo (pnpm 10, turbo), packages/shared (health, tickets, ws envelope), packages/ui (tokens.json → tokens.css via `pnpm --filter @ab/ui gen:tokens`, Tailwind preset), web shell (header, server status, ThemeToggle F-40, empty state), server (NestJS+Fastify, GET /api/health), CI. All packages 100% lines covered.
Next: M1 first item (config module), then Drizzle schema.
Open issues:

- Server has no prod build yet (dev via @swc-node/register); add with Docker in M1/M7.
- Turbo telemetry: set TURBO_TELEMETRY_DISABLED=1 locally.
