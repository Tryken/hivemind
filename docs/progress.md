# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 done; now fixing what the first real use showed (design area, docs view, screenshots, UX).
Last session (2026-12-15): released v0.1.0-dev.47, server and Windows app updated.

- HIVE-107 Server could not write /app/data (volume root-owned, image ran as node): docker-entrypoint.sh hands the folder to node; CI now starts the image on a root-owned volume. Confirmed live: design 35 files, synced, no error.
- HIVE-108 Docs view: subsections fold open, full text, related entries clickable (web page not checked live, login is Sven's).
- HIVE-109 Designer asks via ask_user form (Passt so / Änderungen nötig + Anmerkungen); seen only with the next designer run.
- HIVE-113 (agents, overnight): `pnpm --filter @ab/web shot <seite>`, Read on images refused unless tag bild-ansehen; in Bereit zum Testen.

Next (Sven):
1. Approve HIVE-98 (mobile drafts); that releases HIVE-99..102 and the UX tickets HIVE-110 (nav), 111 (settings sections), 112 (ticket detail).
2. Test HIVE-113, HIVE-105, HIVE-103 (PWA; releases HIVE-104).
3. HIVE-106 spike (Artifact tool) needs a local test with claude.ai login; setup-token is not enough.

Notes:
- Releases are manual (repo variable disables auto dev release): push tag vX.Y.Z-dev.N or run "Release"; the server then updates itself.
- Attachment upload not exercised live yet (same data folder as design; CI test writes to it).

Open issues:
- Server has no Claude token (claudeTokenSet false): Orchestrator/Consultant run on the project machine.
- e2e visual mock returns [] for /usage, so reference images show "undefined laufen" in the sidebar footer.
- Remote URL of the local clone embeds a GitHub token; move it to a credential helper.
