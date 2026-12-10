# Progress (≤30 lines, overwrite each session)

Milestone: M1 done (API level) → next M2
Done:

- Server: zod config, Drizzle schema for all core tables + migration 0000_init, PGlite for tests
- Auth F-32: setup (first account only), login (argon2id, lockout 5/15min), TOTP setup/enable/verify, session cookie (sha256 stored), global guard, @Public/@AllowPendingMfa. 100% coverage in src/auth.
- Prod: esbuild+SWC bundle (dist/main.js), server serves web dist with SPA fallback, Dockerfile, docker-compose (server, postgres, neo4j), .env.example, docs/install.md
- local-agent: Electron tray skeleton, settings window, autostart, update prompt (F-52), electron-builder NSIS
- CI: + docker build check. Release (tag v\*): ghcr image + Windows exe on the release
  Verified locally: bundle against real Postgres 16 (setup/me/static). Not verified: docker build (Docker Hub blocked in dev sandbox) and Windows exe build → first CI/tag run.
  Next: M2 first item; start with login/2FA UI (P-07) since API exists.
  Open issues:
- Attachments volume mounted at /app/data, no upload code yet (M2)
- NEO4J\_\* env passed but unused until M6
