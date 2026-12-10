# Entwicklung

## Voraussetzungen

Node 22, pnpm 10, PostgreSQL 16 (lokal oder per Docker).

## Lokal starten

```
pnpm i
docker run -d --name hm-pg -e POSTGRES_USER=hivemind -e POSTGRES_PASSWORD=hivemind -e POSTGRES_DB=hivemind -p 5432:5432 postgres:16-alpine
```

Server (`apps/server`) mit Umgebungsvariablen starten:

```
DATABASE_URL=postgres://hivemind:hivemind@localhost:5432/hivemind APP_SECRET=ein-langes-geheimnis-mit-32-zeichen COOKIE_SECURE=false pnpm --filter @ab/server dev
```

Web-Oberfläche: `pnpm --filter @ab/web dev`, dann http://localhost:5173. Vite leitet `/api` inklusive WebSocket an den Server auf Port 3000 weiter.

## Befehle

| Befehl                                 | Wirkung                                                        |
| -------------------------------------- | -------------------------------------------------------------- |
| `pnpm test`                            | Alle Tests                                                     |
| `pnpm test:cov`                        | Tests mit Abdeckung; unter 80 % (Login: 100 %) schlägt es fehl |
| `pnpm lint`, `pnpm typecheck`          | Prüfungen                                                      |
| `pnpm --filter @ab/server db:generate` | Neue Migration aus `src/db/schema.ts` erzeugen                 |
| `pnpm --filter @ab/ui gen:tokens`      | CSS-Variablen aus `design/tokens.json` neu erzeugen            |
| `pnpm --filter @ab/server build`       | Server-Bundle `dist/main.js`                                   |
| `pnpm --filter @ab/local-agent start`  | Lokale App starten                                             |

## Tests

- Server-Tests laufen gegen eine echte Postgres-Engine im Prozess (PGlite), mit den echten Migrationen. Docker ist dafür nicht nötig.
- Web-Tests nutzen Vitest und Testing Library mit gemocktem `fetch` (`src/test-utils.tsx`).

## Codestruktur

```
apps/server/src     auth/ board/ events/ notifications/ db/ (Schema, Migrationen)
apps/web/src        api/ (Abfragen) board/ (reine Logik) pages/ components/ stores/ ui/ live/
apps/local-agent    src/electron (Hauptprozess), src/*.ts (testbare Logik), static/ (Einstellungsfenster)
packages/shared     Schemas und Typen für alle
packages/ui         Tokens → CSS-Variablen und Tailwind-Vorlage
design/             Designsystem (Quelle der Tokens)
docs/               Arbeitsdateien für Claude Code (Spec, Roadmap, Stand, Entscheidungen)
documentation/      Diese Dokumentation
```

## Arbeiten mit Claude Code

Das Repo ist für Claude Code vorbereitet: `CLAUDE.md` (kurz, wird immer geladen), je App eine eigene kleine `CLAUDE.md`, `docs/progress.md` als Gedächtnis zwischen Sitzungen, die Befehle `/next` und `/wrap` sowie der Helfer `test-runner`. Pro Sitzung ein Roadmap-Punkt, dann `/wrap` und `/clear`.
