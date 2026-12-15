# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 done; mobile + UX package (HIVE-98..122) merged and released. Next: GitHub connection (HIVE-123).
Last session (2026-12-15): released v0.1.0-dev.48 to .51; server and Windows app update themselves (dev.51 verified on server and app).

- dev.48: root cause of the broken dependency cache fixed (`git worktree remove` followed NTFS junctions and emptied the shared cache; `removeAllModules` runs first, see decisions.md).
- dev.50: HIVE-121 (phone header: theme toggle as icons, search icon only, "Strg K" hidden below `sm`) and HIVE-122 (app start cleans merged worktrees, old dep caches, `.hm-trash`).
- dev.51: HIVE-134 (phone without a project could not reach the project list: `/` redirects to the inbox, so "Projekte" and the Posteingang tab now use `/projekte` and `/posteingang`; dimmed Board/Chat lead to the list).
- In "Bereit zum Testen": HIVE-121, HIVE-134. HIVE-106 (Artifact spike) stays in "In Arbeit": needs Sven's claude.ai login, setup-token is not enough.
- Caveats: HIVE-104 review did not read the 100 % coverage of `apps/server/src/push/` itself (only global gates). HIVE-111 has no danger zone (no server API); leave-guard misses sidebar/back navigation.
- Ideas filed in "Freigabe" (no agent until Sven moves them; UI tickets via "Neu" so consultant routes them to the designer):
  HIVE-123 GitHub connection (token, ci_status, run_workflow; unblocks 128, 132, 133), HIVE-124 wait reason + stall detection,
  HIVE-125 acceptance checklist, HIVE-126 quick create + undo, HIVE-127 usage page, HIVE-128 releases page, HIVE-129 machine health,
  HIVE-130 screenshot tolerance bug, HIVE-131 backlog, HIVE-132 CI display on board, HIVE-133 design/docs read from GitHub.

Next (Sven):
1. Test HIVE-121 (header at 390/360 px) and HIVE-134 (project list without a project) on the phone, then move them to "Fertig". Gap: spec F-45 names a project switcher in the inbox, not built.
2. Move wanted tickets from "Freigabe" to "Neu" (UI) or "Bereit"; recommended start: HIVE-123, then 124, 125, 126.

Notes:
- Releases are manual (repo variable disables auto dev release): push tag vX.Y.Z-dev.N or run "Release"; server and app update themselves within 15-25 min.
- Never delete worktree or cache trees with PowerShell `Remove-Item -Recurse` (follows junctions); use node `fs.rm`, `cmd rmdir` or git.
- Screenshot CI rewrites a reference only if more than 1 % of pixels differ (HIVE-130): delete stale reference images on the branch to force regeneration.

Open issues:
- Server has no Claude token (claudeTokenSet false): Orchestrator/Consultant run on the project machine.
- e2e visual mock returns [] for /usage, so reference images show "undefined laufen" in the sidebar footer.
- Remote URL of the local clone embeds a GitHub token; move it to a credential helper.
- Follow-up (HIVE-139): GitHub token expiry (header github-authentication-token-expiration) not shown; server needs column + migration first.
- App update to dev.51 stalled (temp download stuck at 227 KB, forced update_app returned 502); restarting the app from the tray fixed it. Cause unknown; a black window showed once on restart.
