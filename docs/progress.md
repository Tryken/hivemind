# Progress (≤30 lines, overwrite each session)

Milestone: M5 chat done (runs on the machine) → next: server-side runner with setup-token (F-16), image refs, then M3b leftovers / M6
Done M5 (chat): ChatService + chat_messages (migration 0004), orchestrator runs bypass limit and project pause, tools create/list/start/stop, reply into chat, ChatPage P-04, board link + palette.
Done M4:

- shared: agent config, runs, run.start/run.finished, question form schemas, board tool schemas
- server: runs module (RunsService, QueueService 100% cov: parallel limit, 5h pause, offline requeue, hand-over consultant → developer), board tools over the tunnel, answers endpoint, runs API, migration 0003
- local-agent: RunManager (Agent SDK 0.3.326, board MCP tools, ask_user ends run waiting, limit → limited), permissions policy (100%), git worktree per ticket, tunnel requests; version + update button; pre-release aware updates
- web: run status on cards, Agenten section (start/stop, tokens), question form, 5h pause badge
- Verified end-to-end in a real browser with a scripted SDK (consultant → question → answer → developer → screenshot → Bereit zum Testen)
- Earlier: M3 machines/tunnel, M3b paging, design canvas https://claude.ai/artifact/E4ie9QJtYEEkNdPFWjj4dm
  Next: tag a pre-release, first real run on Windows with Claude Code login; then M5
  Open issues:
- Real Agent SDK run not yet executed (no Claude login here); packaging of SDK in the exe unverified until CI + Windows test
- agents.yaml in repo not read yet (config comes from defaults/project)
- Web shell still uses the header; canvas proposes a sidebar (waiting for user OK)
