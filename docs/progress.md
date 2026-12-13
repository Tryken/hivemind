# Progress (≤30 lines, overwrite each session)

Milestone: M9 agent flow v2 (concept: docs/konzept-m9.md, order there). Package A (MCP connector) built.
Done M9-A:

- server: OAuth 2.1 authorization server (src/oauth: DCR, authorize → web consent, token with PKCE S256, rotating refresh, grants list/revoke), discovery at /.well-known/* (outside /api), PUBLIC_URL optional, migration 0008
- server: MCP endpoint POST /api/mcp (src/mcp, stateless Streamable HTTP, 14 tools across projects, per-grant project scope, comments as "Claude (Connector)"), RunControlService shared with REST
- web: /oauth/consent page (login first, project choice, loopback warning), Sicherheit › Verbundene Apps, login returns to `from`
- coverage: src/oauth/** and src/mcp/** enforced at 100%
- verified with the real MCP SDK client (discovery, DCR, PKCE, browser login + consent, tool calls, project scope)
- deps: @modelcontextprotocol/sdk 1.32.2 in server, zod 3.25.76 everywhere

Docs view (HIVE-75): user docs updated (Inhalt/TOC, Suche, Doku neu aufbauen); the rebuild itself must be run once by a human against a live Neo4j, not done by the agent.

Next: deploy (tag pre-release), Sven adds the connector in Claude; then M9 package J (updater + Entscheidungen bugs), then B (approvals, tags; WIP was on branch wip/freigabe-tags, now gone from the remote).
Open issues:

- Connector needs Hivemind reachable over https from Anthropic's egress range 160.79.104.0/21
- Docs › Entscheidungen errors in production (cause unknown, see concept J)
- Web shell still uses the header; canvas proposes a sidebar (waiting for user OK)
