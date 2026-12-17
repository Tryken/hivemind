# Spec (compact). Reference by ID.

## Core

F-01 Multi-project. Project = name, machine, repo path or URL (local app clones), project doc (≤3k tokens: goal, architecture, key decisions), agent config, columns. On create: template config + doc, `codegraph init`.
F-02 Agent config per project (stored on the server only, zod-validated; no repo file): per agent role, model, short system prompt, allowed tools/dirs/commands, trigger status, token limit/ticket, run location (local|server). Project: max parallel agents, orchestrator model (default opus), api-key switch.
F-03 Board: dynamic columns (add/rename/reorder), drag & drop, optimistic updates. HIVE-131: column kind `backlog` left of "Neu" holds drafts (no agent, no queue, no inbox/notifications); own view `/p/:key/backlog` (P-01 shows only a "Backlog N" link); "Bereit" from the backlog needs description and criteria.
F-04 Ticket: id, title, markdown description (+acceptance criteria), status, priority, story points (Fibonacci), assigned agent, affected files, attachments, comments (markdown), dependencies, branch, token usage, agent runs. Manual create/edit always possible.
F-05 Ticket detail = side panel next to board (tabs: details, history, attachments, runs).
F-06 Git: branch per ticket `<KEY>-<n>-<slug>`; optional auto-merge on done (warn: Unity scenes/prefabs not mergeable, no parallel agents on same scene).
F-07 Notifications: bell + counter, live; events: question, reply, ready-to-test, run failed, limit reached. Click → ticket.
F-08 Question form: agent tool `ask_user({questions[]})`; types single|multi|select|text, `recommended`, free-text "other". Ticket → column "Rückfrage"; on submit answers stored as comment, ticket returns to agent automatically.

## Agents

F-10 Roles: Orchestrator (chat, creates/starts/stops tickets), Consultant (cheap model, refines stories, estimates points, lists files, asks questions), Developer (implements in branch, tests, screenshots → attachments, records decisions).
F-11 (HIVE-34) Role `designer`: only designer and human write design files (`DESIGN_PATHS` in shared permissions: `design/`, `packages/ui/src/`); flow column "Design" → "Freigabe" (human) → "Bereit".
F-11 Runner: fresh process per ticket run (Agent SDK). Minimal system prompt, only needed tools, MCP: board-tools + codegraph (+ unity-mcp if project). Context = prompt + project doc + ticket. No shared chat history.
F-12 Board tools (MCP, served by local app, proxied to server): get_ticket, list_tickets(summary), update_ticket, comment, attach_file, set_points, move_status, ask_user, record_decision, search_docs, expand_doc. Server-side agents use the project's server account for repository access (F-17); `split_ticket` is described in F-18.
F-13 Queue: per project parallel limit; global awareness of shared 5h limit (local + server runners). On limit: pause queue, running agents write state to ticket, auto-resume at reset, board shows pause + resume time. Manual pause per project.
F-14 Token logging per run/ticket (input/output/cache); show vs story points; per-project overview.
F-15 Orchestrator chat: per project; context per message = project doc + ticket summary + last N messages; details via tools. Sends images/links as references (`attachment:<ticket>/<id>`), UI renders, model never loads them.
F-16 Run location: developer always local. Orchestrator/consultant local or server (server needs `claude setup-token` token, encrypted; absent → option disabled).
F-18 Ticket split (HIVE-39): consultant tool `split_ticket` (consultant only) turns a ≥13-point ticket into 2–10 sub-tickets (`parentId`, `dependsOn` by index, no cycles/nesting). Umbrella ticket gets no developer, auto-"Fertig" when all sub-tickets are done, reopened when one returns; "Aufteilung lösen" keeps sub-tickets, drops the link.
F-17 Auth to Claude: subscription via official Claude Code/Agent SDK only. Per-project switch to API key (fallback if subscription rules change). Repository access of server agents: server accounts with a fine-grained GitHub token (Actions rw, Contents r, Metadata r, no admin), bound to a project and its repository; see documentation/bedienung.md. Ticket splitting: see F-18.

## Knowledge

F-20 CodeGraph MCP per project (auto-sync via watcher while MCP runs; `codegraph sync` before scripted reads).
F-21 Doc graph (Neo4j): nodes Feature, Decision, Ticket, DocSection (+summary, embedding, projectId); edges AFFECTS, SUPERSEDES, BELONGS_TO, REFERS_TO_CODE(path, symbol). Tools: search_docs (vector → entry points), expand_doc (one level deeper). Local embedding model. HIVE-133: Design (HIVE-33/94) und Repo-Doku (`docs/`, `documentation/`) liest der Server selbst von GitHub (Trees-API, Blob-Hash-Vergleich, ETag), Ticket-Branch per `?ref=`; Stand-Zeile mit Quelle GitHub/Rechner, Hinweis bei Abweichung, Rückfall auf den Rechner bei Token-/Netz-/Limit-Fehler.
F-22 After each ticket developer writes Decision nodes linked to ticket + symbols; fundamental changes also into project doc.

## Infra & security

F-30 Server: Docker (Portainer stack) with server, Postgres, Neo4j; behind Nginx (Let's Encrypt, WS proxy).
F-31 Tunnel: local app opens outbound wss to server; per-machine long token (shown in local app, pasted into server UI); machines named, online status, revocable.
F-32 Login: username + Argon2 password, TOTP 2FA (QR setup), secure session cookie.
F-33 Offline machine: board usable, local agents wait; UI shows waiting state.

## UI/UX

F-40 Design system in `design/` (dark default + light, Geist, one accent). ThemeToggle dark|light|system, stored per browser.
F-41 Instant feel: TanStack Query cache, WS events patch cache, prefetch ticket on card hover, optimistic mutations.
F-42 Motion: cards glide (layout anim), panel spring-in, comments/notifications fade-up, pulsing working dot, skeletons first load only.
F-43 Cmd palette Ctrl+K, keyboard shortcuts, focus rings, AA contrast.
F-44 Responsive; PWA (home screen, push). Later optional Expo app reusing shared packages.
F-45 Inbox (Posteingang): start page on phones, grouped by "Rückfragen" (open agent questions, answer inline), "Freigaben" (designs awaiting approval: view/approve), "Bereit zum Testen" (tickets in test column). Project switcher in header; sections show counts; skeleton, empty and error states.

## Build & delivery

F-50 GitHub Actions: lint, typecheck, tests + coverage gate on push/PR; on release build server image → ghcr.io (version + latest), Windows .exe (electron-builder) attached to release. Mac/Linux later.
F-51 docker-compose.yml + .env.example; migrations on start.
F-52 Local app: autostart, update check with prompt (version + changelog, "Jetzt aktualisieren"/"Später"), waits for running agents.
F-53 Install docs: server/Portainer, Nginx sample, connect machine, update, backup.

## Pages

P-01 Board (HIVE-131: no backlog column, "Backlog N" link to the backlog list view `/p/:key/backlog`; on mobile under "Mehr") · P-02 Ticket panel · P-03 Question form (in ticket) · P-04 Orchestrator chat · P-05 Notifications · P-06 Command palette · P-07 Login/2FA · P-08 Projects + create wizard · P-09 Project settings (agents, columns, limits, run location, doc) · P-10 Machines · P-11 Token usage (route `/p/:key/usage` and `/usage`: per day, per ticket, points vs tokens with median from 3 finished tickets, by role/model; preview before start in the ticket, HIVE-127) · P-12 Docs view · P-13 Mobile views.
