# API

Alle Endpunkte liegen unter `/api` und brauchen eine Sitzung mit bestandener Zwei-Faktor-Prüfung, außer wo „öffentlich“ steht. Fehler kommen als JSON `{ statusCode, message }`, Meldungen auf Deutsch. Eingaben werden mit den zod-Schemas aus `packages/shared` geprüft.

## Login

| Methode und Pfad                    | Zweck                                            |
| ----------------------------------- | ------------------------------------------------ |
| `GET /auth/status` (öffentlich)     | `{ setupRequired }`                              |
| `POST /auth/setup` (öffentlich)     | Erstes Konto anlegen, nur einmal möglich         |
| `POST /auth/login` (öffentlich)     | `{ mfaRequired }`, setzt das Sitzungscookie      |
| `POST /auth/totp/verify`            | Zweiter Faktor für eine frische Sitzung          |
| `POST /auth/totp/setup`             | `{ otpauthUri, qrDataUrl }`                      |
| `POST /auth/totp/enable`            | Code bestätigen, alle anderen Sitzungen abmelden |
| `GET /auth/me`, `POST /auth/logout` | Konto, Abmelden                                  |
| `GET /health` (öffentlich)          | Status und Version                               |

## Board

| Methode und Pfad                                                           | Zweck                                                      |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /projects`, `POST /projects`                                          | Projekte auflisten, anlegen (`name`, `key`)                |
| `GET /projects/:key/board`                                                 | Projekt, Spalten, Tickets; `?tag=a&tag=b` filtert (UND, ohne Seitenlimit) |
| `GET /projects/:key/tags`                                                  | Eigene Tags des Projekts (Vorschläge)                      |
| `GET /projects/:key/settings`, `PATCH /projects/:key`                      | Einstellungen lesen, ändern                                |
| `POST /projects/:key/columns`, `PATCH /columns/:id`, `DELETE /columns/:id` | Spalten                                                    |
| `POST /projects/:key/tickets`                                              | Ticket anlegen                                             |
| `GET /tickets/:key`, `PATCH /tickets/:key`, `DELETE /tickets/:key`         | Ticket mit Kommentaren und Anhängen                        |
| `POST /tickets/:key/move`                                                  | `{ columnId, position }`                                   |
| `GET /tickets/:key/dependencies`, `POST /tickets/:key/dependencies`, `DELETE /tickets/:key/dependencies/:blocker` | Vorgänger („blockiert durch“); POST `{ blockedBy }`, 422 bei Zyklus, Selbstverweis oder fremdem Projekt. `POST /tickets/:key/runs` nimmt zusätzlich `force: true` (einmalige Übersteuerung) |
| `GET /projects/:key/tickets/search`                                        | `?q=&scope=archived\|active\|all`, Suche inkl. Archiv      |
| `POST /tickets/:key/restore`                                               | Archiviertes Ticket zurück in seine Spalte, optional `{ position }` |
| `POST /tickets/:key/archive`                                               | Von Hand archivieren; `{ stopRuns: true }` stoppt aktive Läufe, sonst 409 |
| `GET /settings`, `PATCH /settings`                                         | Global: `{ archiveAfterDays }` (ganze Zahl ab 1, Standard 14) |
| `POST /tickets/:key/comments`                                              | Kommentar                                                  |
| `DELETE /tickets/:key/comments/:id`                                        | Kommentar weich löschen (Autor/Admin; 403 Agent/fremd, 409 offene Rückfrage) |
| `POST /tickets/:key/comments/:id/restore`                                  | Wiederherstellen, nur innerhalb von 8 s (sonst 409)        |
| `POST /tickets/:key/attachments`                                           | Datei hochladen (multipart, Feld `file`, bis 20 MB)        |
| `GET /attachments/:id`                                                     | Datei abrufen                                              |
| `GET /notifications`, `POST /notifications/read`                           | Benachrichtigungen, `{ ids: [...] }` oder `{ ids: "all" }` |

**Code (HIVE-195):** `GET /tickets/:key/code` liefert für den Block „Code“ im Ticket-Detail Branch, Links (`branch`, `compare`, `commits`; `null` ohne Branch oder GitHub-Verbindung), Commit-Kurzinfo (`ahead`, `lastCommitAt`, `lastCommitMessage`) und die geänderten Dateien mit `status` (`new`, `changed`, `deleted`), `additions`, `deletions` und Link in den GitHub-Vergleich; `state` ist `ok`, `gone` (Branch gelöscht oder gemergt) oder `error`. GitHub kappt die Dateiliste bei 300 (`truncated`). Das MCP-Werkzeug `get_ticket` liefert dazu `branch`, `links` und `commits` (`ahead`, `lastCommitAt`, `lastCommitMessage`), bei GitHub-Fehlern `null` statt eines Fehlers. Vergleichsbasis ist die Basis-Branch des Projekts, sonst `dev`.

**Tags (HIVE-22):** Jedes Ticket trägt `tags` (eigene) und `systemTags` (vom Server). `PATCH /tickets/:key` und das MCP-Werkzeug `update_ticket` akzeptieren `tags` (Liste, ersetzt die bisherigen): kleingeschrieben, 1 bis 24 Zeichen (Buchstaben, Ziffern, Leerzeichen, `_ . -`), höchstens 10, Duplikate entfallen. „Rückfrage“ und „Freigabe“ sind reserviert und werden mit 400 abgelehnt. `get_board` (mit optionalem `tags`-Filter) und `get_ticket` liefern beide Felder. Spalten werden auch über den alten Namen „Rückfrage“ gefunden (`move_ticket`, `create_tickets`).

## Rechner

| Endpunkt                  | Zweck                                                                       |
| ------------------------- | --------------------------------------------------------------------------- |
| `GET /machines`           | Alle Rechner mit `online`, `appVersion`, `lastSeenAt`                       |
| `POST /machines`          | `{ name, token }`, Token aus der App (`hm_mt_…`), nur Hash wird gespeichert |
| `PATCH /machines/:id`     | `{ name }`                                                                  |
| `DELETE /machines/:id`    | Sperren, trennt sofort                                                      |
| `POST /machines/:id/ping` | `{ roundTripMs }`, 503 offline, 504 keine Antwort                           |
| `POST /machines/:id/cleanup` | Jetzt aufräumen (HIVE-129): `{ result: done\|busy, activeTickets?, health? }`; `busy`, solange ein Agent dort arbeitet |
| `POST /machines/:id/update` | App jetzt still aktualisieren: `{ result: installing\|current\|busy\|dev, version? }` |
| `GET /machines/:id/info`  | `{ appVersion, platform, hostname }` vom Rechner                            |

Tunnel: WebSocket `/api/machines/ws` mit `Authorization: Bearer <token>`. Der Server schickt `request` (`{ method, params }`), die App antwortet mit `response` (`{ ok, result }` oder `{ ok: false, error }`). Die App meldet sich mit `hello` (`{ appVersion }`) und hält die Verbindung mit `ping` offen. Schließcodes: 4401 Token unbekannt, 4403 gesperrt, 4409 durch neue Verbindung ersetzt.

## Agenten

| Endpunkt                                  | Zweck                                                    |
| ----------------------------------------- | -------------------------------------------------------- |
| `GET /queue`                              | `{ pausedUntil, running, queued, usageNote, … }`; `usageNote` nennt einen verworfenen, unplausiblen Wochenwert (HIVE-227) |
| `GET /projects/:key/runs`                 | aktive Läufe (wartend, laufend, Rückfrage) je Ticket     |
| `GET /tickets/:key/runs`                  | alle Läufe eines Tickets mit Tokens                      |
| `POST /tickets/:key/runs`                 | `{ role: "consultant" \| "developer" }` von Hand starten |
| `POST /runs/:id/stop`                     | Lauf stoppen                                             |
| `POST /tickets/:key/comments/:id/answers` | `{ answers }` auf eine Rückfrage, Ticket geht zurück     |

Über den Tunnel: Der Server schickt `run.start` (Ticket-Kontext, Rolle, Modell, Branch) und `run.stop`. Die App ruft `board.get_ticket`, `board.comment`, `board.update_ticket`, `board.set_points`, `board.move_status`, `board.attach_file`, `board.ask_user`, `board.request_permission` (`command`, `reason`; nur Entwickler, endet wartend) und am Ende `run.finished` (`done`, `failed`, `waiting`, `stopped`, `limited` mit `resetsAt`) auf. Jeder Aufruf nennt seinen Lauf; nur ein laufender Lauf dieses Rechners darf sein eigenes Ticket ändern.

## Server-Token und Run-Location

| Endpunkt                    | Zweck                                                                        |
| --------------------------- | ---------------------------------------------------------------------------- |
| `GET /server/claude-token`  | `{ present, updatedAt }`, nie der Token selbst                               |
| `PUT /server/claude-token`  | `{ token }` setzen oder ersetzen (Ausgabe von `claude setup-token`)          |
| `DELETE /server/claude-token` | Token löschen, Projekte mit `runLocation: "server"` fallen auf `local` zurück |
| `PATCH /projects/:key`      | `{ runLocation: "local" \| "server" }`, `server` nur mit hinterlegtem Token (sonst 400) |

Alle Endpunkte brauchen eine Sitzung. Der Token liegt nur verschlüsselt in der Tabelle `server_settings`. Läufe von Orchestrator und Consultant in Projekten mit `runLocation: "server"` starten im Serverprozess (`location: "server"` im Lauf, ohne Rechner); Entwickler-Läufe gehen weiter an den Rechner. Die Board-Werkzeuge sind dieselben wie im Tunnel, nur ohne Tunnel.

## Orchestrator-Chat

| Endpunkt                   | Zweck                                       |
| -------------------------- | ------------------------------------------- |
| `GET /orchestrator/chat`   | `{ messages, busy }`, ein Chat für den ganzen Server |
| `POST /orchestrator/chat`  | `{ body, projectKey? }`, startet einen Orchestrator-Lauf |
| `GET /projects/:key/chat`  | derselbe Chat wie oben                      |
| `POST /projects/:key/chat` | `{ body }`, wie oben mit `:key` als Kontextprojekt |

Der Chat gehört nicht mehr zu einem Projekt. Projektdokument, Board und Projekt-Regeln kommen aus dem Kontextprojekt: dem genannten `projectKey`, sonst dem Projekt der zuletzt benannten Nachricht, sonst dem ältesten Projekt. Gibt es kein Projekt, antwortet der Server mit 422. Bestehende Chats bleiben erhalten und stehen im gemeinsamen Verlauf.

| `GET /projects/:key/docs` | `{ projectDoc }` |
| `GET /projects/:key/docs/decisions` | `{ state: 'ok' \| 'empty' \| 'unavailable', items }`, Einträge mit `ticketKey` und `symbols`. `unavailable`, wenn Neo4j nicht erreichbar ist (Status 200, Ursache im Server-Log) |
| `GET /projects/:key/docs/search?q=` | `{ hits, stub }`. **Platzhalter:** `hits` ist leer und `stub` true, bis F-21 angebunden ist |
| `GET /projects/:key/docs/toc?depth=` | Themenbaum, `depth` 1 bis 8 (Standard 2; die Seite nutzt 8: Thema, Unterthema, sechs Überschriftenebenen). Die Agenten-Werkzeuge `doc_toc` und `docs.toc` bleiben bei höchstens 4 |
| `GET /projects/:key/docs/nodes/:id` | Details eines Eintrags (`node`, `related`), 404 wenn unbekannt. Der Text kommt ungekürzt, jeder verknüpfte Eintrag einmal (bis 200). `expand_doc` für Agenten, Orchestrator und Connector liefert dagegen höchstens 1500 Zeichen pro Aufruf und 20 Nachbarn. Parameter `offset` (Zeichen, Standard 0, negativ oder hinter dem Ende = Fehler); Antwort mit `truncated`, `totalLength`, `nextOffset` (`null` wenn vollständig) und `children` (`id`, Titel der direkten Unterabschnitte, max. 20) |

Werkzeuge des Orchestrators über den Tunnel: `board.list_tickets`, `board.list_attachments` (nur Metadaten und `attachment:`-Referenz, nur Tickets des eigenen Projekts), `board.read_ticket` (Werkzeug `get_ticket`, `full` für den ganzen Verlauf), `board.edit_ticket` (Werkzeug `update_ticket`, Felder wie `PATCH /tickets/:key`, nur eigenes Projekt), `board.create_tickets`, `board.start_agent`, `board.stop_agent` und (HIVE-148) `orch.<name>` für die Werkzeuge des MCP-Connectors (`ORCHESTRATOR_OPS` in `packages/shared`, ausgeführt mit dem Code von `McpToolsService`, beschränkt auf das Projekt des Laufs; kein Löschen, keine Updates, keine Servereinstellungen). Seine letzte Antwort kommt als `reply` in `run.finished` und erscheint im Chat.

## Agenten live (HIVE-24)

| Endpunkt | Zweck |
| --- | --- |
| `GET /projects/:key/wait-reasons` | Wartegrund je Ticketschlüssel (`type`, `text`, `detail`, `until`, `ticketKey`, `rank`, `since`); Tickets ohne Grund fehlen (HIVE-124) |
| `GET /tickets/:key/wait-reason` | `{ reason }` für ein Ticket, `null` ohne Grund |
| `GET /inbox/stuck` | hängende Tickets (Typ `stuck`) für den Posteingang |
| `GET /runs/active?project=KEY` | laufende und wartende Läufe aller (oder eines) Projekte mit `ticketKey`, `machineName`, `waitReason`, `live` (Tokens, Schritte, aktueller Schritt) |
| `GET /runs/:id/activity?after=ID` | Verlauf eines Laufs, älteste zuerst, ab einer bekannten Zeile. Für abgeschlossene Läufe ohne gespeichertes Protokoll `404` „Protokoll nicht mehr vorhanden“ |
| `GET /tickets/:key/runs` | Läufe eines Tickets, neueste zuerst; `activityAvailable` zeigt, ob das Protokoll noch gespeichert ist (HIVE-178). Je Lauf `inputTokens`, `outputTokens`, `cacheTokens` (getrennt) und `turns` (Züge, bei Altläufen 0). Das Ticket-Detail liefert in `usage` zusätzlich `cacheTokens` und `turns`, der Verbrauchsbericht `cache` je Ticket; der MCP-Befehl `get_ticket` je Lauf `neueTokens`, `cacheTokens`, `turns` (HIVE-182) |

Aufbewahrung (HIVE-178): Pro Ticket bleiben die Protokolle der letzten 5 Läufe (`RUN_ACTIVITY_KEEP`); ältere werden beim Start eines neuen Laufs gelöscht, laufende und wartende Läufe nie. Das Connector-Werkzeug `get_run_activity` nimmt dazu optional `runId` (ohne Angabe: letzter Lauf; unbekannte ID: Fehlermeldung).

Rechner → Server: `run.progress` mit `usage`, `turns`, `step` und neuen Einträgen, etwa alle 1,5 Sekunden. Live-Events: `run.upserted` (mit `live`) und `run.activity` (neue Einträge).

## Connector (MCP und OAuth)

| Endpunkt | Zweck |
| --- | --- |
| `POST /mcp` | MCP über Streamable HTTP (zustandslos). Nur mit `Authorization: Bearer hm_at_…`, sonst `401` mit `WWW-Authenticate: Bearer resource_metadata=…` |
| `GET /.well-known/oauth-protected-resource[/api/mcp]` | RFC 9728, ohne `/api`-Präfix |
| `GET /.well-known/oauth-authorization-server` | RFC 8414, ohne `/api`-Präfix |
| `POST /oauth/register` | Dynamic Client Registration (RFC 7591), nur öffentliche Clients. Redirects: https oder Loopback |
| `GET /oauth/authorize` | prüft Client und Redirect, leitet auf die Seite `/oauth/consent` |
| `GET /oauth/consent?…` | Anzeige für die Zustimmung (Sitzung nötig) |
| `POST /oauth/consent` | `{ params, allow, projectIds }` → `{ redirect }` mit `code` oder `error=access_denied` |
| `POST /oauth/token` | form-urlencoded: `authorization_code` (PKCE S256 Pflicht, Code 10 min, einmalig) oder `refresh_token` (rotiert). Access-Token 1 h, Refresh 30 Tage |
| `GET /oauth/grants`, `DELETE /oauth/grants/:id` | Verbundene Apps, trennen |

MCP-Werkzeuge: `get_project`, `pause_project`, `set_parallel_agents` (Max, optional Min), `set_agent_override`, `create_column`, `update_column`, `delete_column`, `delete_ticket`, `restore_ticket`, `search_tickets`, `list_machines`, `ping_machine`, `list_notifications`, `mark_notifications_read`, `search_docs`, `expand_doc`, `list_runs`, `get_consumption` (Verbrauch eines Zeitraums, HIVE-234; auch für den Orchestrator), `get_run_activity`, `list_projects`, `get_board`, `get_ticket`, `create_ticket`, `update_ticket`, `move_ticket`, `comment_ticket`, `list_open_questions`, `answer_question`, `start_agent`, `stop_agent`, `queue_state`, `ask_orchestrator`, `read_orchestrator_chat`. Jedes Werkzeug prüft die bei der Zustimmung gewählten Projekte.

Schlanke Abrufe (HIVE-236):

- `get_situation`: Lagebild in einem Aufruf. Rahmen (Pause, Maschinen, Versionen, CI, Budgets), alle Tickets mit Abweichungen als Kurzzeilen, „Fertig“ und Backlog nur als Zahl.
- `get_column(project, column, offset?, limit?)`: Tickets einer Spalte seitenweise als Kurzzeilen mit Gesamtzahl. Seitengröße Standard 20, Maximum 50.
- `view_image(ticket, attachment)`: liefert ein PNG/JPG-Anhang als Bild, verkleinert auf höchstens 1 MB. Ist ein JPG nach dem Verkleinern größer als 1 MB, kommt `413`; ein nicht lesbares PNG ergibt `415`. Der Orchestrator hat das Werkzeug nicht. Regel: Bilder nur nach ausdrücklicher Erlaubnis durch Sven im Gespräch ansehen, denn Bilder kosten viele Tokens.

## Releases (HIVE-128, HIVE-231)

Nur für Admins.

| Aufruf | Zweck |
|---|---|
| `GET /releases[?project=HIVE]` | Übersicht; jede Version in `versions` trägt `tickets` |
| `GET /releases/tickets?tag=<Tag>[&project=HIVE]` | Tickets einer Version: `{ tag, tickets: { features, fixes, count, incomplete } }`; `features`/`fixes` sind `[{ key, title, storyPoints }]` (Neu, Fehlerbehebungen); `incomplete: true` = aus Git nachgetragen, Zuordnung unsicher; 404 bei unbekannter Version |
| `POST /releases/dev` | Dev-Release starten (`{ confirm: true }`); speichert dabei die Tickets des Protokolls |

Die Zuordnung Version → Tickets wird beim Start des Releases gespeichert (Key, Titel, Typ, Punkte) und bekommt den Tag, sobald die Version veröffentlicht ist. Umbrella-Tickets zählen nicht.

## Design-Entwürfe (HIVE-33)

| Aufruf | Zweck |
|---|---|
| `GET /projects/:key/design[?ref=<Branch>]` | `{ drafts: [{ id, name, path, previewUrl, screenshots }], syncedAt, fileCount, syncError, stand }`; `syncError` nennt auch Schreibfehler des Servers; `stand` = `{ source: github\|machine, ref, commit, fallbackReason, machineDiffers? }` (HIVE-133); `ref` liest den Ticket-Branch von GitHub (auch bei `draft`, `file`) |
| `POST /projects/:key/design/sync` | „Jetzt abgleichen“: der Server fragt die App per `design.collect`, `{ ok, error }` |
| `GET /projects/:key/design/draft?path=` | `{ html }` eines Entwurfs, lokale Stylesheets eingebettet |
| `GET /projects/:key/design/file?path=` | Vorschaubild (png, jpg, webp) |
| `GET /projects/:key/design/tokens` | `{ json, css }`, nur lesbar |
| `POST /projects/:key/design/:draft/screenshots` | Multipart `file` (PNG, JPEG, WebP, ≤ 10 MB) |
| `GET /projects/:key/design/:draft/screenshots/:name` | Screenshot |

Tunnel (Rechner → Server): `design.sync` mit `{ repoPath, files, present }`. `files` sind die geänderten Dateien (`encoding` `utf8` oder `base64`), `present` listet alle Pfade, die im Repo noch liegen; alles andere löscht der Server. Pfade sind relativ zu `design/`, nur Zeichen aus `A-Z a-z 0-9 . _ - Leerzeichen`, kein `..`, nur erlaubte Endungen. Der Rechner muss dem Projekt zugeordnet sein und `repoPath` muss stimmen. Server → Rechner: `design.collect` `{ repoPath, force? }` stößt einen Sync an.

## Live-Events

WebSocket `/api/events`, gleiche Sitzung wie die API. Nachrichten haben die Form `{ id, type: "event", payload: { name, data } }`:

`project.upserted`, `column.upserted`, `column.deleted`, `ticket.upserted`, `ticket.deleted`, `tickets.reordered`, `comment.created`, `attachment.created`, `notification.created`, `notifications.read`, `machine.upserted`, `run.upserted`, `queue.changed`, `chat.message`.

Die Oberfläche antwortet auf `ping` mit `pong` (Keep-alive).
