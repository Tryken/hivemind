# local-agent

- Electron main = tray + wss client + runner; no heavy UI (small settings window only).
- Runner: one Agent SDK process per ticket run, cwd = project folder, tools/dirs from the project settings on the server. Kill on stop/limit; write state to ticket first.
- Board-tools MCP server here; proxies calls to server over the tunnel.
- Block agent access to: Library/, Temp/, \*.meta (Unity), node_modules, .git internals, files outside project.
- Tool output to agents: results/errors only, never full logs. Screenshots → attach_file, never into model context.
- Claude credentials: use existing Claude Code login; optional token in OS keychain.
