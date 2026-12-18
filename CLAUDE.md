# Hivemind (Agenten-Board)

Self-hosted Kanban where AI agents work tickets. Tickets = memory, agents = stateless.
Spec: `docs/spec.md` (feature IDs F-xx). Plan: `docs/roadmap.md`. State: `docs/progress.md`.
User docs (German) in `documentation/`: update the matching page when behaviour changes.
Read docs on demand only, never whole files when a section suffices (grep the ID).

## Stack

pnpm + Turborepo monorepo, TypeScript strict, Node 22.

- `apps/web` React + Vite, Tailwind + shadcn, TanStack Query, Zustand, dnd-kit, Motion, react-markdown
- `apps/server` NestJS on Fastify adapter, PostgreSQL + Drizzle, WebSocket gateways
- `apps/local-agent` Electron tray app, Claude Agent SDK, CodeGraph, Git
- `packages/shared` types, zod schemas, WS protocol, agent config schema
- `packages/ui` design tokens + shared components (source: `design/`)

Docs graph: Neo4j Community (node prop `projectId` on everything).

## Commands

`pnpm i` · `pnpm dev` · `pnpm test` · `pnpm test:cov` · `pnpm lint` · `pnpm typecheck` · `pnpm db:migrate`
Scope to one package: `pnpm --filter @ab/server test`.

## Rules

- Before code: find symbols via CodeGraph MCP, not grep/read sweeps. Read only files you change.
- Never read: `node_modules`, `dist`, `*.lock`, `drizzle/meta/*_snapshot.json`, generated files.
- Small diffs. No new deps without noting why in `docs/decisions.md`.
- Tests: 80% coverage overall, 100% for `critical` paths (auth, 2FA, machine tokens, tunnel, agent permissions, queue/limit pause). Build fails below.
- Run tests via the `test-runner` subagent; it returns failures only.
- UI: only tokens from `packages/ui` (never raw hex/px). Every view: skeleton, empty, error state. Respect reduced motion.
- Shared contracts live in `packages/shared`; never duplicate types.
- German UI copy: du, verb-first buttons, no exclamation marks.
- Secrets never in repo or logs. Claude tokens stay on the machine (server copy encrypted).

## Memory

- `docs/progress.md`: current milestone, last done, next step, open issues. ≤30 lines. Update at session end (`/wrap`).
- `docs/decisions.md`: one line per decision: `YYYY-MM-DD · topic · decision · why`.
- Do not restate spec content in progress; reference F-IDs.
