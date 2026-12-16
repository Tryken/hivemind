# Konzept M9: Agenten-Ablauf v2

Abgestimmt mit Sven am 2026-12-11. Ziel: Hivemind baut sich selbst, ohne dass Tickets liegen bleiben,
ohne dass halbe Arbeit verloren geht und ohne dass Fehler ungeprüft nach `dev` rutschen.
Kurzfassung als Checkliste: `docs/roadmap.md`, Block M9.

## Reihenfolge

| # | Paket | Warum zuerst |
|---|-------|--------------|
| 1 | MCP-Connector (A) | Sven steuert das Board aus dem Claude-Chat, auch per Sprache; hilft beim Weiterbauen sofort |
| 2 | Updater-Bug, Entscheidungen-Bug (J) | klein, stört jeden Release |
| 3 | Freigaben, Tags, Spalte „Rückfrage / Freigabe“ (B) | Tickets bleiben sonst an gesperrten Befehlen hängen |
| 4 | Checkpoint bei Abbruch, Live-Statistik, Token-Budget (C) | keine verlorene Arbeit, Kosten im Blick |
| 5 | CodeGraph im Worktree, Voraussetzungs-Check (D) | spart Tokens bei jedem Ticket |
| 6 | Reviewer-Rolle, Modell nach Storypunkten (E) | ersetzt den Direkt-Merge des Entwicklers |
| 7 | Ticket-Typ Story/Bug, Abhängigkeiten (F) | |
| 8 | Orchestrator liest und ändert Tickets (G) | |
| 9 | Design-Bereich, Designer-Rolle, UI-Abgleich (H) | größter Block |
| 10 | Zentraler Claude-Token (I) | |

## A. MCP-Connector

Hivemind bekommt einen MCP-Server unter `https://<dein-host>/api/mcp` (Streamable HTTP). Er gilt für
alle Projekte, auf die der angemeldete Nutzer Zugriff hat.

**Werkzeuge**

- `list_projects`: Key, Name, Anzahl offener Tickets, offene Rückfragen.
- `get_board(project)`: Spalten mit ihren Tickets (Key, Titel, Punkte, Agentenstatus).
- `get_ticket(ticket, full?)`: erst Kurzfassung (Beschreibung, Spalte, letzter Kommentar, offene Frage),
  mit `full` alle Kommentare. Anhänge nur als Liste, nie als Inhalt.
- `create_ticket(project, title, description, column?, priority?, storyPoints?)`
- `update_ticket(ticket, title?, description?, priority?, storyPoints?)`
- `move_ticket(ticket, column, position?)`: Spalte per Name.
- `comment_ticket(ticket, text)`
- `list_open_questions(project?)`: alle offenen Rückfragen (später auch Freigaben) über alle Projekte,
  mit Frage, Typ und Antwortmöglichkeiten.
- `list_stalled_tickets(project)`: Tickets in einer Agenten-Spalte ohne Lauf und ohne Wartegrund seit
  mindestens 15 Min (HIVE-180), mit Key, Spalte, Dauer, letztem Lauf und letztem Kommentar.
- `answer_question(ticket, answers)`: beantwortet die offene Rückfrage, der Agent macht danach weiter.
- `start_agent(ticket, role)`, `stop_agent(ticket)`, `queue_state()`
- `ask_orchestrator(project, message)`: schreibt in den Orchestrator-Chat; die Antwort kommt später
  und lässt sich mit `read_orchestrator_chat(project)` lesen.

Alles, was über den Connector geschrieben wird, steht im Verlauf als „Claude (Connector)“.

**Anmeldung (OAuth 2.1, wie der Claude-Connector es verlangt)**

1. Ohne Token antwortet `/api/mcp` mit `401` und
   `WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource/api/mcp"`.
2. Discovery: `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728, `resource` = exakte MCP-URL)
   und `/.well-known/oauth-authorization-server` (RFC 8414) mit `registration_endpoint`,
   `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`.
3. Claude registriert sich per Dynamic Client Registration (`POST /api/oauth/register`, JSON).
   Erlaubte Redirects: `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`
   und Loopback (`http://localhost/…`, `http://127.0.0.1/…`, Port egal) für Claude Code.
4. `GET /api/oauth/authorize` leitet auf die Hivemind-Seite „Zugriff erlauben“. Dort meldest du dich
   wie gewohnt mit Passwort und Zwei-Faktor an, siehst den Namen des Clients und den Host, zu dem
   zurückgeleitet wird, und wählst „Alle Projekte“ oder einzelne Projekte. Erlauben oder Ablehnen.
5. `POST /api/oauth/token` (form-urlencoded): Code gegen Token tauschen (PKCE S256 Pflicht, Code
   10 Minuten gültig, einmal nutzbar) und Refresh mit Rotation. Access-Token 1 Stunde, Refresh-Token
   30 Tage. Ungültiger Refresh gibt `invalid_grant`.
6. Tokens werden nur als SHA-256 gespeichert. Unter Einstellungen › Verbundene Apps siehst du jede
   Verbindung (Client, Projekte, zuletzt benutzt) und kannst sie widerrufen.

Voraussetzung: Dein Hivemind ist per HTTPS aus dem Internet erreichbar, weil Claude den Server aus
Anthropics Cloud anspricht (Absender-IPs 160.79.104.0/21).

**Einrichten:** in Claude unter Einstellungen › Connectors › Custom › Web die URL `https://<host>/api/mcp`
eintragen, „Verbinden“, bei Hivemind anmelden, erlauben. Einmal, danach in jedem Chat verfügbar.
Claude Code: `claude mcp add --transport http hivemind https://<host>/api/mcp`, danach `/mcp` zum Anmelden.

