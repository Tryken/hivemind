# Progress (≤30 lines, overwrite each session)

Milestone: M3 done → M3b (board scale) next, then M4 (agent runner)
Done M3:

- shared: machine schemas, token format `hm_mt_…`, tunnel messages (request/response/hello), close codes
- server: machines module (register by pasted token, rename, revoke + kick, ping, info), MachineHub relay (100% cov), gateway `/api/machines/ws` with Bearer auth, early-message queue, migration 0002 (app_version), project ↔ machine validation
- local-agent: token generate/store (safeStorage), TunnelClient (backoff, 15 s retry while unregistered, keep-alive, RPC handlers; 100% cov), settings window shows/copies/regenerates token
- web: P-10 machines page (live status, add, test, rename, revoke), machine select in project settings, palette entry
- docs: installation (connect a machine), bedienung, api, architektur
- Verified in a real browser + real tunnel client against Postgres 16 (register → online → ping → assign)
- Design canvas "Hivemind Seiten" (P-01..P-13): https://claude.ai/artifact/E4ie9QJtYEEkNdPFWjj4dm
  Next: M3b first item (virtualized columns), see roadmap
  Open issues:
- Canvas artboard P-10 still shows the old flow (token shown by server); update to "paste token from app"
- Web shell still uses the header; canvas proposes a sidebar (waiting for user OK)
- Electron main (tray wiring) only smoke-tested via build, not run on Windows yet
