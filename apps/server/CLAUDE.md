# server

- One Nest module per domain (auth, projects, tickets, machines, agents, notifications, docs). Controllers thin, logic in services.
- DB only via Drizzle repos; migrations via `pnpm db:generate` then `pnpm db:migrate`. Never edit generated migration meta.
- Validate all input with zod schemas from `packages/shared`.
- WS: one gateway for browsers (events), one for machines (RPC). Every message typed in shared protocol.
- Critical (100% coverage): auth, 2FA, machine tokens, relay, queue/limit.
- Never log tokens, passwords, TOTP secrets.
