# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 done; mobile + UX package (HIVE-98..120) merged, waiting for Sven's test.
Last session (2026-12-15): released v0.1.0-dev.48 and v0.1.0-dev.49; server and Windows app update themselves.

- Root cause of the broken dependency cache (25+ rebuilds, 18-min installs): `git worktree remove` followed NTFS junctions and emptied the shared cache after every merge. Fixed in dev.48 (`removeAllModules` before the remove, see decisions.md).
- Merged and in "Bereit zum Testen": HIVE-100 (phone board), 102 (inbox umbrella), 104 (web push, node:crypto instead of web-push), 111 (settings sections), 112 (ticket detail), 114 (git lock), 119, 120. Done: 99, 101, 110, 115..118.
- HIVE-104: the review did not read the 100 % coverage of `apps/server/src/push/` on its own; it only passed the global gates.
- HIVE-111: no danger zone (archive/delete) because the server has no API for it; leave-guard does not catch sidebar/back navigation.
- New bugs waiting for approval in "Freigabe": HIVE-121 (phone header overlaps), HIVE-122 (old caches, worktrees, .hm-trash).

Next (Sven):
1. Test the phone flow: inbox, board with one column, ticket detail fullscreen, bottom bar, PWA install, push.
2. Approve HIVE-121 and HIVE-122 (move to "Bereit").
3. HIVE-106 spike (Artifact tool) needs a local test with claude.ai login; setup-token is not enough.

Notes:
- Releases are manual (repo variable disables auto dev release): push tag vX.Y.Z-dev.N or run "Release"; the server then updates itself.
- Never delete worktree or cache trees with PowerShell `Remove-Item -Recurse` (follows junctions); use node `fs.rm`, `cmd rmdir` or git.

Open issues:
- Server has no Claude token (claudeTokenSet false): Orchestrator/Consultant run on the project machine.
- e2e visual mock returns [] for /usage, so reference images show "undefined laufen" in the sidebar footer.
- Remote URL of the local clone embeds a GitHub token; move it to a credential helper.