## B. Freigaben und Tags

- Stößt der Entwickler auf einen gesperrten Befehl, ruft er `request_permission(command, reason)` auf,
  statt aufzugeben. Das Ticket geht in die Spalte „Rückfrage / Freigabe“ (eine Spalte für beides).
- Du klickst „Erlauben“ (der Befehlsanfang kommt in die Projektliste) oder „Ablehnen“. Danach läuft
  der Agent weiter. Über den Connector genauso.
- Neue Standardbefehle: `pnpm install`, `pnpm i`, `pnpm add`, `pnpm build`, `pnpm test:cov`,
  `pnpm db:generate`, `pnpm exec playwright`. `git push` bleibt nicht freigebbar.
- Tickets bekommen Tags. Systemtags „Rückfrage“ und „Freigabe“ zeigen, warum ein Ticket wartet;
  eigene Tags (Bug, UI, Server …) kannst du setzen und danach filtern.

## C. Robustheit

- **Checkpoint:** Bricht ein Lauf ab (Stopp, Fehler, 5h-Limit), macht die App einen Zwischen-Commit
  „HIVE-12: WIP“ und pusht den Ticket-Branch (nie `dev`). Der Server schreibt einen Übergabe-Kommentar:
  Grund, geänderte Dateien, letzter Schritt. Der nächste Lauf startet vom Stand des Branches.
- **Live-Statistik:** Tokens bis jetzt, laufender Timer, aktueller Schritt („führt Tests aus“),
  etwa alle 5 Sekunden. Nach dem Lauf die Gesamtdauer.
- **Token-Budget:** Liegt ein Lauf deutlich über der Schätzung, stoppt er und fragt dich.

## D. Werkzeuge der Agenten

- **CodeGraph:** Heute fehlt er im Worktree immer (`.codegraph` ist ignoriert, der Worktree ist frisch).
  Neu: Index beim Anlegen des Worktrees mitkopieren, sonst einmal `codegraph init`, danach pro Lauf
  nachziehen. Prompts: zuerst CodeGraph, dann Grep/Read.
- **Voraussetzungs-Check** in den App-Einstellungen: Git, Node, pnpm, CodeGraph, Claude-Login, Repo-Pfad,
  jeweils mit Version, bei Fehlen der Installationsbefehl zum Kopieren und „Erneut prüfen“.
  Tray-Symbol warnt. Die App installiert selbst nichts.

## E. Review statt Direkt-Merge

- Der Entwickler pusht nur noch seinen Branch.
- Neue Rolle Reviewer: prüft den Diff gegen die Akzeptanzkriterien, lässt `test:cov` laufen, merged
  bei Grün nach `dev`, löscht Worktree und Branch, schiebt das Ticket weiter. Findet er etwas, geht das
  Ticket mit Kommentar zurück an den Entwickler.
- Modell nach Storypunkten, pro Rolle einstellbar: z. B. Reviewer Haiku, ab 5 Punkten Sonnet;
  Entwickler Sonnet, ab 8 Punkten Opus.

## F. Tickets

- **Typ Story oder Bug**, an Symbol und Farbe erkennbar, filterbar. Bugs mit Vorlage (Schritte,
  erwartet, tatsächlich); der Entwickler schreibt bei Bugs zuerst einen Test, der den Fehler zeigt.
- **Abhängigkeiten** „blockiert durch“ 1..n Tickets: startet erst, wenn alle fertig und gemergt sind.
  Setzen können Orchestrator, Consultant und du. Kreisprüfung. Schloss auf der Karte
  („wartet auf HIVE-12“). „Trotzdem starten“ übersteuert einmalig und wird im Verlauf vermerkt.

## G. Orchestrator

`get_ticket` (gestuft wie beim Connector) und `update_ticket` (Beschreibung, Tags, Abhängigkeiten).

## H. Design

- Entwürfe und Design-Tokens liegen im Repo unter `design/`. Die App synchronisiert den Ordner zum
  Server; Hivemind zeigt die Entwürfe pro Projekt im abgeschotteten iframe mit Vorschaubildern.
- Tickets verweisen auf Entwürfe („Design: P-02“). Der Entwickler liest nur diesen Entwurf und die
  Tokens, ändert Design-Dateien nie und hängt einen Screenshot seiner Umsetzung neben den Entwurf.
- Neue Rolle Designer: nur er (und du) ändert Design-Dateien. Neue oder geänderte Seiten laufen
  Designer → deine Freigabe (Änderungswünsche gehen zurück, Vorher/Nachher) → Entwickler.
  Gestaltungsfragen des Entwicklers gehen zuerst an den Designer, nur echte Entscheidungen an dich.
- **UI-Abgleich:** Seite für Seite gegen die Entwürfe angleichen, danach Screenshot-Tests pro Seite
  in der CI.

## I. Zentraler Claude-Token

Einmal auf dem Server hinterlegt (verschlüsselt), über den Tunnel an registrierte, nicht gesperrte
Rechner geschickt, dort nur im Speicher, als Umgebungsvariable an `claude.exe`. Pro Rechner abschaltbar.
Nur für eigene Rechner.

## J. Bugs

- **Updater:** Die App sieht ein Release, bevor `latest.yml` und die exe hochgeladen sind (404, Exception
  unter „Software aktualisieren“). Fix: Release als Entwurf anlegen, erst nach allen Dateien
  veröffentlichen; die App zeigt bei fehlenden Dateien „Update wird noch gebaut“ und prüft später.
- **Entscheidungen:** Fehler in Produktion trotz gesetztem `NEO4J_PASSWORD`. Gegen echtes Neo4j 5
  nachstellen, Ursache loggen, verständlichen Hinweis statt Rohfehler.
