# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 done; mobile + UX package (HIVE-98..122) released; GitHub connection (HIVE-123) merged.
Last session (2026-12-15): released v0.1.0-dev.48 to .51 (verified); v0.1.0-dev.52 tagged on 705e11f (CI green), not yet verified on server and app.

- dev.48-51: dependency-cache root cause (NTFS junctions, `removeAllModules` first); HIVE-121 phone header; HIVE-122 app-start cleanup; HIVE-134 phone project list.
- dev.52 = HIVE-123, six sub-tickets merged: 135 schema + additive `0024_github_accounts.sql`, 136 accounts API + "Token prüfen", 137 project binding + repo list,
  138 tools `ci_status`/`run_workflow` + `checkCiAccess` + screenshot workflow rebase, 139 web (server card "GitHub-Accounts", project section "GitHub"), 140 docs.
- `apps/server/src/github/**` is a 100 % critical path (`vitest.config.ts`). The token never leaves the server (tunnel gets none).
- Agents get `ci_status`/`run_workflow` once the server runs dev.52 and the project has account + repository set. Planned, not built: rebase of existing ticket branches.
- Follow-ups in "Freigabe": HIVE-141 token expiry (column + migration), HIVE-142 `run_workflow` inputs (Release needs `bump`).
- Ideas in "Freigabe" (no agent until Sven moves them; UI tickets via "Neu" for the designer): HIVE-124 wait reason, 125 acceptance checklist,
  126 quick create, 127 usage page, 128 releases page, 129 machine health, 130 screenshot tolerance bug, 131 backlog, 132 CI on board, 133 design/docs from GitHub.
  128, 132, 133 are unblocked now. HIVE-106 (Artifact spike) stays in "In Arbeit": needs Sven's claude.ai login.

Next (Sven):
1. After dev.52 is live: add a GitHub account (Server settings), pick account + repository (Project settings > GitHub), press "Token prüfen".
2. Move wanted tickets from "Freigabe" to "Neu" (UI) or "Bereit"; recommended: HIVE-130, 124, 125, 126.

Notes:
- Releases are manual (repo variable disables auto dev release): push tag vX.Y.Z-dev.N; server and app update themselves within 15-25 min.
- Never delete worktree or cache trees with PowerShell `Remove-Item -Recurse` (follows junctions); use node `fs.rm`, `cmd rmdir` or git.
- Screenshot CI rewrites a reference only if more than 1 % of pixels differ (HIVE-130): delete stale references on the branch to force regeneration.

Open issues:
- Server has no Claude token (claudeTokenSet false): Orchestrator/Consultant run on the project machine.
- e2e visual mock returns [] for /usage, so reference images show "undefined laufen" in the sidebar footer.
- Remote URL of the local clone embeds a GitHub token; move it to a credential helper.
- Reviewers saw a first full `pnpm verify` abort (output cut off) on HIVE-137 and 139, single packages green, CI green. Cause unproven.
- dev.51 app update stalled once (`update_app` returned 502); a restart from the tray fixed it.
