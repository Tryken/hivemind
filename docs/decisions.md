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
