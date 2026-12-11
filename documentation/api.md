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
| `GET /projects/:key/board`                                                 | Projekt, Spalten, Tickets                                  |
| `GET /projects/:key/settings`, `PATCH /projects/:key`                      | Einstellungen lesen, ändern                                |
| `POST /projects/:key/columns`, `PATCH /columns/:id`, `DELETE /columns/:id` | Spalten                                                    |
| `POST /projects/:key/tickets`                                              | Ticket anlegen                                             |
| `GET /tickets/:key`, `PATCH /tickets/:key`, `DELETE /tickets/:key`         | Ticket mit Kommentaren und Anhängen                        |
| `POST /tickets/:key/move`                                                  | `{ columnId, position }`                                   |
| `GET /projects/:key/tickets/search`                                        | `?q=&scope=archived\|active\|all`, Suche inkl. Archiv      |
| `POST /tickets/:key/restore`                                               | Archiviertes Ticket zurück nach Fertig                     |
| `GET /settings`, `PATCH /settings`                                         | Global: `{ archiveAfterDays }` (ganze Zahl ab 1, Standard 14) |
| `POST /tickets/:key/comments`                                              | Kommentar                                                  |
| `POST /tickets/:key/attachments`                                           | Datei hochladen (multipart, Feld `file`, bis 20 MB)        |
| `GET /attachments/:id`                                                     | Datei abrufen                                              |
| `GET /notifications`, `POST /notifications/read`                           | Benachrichtigungen, `{ ids: [...] }` oder `{ ids: "all" }` |

## Rechner

| Endpunkt                  | Zweck                                                                       |
| ------------------------- | --------------------------------------------------------------------------- |
| `GET /machines`           | Alle Rechner mit `online`, `appVersion`, `lastSeenAt`                       |
| `POST /machines`          | `{ name, token }`, Token aus der App (`hm_mt_…`), nur Hash wird gespeichert |
| `PATCH /machines/:id`     | `{ name }`                                                                  |
| `DELETE /machines/:id`    | Sperren, trennt sofort                                                      |
| `POST /machines/:id/ping` | `{ roundTripMs }`, 503 offline, 504 keine Antwort                           |
| `GET /machines/:id/info`  | `{ appVersion, platform, hostname }` vom Rechner                            |

Tunnel: WebSocket `/api/machines/ws` mit `Authorization: Bearer <token>`. Der Server schickt `request` (`{ method, params }`), die App antwortet mit `response` (`{ ok, result }` oder `{ ok: false, error }`). Die App meldet sich mit `hello` (`{ appVersion }`) und hält die Verbindung mit `ping` offen. Schließcodes: 4401 Token unbekannt, 4403 gesperrt, 4409 durch neue Verbindung ersetzt.

## Agenten

| Endpunkt                                  | Zweck                                                    |
| ----------------------------------------- | -------------------------------------------------------- |
| `GET /queue`                              | `{ pausedUntil, running, queued }`                       |
| `GET /projects/:key/runs`                 | aktive Läufe (wartend, laufend, Rückfrage) je Ticket     |
| `GET /tickets/:key/runs`                  | alle Läufe eines Tickets mit Tokens                      |
| `POST /tickets/:key/runs`                 | `{ role: "consultant" \| "developer" }` von Hand starten |
| `POST /runs/:id/stop`                     | Lauf stoppen                                             |
| `POST /tickets/:key/comments/:id/answers` | `{ answers }` auf eine Rückfrage, Ticket geht zurück     |

Über den Tunnel: Der Server schickt `run.start` (Ticket-Kontext, Rolle, Modell, Branch) und `run.stop`. Die App ruft `board.get_ticket`, `board.comment`, `board.update_ticket`, `board.set_points`, `board.move_status`, `board.attach_file`, `board.ask_user` und am Ende `run.finished` (`done`, `failed`, `waiting`, `stopped`, `limited` mit `resetsAt`) auf. Jeder Aufruf nennt seinen Lauf; nur ein laufender Lauf dieses Rechners darf sein eigenes Ticket ändern.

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
| `GET /projects/:key/chat`  | `{ messages, busy }`                        |
| `POST /projects/:key/chat` | `{ body }`, startet einen Orchestrator-Lauf |
| `GET /projects/:key/docs` | `{ projectDoc }` |
| `GET /projects/:key/docs/decisions` | `{ state: 'ok' \| 'empty' \| 'unavailable', items }`, Einträge mit `ticketKey` und `symbols`. `unavailable`, wenn Neo4j nicht erreichbar ist (Status 200, Ursache im Server-Log) |
| `GET /projects/:key/docs/search?q=` | `{ hits, stub }`. **Platzhalter:** `hits` ist leer und `stub` true, bis F-21 angebunden ist |
| `GET /projects/:key/docs/nodes/:id` | Details eines Eintrags (`node`, `related`), 404 wenn unbekannt |

Werkzeuge des Orchestrators über den Tunnel: `board.list_tickets`, `board.list_attachments` (nur Metadaten und `attachment:`-Referenz, nur Tickets des eigenen Projekts), `board.create_tickets`, `board.start_agent`, `board.stop_agent`. Seine letzte Antwort kommt als `reply` in `run.finished` und erscheint im Chat.

## Live-Events

WebSocket `/api/events`, gleiche Sitzung wie die API. Nachrichten haben die Form `{ id, type: "event", payload: { name, data } }`:

`project.upserted`, `column.upserted`, `column.deleted`, `ticket.upserted`, `ticket.deleted`, `tickets.reordered`, `comment.created`, `attachment.created`, `notification.created`, `notifications.read`, `machine.upserted`, `run.upserted`, `queue.changed`, `chat.message`.

Die Oberfläche antwortet auf `ping` mit `pong` (Keep-alive).
