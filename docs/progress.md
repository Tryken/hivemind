# Progress (≤30 lines, overwrite each session)

Milestone: M2 done → M3 (machines + tunnel) next, then M4
Done M2:

- Server: board API (projects, columns, tickets with dense positions, move, comments), attachments (multipart, DATA_DIR, safe inline types), notifications (list/read; created by runner later), project settings, browser WS /api/events with session cookie
- Web: router, auth gate, setup/login/2FA pages, projects, board (dnd-kit, optimistic move, layout anim), ticket panel (markdown, points, priority, comments, attachments), column add/rename/delete, notification bell, Ctrl+K palette, project settings (P-09 basics)
- documentation/ (German user docs) + README
- Verified in a real browser against Postgres 16 (setup, 2FA, login, drag, panel, upload, palette, settings)
  Next: M3 first item (machine tokens), see roadmap
  Open issues:
- Panel has no tabs yet (single scroll); fine for now
- Notifications are only produced once agents exist (M4)
