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
DATABASE_URL=postgres://hivemind:hivemind@localhost:5432/hivemind APP_SECRET=ein-langes-geheimnis-mit-32-zeichen COOKIE_SECURE=auto pnpm --filter @ab/server dev
```

Web-Oberfläche: `pnpm --filter @ab/web dev`, dann http://localhost:5173. Vite leitet `/api` inklusive WebSocket an den Server auf Port 3000 weiter.

## Befehle

| Befehl                                 | Wirkung                                                        |
| -------------------------------------- | -------------------------------------------------------------- |
| `pnpm test`                            | Alle Tests                                                     |
| `pnpm test:cov`                        | Tests mit Abdeckung; unter 80 % (Login: 100 %) schlägt es fehl |
| `pnpm lint`, `pnpm typecheck`          | Prüfungen                                                      |
| `pnpm --filter @ab/server db:generate` | Neue Migration aus `src/db/schema.ts` erzeugen                 |
| `pnpm --filter @ab/server db:renumber` | Migrationsnummer ist auf der Basis schon vergeben: setzt `drizzle/` auf `origin/<Basis>` zurück, legt deine Migrationen mit den nächsten freien Nummern neu an (SQL unverändert) und erzeugt den passenden Snapshot. Bricht ohne Änderung ab bei Konfliktmarkern in `schema.ts` oder einer drizzle-kit-Rückfrage |
| `pnpm --filter @ab/ui gen:tokens`      | CSS-Variablen aus `design/tokens.json` neu erzeugen            |
| `pnpm --filter @ab/server build`       | Server-Bundle `dist/main.js`                                   |
| `pnpm --filter @ab/local-agent start`  | Lokale App starten                                             |

## Tests

- Server-Tests laufen gegen eine echte Postgres-Engine im Prozess (PGlite), mit den echten Migrationen. Docker ist dafür nicht nötig.
- Web-Tests nutzen Vitest und Testing Library mit gemocktem `fetch` (`src/test-utils.tsx`).

### Screenshot-Tests (UI)

Playwright prüft Login, 2FA, Board, Einstellungen und Ticket-Detail (API gemockt, Reduced Motion, dunkles Theme, 1280×800): `pnpm --filter @ab/web e2e`.

- Referenzen der App liegen je Betriebssystem unter `apps/web/e2e/__screenshots__/<platform>/`. Die Linux-Bilder entstehen mit dem manuellen Workflow `update-screenshots`, nicht lokal unter Windows. Der CI-Job `screenshots` läuft erst, wenn diese Bilder im Repo liegen, und schlägt dann bei Abweichung fehl. Der Workflow committet die neuen Referenzen zuerst und führt danach `pnpm --filter @ab/web e2e` als Prüfschritt aus: Ein echter Testfehler (nicht der Bildvergleich) macht den Lauf rot, die Bilder bleiben trotzdem auf dem Branch.
- Übersichtsbilder für die Durchsicht vieler Screenshots: `pnpm --filter @ab/web sheets [muster]` legt je vier Screenshots (bzw. Entwürfe) mit Dateinamen in ein Bild unter `apps/web/e2e/_sheets/` (nicht im Git). Das Muster filtert die Dateinamen, z. B. `-hell`. Nutzt das Playwright-Chromium des Repos, keine zusätzlichen Pakete.
- Jede Ansicht gibt es dunkel und hell (HIVE-258). Die Playwright-Projekte heißen `dunkel` und `hell`, helle Bilder tragen den Zusatz `-hell` (`board.png`, `board-hell.png`). Nur ein Theme testen: `pnpm --filter @ab/web e2e --project=hell`. In der CI laufen beide Themes als zwei parallele Jobs. Der Workflow `update-screenshots` sammelt die Bilder beider Jobs ein und committet sie in einem Schritt. Ist einer der beiden Jobs rot, ist der ganze Lauf rot.
- Entwurfs-Referenzen: `pnpm --filter @ab/web e2e:design` rendert `design/drafts/*.dc.html` (Login, Board, Einstellungen; hell und dunkel) nach `apps/web/e2e/__design__/`. Komponenten aus `bundle.js` erscheinen ohne `support.js` teils leer, die Bilder zeigen Layout, Farben und Abstände.
- Schnellbild: `pnpm --filter @ab/web shot <seite> [--viewport handy|desktop] [--zustand leer|fehler|laden]` schreibt `.shots/<name>.png` (z. B. `board-handy-leer.png`) mit den Mock-Daten aus `e2e/mock-api.ts`. Seiten: `login`, `2fa`, `board`, `settings`, `machines`, `ticket-detail`. Unbekannte Werte brechen mit der Liste der gültigen Werte und Exit-Code 1 ab. Der Befehl schreibt nie nach `__screenshots__`. Einmalig nötig: `pnpm exec playwright install chromium`. `.shots/` ist in `.gitignore`.
- Windows-App (HIVE-257): `pnpm --filter @ab/local-agent e2e` baut die App und startet sie mit Playwright (`_electron.launch()`, unter Linux mit `xvfb-run -a`). Der Testmodus `HM_E2E` ersetzt Server, Tray und Schlüsselbund durch Platzhalter. Fenster: Kopplung, Status, Einstellungen, Werkzeuge, Update-Hinweis, Fehlerzustand, je dunkel und hell. Bilder: `apps/web/e2e/__screenshots__/linux/app-<fenster>.png` (hell mit `-hell`), erzeugt vom Workflow `update-screenshots`. Das Tray-Menü wird nicht fotografiert. Die Bilder zeigen den Fensterinhalt ohne Windows-Rahmen und gelten nur für Linux.
- UI-Tickets: Der Entwickler hängt einen Screenshot der fertigen Seite neben den passenden Entwurf an.

### Perf-Test großes Board

Misst Scroll- und Drag-Frames (rAF) sowie den First Paint beim zweiten Aufruf mit 2.000 Tickets und 500 Kommentaren. Läuft nicht in `pnpm test`.

1. Einmalig: `pnpm i` und `pnpm --filter @ab/web exec playwright install chromium`.
2. Dev-DB, Server und `pnpm --filter @ab/web dev` wie oben starten.
3. Seed: `PERF_SEED_CONFIRM=1 DATABASE_URL=postgres://…@localhost:5432/hivemind_dev pnpm perf:seed`. Das Projekt `PERF` wird gelöscht und mit immer gleichen Daten neu angelegt.
4. Test: `PERF_USER=… PERF_PASSWORD=… pnpm perf:test` mit einem Nutzer ohne 2FA. Viewport 1920×1080, Ergebnis in der Konsole und in `apps/web/perf-report/board.json`.

Schutzabfrage: Der Seed bricht ab, wenn der Host nicht localhost/127.0.0.1 ist, der Datenbankname weder `dev` noch `test` enthält oder `PERF_SEED_CONFIRM=1` fehlt. Die URL wird nicht ausgegeben.

Ohne `PERF_ENFORCE=1` werden die Werte nur geloggt. Mit `PERF_ENFORCE=1` gelten Median ≤ 16,7 ms, p95 ≤ 20 ms und First Paint < 300 ms. Das ist kein CI-Gate, die Werte hängen von der Hardware ab.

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
