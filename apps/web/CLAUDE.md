# web

- Server state only via TanStack Query hooks in `src/api/`; WS events patch cache (`queryClient.setQueryData`), never refetch whole board.
- UI state (panel, filters) in Zustand stores in `src/stores/`.
- Components: shadcn base, styled with `packages/ui` tokens. Names/props mirror `design/` reference (TicketCard, SidePanel, QuestionForm…).
- Motion: layout animations for cards, durations/easings from tokens. Honor `prefers-reduced-motion`.
- Each route: skeleton (first load only), empty, error. Prefetch ticket on card hover.
- Tests: Vitest + Testing Library; E2E Playwright in `e2e/`.
