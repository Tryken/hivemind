# Roadmap. One milestone at a time; each ends green (tests, coverage, typecheck).

M0 Foundation

- [x] Monorepo (pnpm, turbo), TS strict, eslint, prettier, vitest + coverage thresholds, path aliases
- [x] `packages/shared` (zod, WS protocol stub), `packages/ui` (tokens → Tailwind theme + CSS vars from `design/`)
- [x] CI workflow: lint, typecheck, test:cov
- [ ] Install CodeGraph (`codegraph init`) on the dev machine (manual) · `.claude/settings.json` permissions ✓
      DoD: `pnpm dev` starts empty web + server; CI green.

M1 Server core (F-30, F-32)

- [x] NestJS + Fastify, config module, health endpoint
- [x] Drizzle schema: users, sessions, projects, columns, tickets, comments, attachments, agent_runs, notifications, machines
- [x] Auth: login, Argon2, TOTP setup/verify, session guard (100% cov)
- [x] docker-compose (server, postgres, neo4j) + .env.example
      DoD: login with 2FA works against compose stack.

M2 Board (F-03..F-05, F-07, F-40..F-43, P-01, P-02, P-05, P-06, P-07)

- [x] REST + WS gateway for projects/columns/tickets/comments/attachments
- [x] Web shell: sidebar, header (search, bell, ThemeToggle), routes
- [x] Board with dnd-kit + Motion, optimistic moves, skeletons, empty states
- [x] Ticket panel: markdown, comments, attachments upload, tabs
- [x] Notifications panel, command palette
      DoD: manual ticket workflow end-to-end in browser, live across two tabs.

M3 Tunnel + machines (F-31, F-33, P-10)

- [x] Machine tokens (app generates, server stores hash, revoke kicks) (100% cov)
- [x] local-agent Electron tray: token display/copy/regenerate (safeStorage), wss client, reconnect, status
- [x] Server relays RPC to machines (ping, machine.info); offline → 503, timeout → 504; P-10 page; project ↔ machine
      DoD: server UI shows machine online; RPC ping round-trip.

M3b Board scale (P-01, P-02)

- [x] Columns load the first 100 tickets, rest via "Mehr laden" (offset paging on dense positions); images lazy
- [ ] Virtualized columns (@tanstack/react-virtual) above ~50 cards; dnd keeps working (after M4)
- [ ] Archive "Fertig" after N days (after M4)
- [ ] Ticket panel: comments paged (after M4)
- [ ] Perf test: board with 2,000 tickets / 500 comments stays at 60 fps and < 300 ms first paint from cache
      DoD: seeded big project scrolls and drags without jank.

M4 Agent runner (F-02, F-06, F-10..F-14, F-17, F-08)

- [x] Agent config schema + defaults + project override (repo agents.yaml loader: later)
- [x] Runner: Agent SDK session per run, permission policy, worktree + branch per ticket
- [x] Board-tools MCP server in local app (proxied over the tunnel)
- [x] Queue: parallel limit, 5h limit pause/resume, offline requeue (100% cov)
- [x] Token logging; ask_user + question form UI (P-03); auto-return on answer
- [x] Consultant + Developer end-to-end (scripted SDK, real tunnel/worktree/browser); real Claude run: on Windows
      DoD: ticket goes new → refined → done with screenshot attachment and token log.

M5 Orchestrator (F-15, F-16, P-04)

- [x] Chat UI + persistence; compact context builder (doc + board summary + last 12 messages); tools create/list/start/stop
- [ ] Image references in chat (attachment:<ticket>/<id>)
- [ ] Optional server-side runner for orchestrator/consultant (encrypted token)
      DoD: chat creates and starts tickets; context per turn < 8k tokens.

M6 Knowledge (F-01 doc, F-20..F-22, P-12)

- [ ] CodeGraph MCP wired into runner
- [ ] Neo4j schema, local embeddings, search_docs/expand_doc, record_decision
- [ ] Docs view
      DoD: agent answers "which decisions affect X" with ≤2 tool calls.

M7 Delivery (F-50..F-53, P-08, P-09, P-11)

- [x] Release workflow: ghcr image, Windows exe, update prompt (done early in M1; exe = tray skeleton)
- [ ] Project wizard, project settings, token usage page
- [x] Install docs (documentation/, extend with each milestone)
      DoD: fresh install from docs on Portainer + Windows works.

M8 Mobile + polish (F-44, P-13): PWA, push, responsive views, a11y pass.
