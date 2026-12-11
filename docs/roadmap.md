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
- [x] Archive "Fertig" after N days (HIVE-3)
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

- [x] CodeGraph MCP wired into runner
- [ ] Neo4j schema, local embeddings, search_docs/expand_doc, record_decision
- [ ] Docs view
      DoD: agent answers "which decisions affect X" with ≤2 tool calls.

M7 Delivery (F-50..F-53, P-08, P-09, P-11)

- [x] Release workflow: ghcr image, Windows exe, update prompt (done early in M1; exe = tray skeleton)
- [ ] Project wizard, project settings, token usage page
- [x] Install docs (documentation/, extend with each milestone)
      DoD: fresh install from docs on Portainer + Windows works.

M8 Mobile + polish (F-44, P-13): PWA, push, responsive views, a11y pass.

M9 Agent flow v2 (concept agreed with Sven 2026-12-11, not built yet; WIP of the first part on branch `wip/freigabe-tags`)

- [ ] Approvals: developer calls `request_permission(command, reason)` instead of giving up; you click Erlauben (prefix added to project commands) or Ablehnen. Default commands gain pnpm install/i/add/build/test:cov/db:generate, pnpm exec playwright.
- [ ] One column "Rückfrage / Freigabe"; ticket tags (system tags Rückfrage, Freigabe; own tags editable, filterable).
- [ ] Ticket type: Story or Bug (icon + colour on the card, filter). Bugs get repro steps, expected/actual in the template; consultant and orchestrator set the type; developer writes a failing test first for bugs.
- [ ] Dependencies: "blocked by" 1..n tickets, queue starts only when all are done and merged; set by orchestrator, consultant, you; cycle check; lock badge "wartet auf HIVE-12"; "Trotzdem starten" override, logged.
- [ ] Reviewer role: developer pushes only its branch; reviewer (Haiku, Sonnet from ~5 points) checks diff against acceptance criteria, runs test:cov, merges to base, deletes worktree + branch; findings → back to developer with comment.
- [ ] Model by story points per role (e.g. developer Sonnet, Opus from 8 points), configurable per project.
- [ ] Orchestrator: get_ticket (tiered: summary first, full thread on demand, attachments as reference only) and update_ticket (description, tags, dependencies).
- [ ] Design area: drafts + tokens in repo `design/`, synced by the local app to the server, shown in a sandboxed iframe with previews. Ticket refs like "Design: P-02"; developer reads only that draft + tokens, never edits design files; screenshot of the result next to the draft.
- [ ] Designer role: only role (besides you) that changes design files; new or changed pages go designer → your approval (with change requests looping back, before/after view) → developer. Design questions from the developer go to the designer first, only real decisions to you.
- [ ] Central Claude token: stored once on the server (encrypted), sent over the tunnel to registered, non-revoked machines, kept in memory only, passed to claude.exe as env; switchable per machine; own machines only.
- [ ] CodeGraph actually used: today the runner only warns when `.codegraph` is missing, and it checks the ticket worktree, which never has it (fresh checkout). Fix: on worktree creation copy the repo's `.codegraph` index (or run `codegraph init` + index once if the repo has none), then sync incrementally per run; prompts tell consultant/developer to use CodeGraph before Grep/Read.
- [ ] Requirements check in the tray app settings: checks git, node, pnpm, codegraph, Claude login (and repo path per project) with version; each missing item shows the install command to copy and a "Erneut prüfen" button; tray icon warns while something is missing. No automatic installs.
- [ ] Live run stats: runner sends usage after each assistant turn (throttled, ~every 5 s) as run.progress over the tunnel; ticket panel and card show tokens so far and a running timer while working, duration (startedAt→finishedAt) when done; optional current step (last tool used, e.g. "führt Tests aus").
- [ ] Checkpoint on stop/fail/limit: today only the run row keeps status, error and tokens; changes stay uncommitted in the worktree and the next run does not know about them. New: runner makes a WIP commit ("<KEY>: WIP") and pushes the ticket branch (`git push origin <branch>`, never the base branch; runner itself, not the agent) and the server writes a short German handover comment (status, reason, files changed, last step); the next run's prompt says a previous run was interrupted and to start from git log/diff of the branch.
- [ ] Bug: Docs › Entscheidungen shows an error in production although NEO4J_PASSWORD is set. Reproduce against a real Neo4j 5 (not the fake graph), log the cause server-side, show a clear hint instead of a raw error when the graph is unreachable or empty.
- [ ] Bug (high): tray app shows an exception under "Software aktualisieren" while a release is still building. electron-builder creates the (pre-)release and uploads files one by one, so the app finds the new release before latest.yml/exe exist (404). Fix: publish as draft, un-draft with `gh release edit` after all assets are uploaded; updater treats a missing latest.yml/asset as "Update wird noch gebaut" and retries later instead of an error.
- [ ] UI drift: many views differ from the design canvas. Do a page-by-page pass against the drafts (P-xx), fix tokens/spacing/components, then add Playwright screenshot tests per page so drift is caught in CI; developer prompt: UI tickets must attach a screenshot next to the draft.
- [ ] Hard token budget per ticket: stop and ask when far above the estimate.
- [ ] Hivemind MCP server over HTTPS, across all projects: list_projects, then every tool takes the project key (list/read/create/update/comment/move tickets, tags, dependencies, board overview (columns with their tickets), list open questions and approvals across projects (with the agent's question and options), answer questions, grant or deny approvals, start/stop agents, queue state, orchestrator chat). Consent can limit access to chosen projects; actions are logged as "Claude (Connector)". Auth via OAuth (authorization code + PKCE, login with password + 2FA, consent page, revocable) so it works as a custom connector in the Claude app; API token variant for Claude Code.
