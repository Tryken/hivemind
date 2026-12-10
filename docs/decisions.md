# Decisions (one line each: date · topic · decision · why)

2026-12-10 · stack · TS everywhere, pnpm+turbo monorepo · one language, shared types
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
