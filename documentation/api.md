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
| `POST /tickets/:key/comments`                                              | Kommentar                                                  |
| `POST /tickets/:key/attachments`                                           | Datei hochladen (multipart, Feld `file`, bis 20 MB)        |
| `GET /attachments/:id`                                                     | Datei abrufen                                              |
| `GET /notifications`, `POST /notifications/read`                           | Benachrichtigungen, `{ ids: [...] }` oder `{ ids: "all" }` |

## Live-Events

WebSocket `/api/events`, gleiche Sitzung wie die API. Nachrichten haben die Form `{ id, type: "event", payload: { name, data } }`:

`project.upserted`, `column.upserted`, `column.deleted`, `ticket.upserted`, `ticket.deleted`, `tickets.reordered`, `comment.created`, `attachment.created`, `notification.created`, `notifications.read`.

Die Oberfläche antwortet auf `ping` mit `pong` (Keep-alive).
