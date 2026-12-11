# Decisions (one line each: date · topic · decision · why)

2026-12-10 · stack · TS everywhere, pnpm+turbo monorepo · one language, shared types
2026-12-11 · doc-graph errors · GET docs/decisions answers 200 `{state: ok|empty|unavailable, items}`; cause (HTTP status / Neo4j code, never the password) goes to the server log; schema is retried on next access; real-Neo4j test via `pnpm --filter @ab/server test:neo4j` with plain docker (no testcontainers dep), skipped in `pnpm test` · raw errors reached the UI, one-shot ensureSchema never recovered, FakeGraph tests hid Cypher problems
2026-12-10 · web · @tanstack/react-virtual 3.11.2 virtualizes columns with >50 loaded cards · renders only visible cards, headless, works with dnd-kit SortableContext
2026-12-10 · server · NestJS on Fastify · structure + guards/gateways, fast
2026-12-10 · db · Postgres + Drizzle; Neo4j Community for doc graph with projectId · typed SQL; graph+vector in one
2026-12-10 · code index · CodeGraph MCP (not own Tree-sitter) · 25+ languages solved, local, auto-sync
2026-12-10 · claude auth · subscription via official Claude Code/Agent SDK, API-key switch per project · rules may change
2026-12-10 · agents · developer always local; orchestrator/consultant local or server · files needed locally only
2026-12-10 · local app · Electron tray, no Docker · needs direct access to folders, git, Unity
2026-12-10 · delivery · Windows exe first, Mac/Linux later · current need
2026-12-10 · server tooling · SWC (unplugin-swc for vitest, @swc-node/register for dev) · Nest DI needs decorator metadata, esbuild drops it
2026-12-10 · tokens · design/tokens.json is source; packages/ui generates tokens.css + Tailwind preset mapping to CSS vars · one source, theme switch via data-theme
2026-12-10 · db tests · PGlite runs real migrations in-process · no Docker needed for tests
2026-12-10 · auth · argon2id (@node-rs/argon2, prebuilt), otpauth + qrcode, session token hashed in DB, in-memory lockout · single-node, OWASP baseline
2026-12-10 · server build · esbuild bundle with SWC onLoad plugin · keeps decorator metadata, one file + prod node*modules via pnpm deploy
2026-12-10 · web delivery · server serves web/dist, Nest NotFound filter → index.html · one container
2026-12-10 · local app · Electron 33 + electron-builder NSIS + electron-updater (GitHub provider), settings as JSON in userData · token to OS keychain later (M3)
2026-12-10 · web ui · own small component set on Tailwind tokens instead of shadcn CLI · registry not reachable from dev sandbox, same look via tokens
2026-12-10 · web libs · react-router 6, dnd-kit, framer-motion, react-markdown+remark-gfm, lucide-react, zustand · drag/drop, motion, markdown, icons, UI state
2026-12-10 · tailwind · keep default 4px spacing scale (equals space-\* tokens) · sizes like h-10 need it
2026-12-10 · columns · position not unique in DB · reorder in one transaction without constraint juggling
2026-12-10 · docs · documentation/ for humans (German), docs/ stays agent memory · different readers
2026-12-10 · ui · Seitenentwürfe im Claude-Design-Canvas „Hivemind Seiten“ (https://claude.ai/artifact/E4ie9QJtYEEkNdPFWjj4dm), Seitenleiste statt Kopfzeile als Navigation · Vorlage für P-01..P-13
2026-12-10 · tunnel · local app generates the machine token (hm_mt* + 32 random bytes), user pastes it into the server UI; server stores sha256 only · matches F-31, secret never leaves the PC except over wss
2026-12-10 · local-agent · token stored with Electron safeStorage (DPAPI), not keytar · no native dep, keytar is archived
2026-12-10 · deps · local-agent adds ws 8.18.0 (same as server) · browser WebSocket cannot send an Authorization header
2026-12-10 · tunnel · rejected token (4401/4403) retried every 15 s instead of giving up · registering in the UI connects without restarting the app
2026-12-10 · deploy · DB password via PGPASSWORD instead of inside DATABASE_URL; secrets as hex · base64 secrets contain / + = and broke the URL in Portainer
2026-12-10 · auth · COOKIE_SECURE=auto (default): Secure flag follows request protocol via trustProxy; UI explains a dropped cookie · login over http silently failed
2026-12-10 · local-agent · Agent SDK 0.3.326 (>3 weeks old) loaded via dynamic import, shipped unbundled with its peers (@anthropic-ai/sdk, @modelcontextprotocol/sdk, zod) as app dependencies · SDK is ESM and carries the native Claude Code binary
2026-12-10 · orchestrator · runs on the project's machine like other agents (no file tools), ignores parallel limit and project pause, one queued run per project reads all new messages · chat must answer quickly; server runner with setup-token follows
2026-12-10 · server runner (F-16) · Claude setup-token stored once per instance in table server_settings, AES-256-GCM via common/crypto (key from APP_SECRET), write-only API (present + updatedAt), clear text only in memory for one run and handed to the SDK via env CLAUDE_CODE_OAUTH_TOKEN, scrubbed from everything the run reports · token belongs to the server setup; changing APP_SECRET makes it unreadable, the run aborts with a token-free message
2026-12-10 · server runner (F-16) · run loop (RunManager) and permission policy moved to packages/shared (subpath exports @ab/shared/runner and /permissions, node-only); server runs orchestrator and consultant in-process, developer always local; projects.run_location local|server · one implementation means same tools and policy (F-11); no worktree on the server
2026-12-10 · deps · @anthropic-ai/claude-agent-sdk 0.3.326 added to apps/server (same version as local-agent, dynamic import, external in the bundle) · the server runner executes the Agent SDK itself
2026-12-10 · agents · developer auto-merges: fetch + merge origin/<base>, retest, then only `git push origin HEAD:<base>` allowed (autoMerge, default on) · ticket branches piled up locally unmerged; interim until a review/PR flow exists
2026-12-10 · doc-graph · Neo4j via its HTTP transaction API (fetch), no neo4j-driver dependency; projectId enforced centrally in DocGraphRepository (guard rejects unscoped Cypher) · Community has one database only; no new dep to install/audit
2026-12-10 · archive · Fertig tickets are archived after N days (global in app_settings, project override archive_after_days, default 14); restore allowed (back to Fertig, doneAt reset); hourly setInterval job with one conditional UPDATE, tickets with an active run are skipped · no new dependency, idempotent across instances (HIVE-3)
2026-12-10 · agents · record_decision only for developer/consultant; orchestrator gets read-only search_docs/expand_doc · decisions need ticket and code context, orchestrator writes would fill the graph with unreviewed entries
2026-12-10 · embeddings · built-in local hashing embedder (word + char-trigram, 384 dims) behind `Embedder`, cosine ranking in the server per project · runs offline with zero install size; a neural model (e.g. ONNX) can replace it later, decision pending
2026-12-10 · docs-view · Markdown via react-markdown without rehype-raw plus skipHtml instead of the new dependency rehype-sanitize; search behind port DOC_SEARCH as stub (stub:true, no hits) · raw HTML is never rendered, F-21 only swaps the provider
2026-12-10 · perf-test · Playwright (@playwright/test, Chromium) as dev dependency in apps/web, own run `pnpm perf:test`, not part of `pnpm test` · real browser frames (rAF) and navigation timing are not measurable in jsdom
2026-12-10 · perf-seed · `pnpm perf:seed` aborts unless DATABASE_URL is localhost/127.0.0.1 with a DB name containing dev/test AND PERF_SEED_CONFIRM=1 is set; message never contains the URL · seed deletes project PERF and must never hit a production DB
2026-12-10 · server runner · Claude Code child process gets an allow-listed environment (PATH, home, temp, proxy) plus the token; run.finished is delivered once · APP_SECRET/DATABASE_URL must not reach the agent process; a retry loop kept the clear-text token in memory for up to 30 min after a stop
2026-12-11 · process · agent flow v2 agreed as concept (M9): approvals, tags, dependencies, reviewer merges, design area + designer, central token, MCP connector via OAuth · Hivemind should build itself; agents got stuck on blocked commands
2026-12-11 · mcp · MCP connector on the server: @modelcontextprotocol/sdk 1.32.2 (Streamable HTTP, stateless), own OAuth 2.1 server (DCR, PKCE S256, rotating refresh, sha256-only tokens, consent with normal login + 2FA, per-project scope) · Claude's custom connectors need OAuth with DCR/CIMD; no extra auth library needed for this small flow
2026-12-11 · deps · zod 3.24.1 → 3.25.76 everywhere · MCP SDK peer needs zod ^3.25 (imports zod/v4); API unchanged
2026-12-11 · queue · start order: orchestrator, then ticket priority, then age; developer start moves ticket to In Arbeit, questions return to the role's trigger column; app installs pnpm deps in fresh worktrees (no electron binary) · urgent tickets waited behind old ones; agents lost minutes and tokens on pnpm i
2026-12-11 · agents · live activity log per run (HIVE-24): runner sends run.progress every ~1.5 s (masked, cut), server keeps last 2000 lines per run for 30 days, Agenten page + ticket log + MCP list_runs/get_run_activity · Sven must see what every agent is doing, in detail
2026-12-11 · tokens · noisy agent commands (pnpm test/lint/typecheck/build/install/add) are rewritten in canUseTool to run through a filter script (summary + failures only); narrow-testing and partial-read rules in prompts; consultant maxTurns 10 (HIVE-40) · runs cost 200k–1.4M tokens, mostly re-sent full logs
2026-12-11 · release · manual Release run (workflow_dispatch, bump dev/patch/minor/major) computes the next tag (.github/scripts/next-version.mjs), tags with GITHUB_TOKEN and builds · Claude's environment cannot push tags; Sven wants releases started from the chat
2026-12-11 · mcp · connector may run the board (pause, parallel agents, columns, delete/restore tickets, machines status/ping, notifications, docs) but never read or change tokens or configuration · Sven: Claude should be allowed almost everything except tokens and direct configuration
2026-12-11 · db · reviewer enum value via drizzle migration 0010; the Review column stays an idempotent step after the migrations · drizzle runs pending migrations in one transaction and Postgres cannot use a new enum value in that same transaction
2026-12-11 · agents · developer and reviewer always may run git fetch, git merge origin/<base>, git merge --abort and plain pnpm install, regardless of the config; developer merges the base into the ticket branch before pushing · HIVE-28 had dropped git merge from the developer, so merge conflicts sent back by the reviewer could never be fixed
2026-12-11 · mcp · connector may read versions (server, latest release, apps) and all settings of server and app, but of tokens and passwords only whether they are set · Sven wants Claude to check that updates worked and how things are configured
2026-12-11 · update · developer setting auto-update (server: column server_settings.auto_update, 5-min check, pauses new starts, triggers when idle, webhook timeout counts as under way; app: installs without asking when no agent runs, hourly check) · Sven no longer wants to update server and app by hand after every dev release
2026-12-11 · update · app updates always install silently (NSIS /S via quitAndInstall(true, true)); connector may force server/app updates only when auto-update is on there · Sven: no installer window; Claude should be able to roll out dev builds
