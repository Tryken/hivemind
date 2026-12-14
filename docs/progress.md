# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 done; now fixing what the first real use showed (design area, docs view, screenshots, UX).
Last session (2026-12-14), merged to dev, all green (pnpm verify, lint, coverage):

- HIVE-107 Server could not write /app/data (volume root-owned, image ran as node): docker-entrypoint.sh hands the folder to node, sets HOME, falls back to root with a warning; design sync errors and attachment errors now name the cause (Design page, get_project.design.syncError, attach_file).
- HIVE-108 Docs view: entries with subsections fold open, full text (expand full:true, toc depth 8), related entries clickable. Agent tools unchanged.
- HIVE-109 Designer asks via ask_user form (Freigabe: Passt so / Änderungen nötig + Anmerkungen), not a comment.

Next (Sven, in this order):
1. Update the server image (webhook; auto dev release builds it after green CI). The Docker build and container start are NOT tested locally (Docker was not running). Old volume: one-time `docker exec -u 0 <server-container> chown -R node:node /app/data` if the entrypoint did not fix it.
2. Check Design page / get_project.design (fileCount > 0), then "Jetzt abgleichen".
3. Approve HIVE-98 (mobile drafts); that releases HIVE-99..102, 104 and the UX tickets HIVE-110 (nav), 111 (settings sections), 112 (ticket detail).
4. HIVE-113 (agent screenshots without context, runner refuses Read on images) is not blocked.
5. HIVE-106 spike (Artifact tool) needs a local test with claude.ai login; setup-token is not enough.

Open issues:
- Server has no Claude token (claudeTokenSet false): Orchestrator/Consultant run on the project machine.
- e2e visual mock returns [] for /usage, so reference images show "undefined laufen" in the sidebar footer.
- Remote URL of the local clone embeds a GitHub token; move it to a credential helper.
