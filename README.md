# Hivemind

Selbst gehostetes Kanban-Board, auf dem KI-Agenten Tickets abarbeiten. **Tickets sind das Gedächtnis, Agenten sind austauschbar:** Jeder Agentenlauf startet frisch mit genau dem Kontext, den er braucht (Projektdokument, Ticket, Code-Graph), statt einen immer volleren Chatverlauf mitzuschleppen.

![Board](documentation/bilder/board.png)

## Was Hivemind kann

| Bereich                                                                          | Stand            |
| -------------------------------------------------------------------------------- | ---------------- |
| Login mit Passwort und Zwei-Faktor (Authenticator-App)                           | fertig           |
| Projekte, frei definierbare Spalten, Tickets mit Drag and Drop                   | fertig           |
| Ticket-Panel: Markdown-Beschreibung, Storypoints, Priorität, Kommentare, Anhänge | fertig           |
| Live-Updates in allen offenen Tabs, Benachrichtigungen, Befehlspalette (Strg+K)  | fertig           |
| Hell, Dunkel, System; Projekteinstellungen mit Projektdokument                   | fertig           |
| Lokale App (Windows) im Infobereich, Update mit Rückfrage                        | Grundgerüst      |
| Verschlüsselter Tunnel zwischen Server und Rechner                               | in Arbeit (M3)   |
| Agenten: Consultant, Entwickler, Orchestrator, Rückfrage-Formular                | geplant (M4, M5) |
| Code-Graph (CodeGraph) und Doku-Graph (Neo4j)                                    | geplant (M6)     |

Der genaue Plan steht in [docs/roadmap.md](docs/roadmap.md), die Feature-Liste in [docs/spec.md](docs/spec.md).

## So hängt alles zusammen

```
Browser ──https──▶ Nginx ──▶ Hivemind-Server (Docker) ──▶ PostgreSQL, Neo4j
                                   ▲
                                   │ wss, ausgehend vom Rechner, Token pro Rechner
                                   │
                          Lokale App auf deinem Rechner ──▶ Claude Code, Git, CodeGraph, Unity
```

Der Server ist Board, Datenbank und Oberfläche. Die eigentliche Arbeit am Code passiert auf deinem Rechner. Mehr dazu in [documentation/architektur.md](documentation/architektur.md).

## Schnellstart

**Server:** `docker-compose.yml` als Portainer-Stack anlegen, Variablen aus `.env.example` setzen, starten. Danach im Browser das Konto anlegen und die Zwei-Faktor-Anmeldung einrichten. Details: [documentation/installation.md](documentation/installation.md).

**Lokale App:** `Hivemind-Setup-<version>.exe` vom GitHub-Release installieren, Server-Adresse und Rechner-Token eintragen.

## Dokumentation

| Dokument                                      | Inhalt                                                               |
| --------------------------------------------- | -------------------------------------------------------------------- |
| [Installation](documentation/installation.md) | Server mit Portainer, Nginx, erster Start, lokale App, Backup        |
| [Bedienung](documentation/bedienung.md)       | Board, Tickets, Tastenkürzel, Benachrichtigungen, Einstellungen      |
| [Architektur](documentation/architektur.md)   | Bausteine, Datenfluss, Sicherheit, warum Tickets das Gedächtnis sind |
| [Entwicklung](documentation/entwicklung.md)   | Lokal starten, Tests, Codestruktur, Arbeiten mit Claude Code         |
| [Releases](documentation/releases.md)         | Version taggen, Docker-Image, Windows-Installer, Updates             |
| [Server-Updates](documentation/server-updates.md) | Update-Button, Portainer-Webhook, Sicherheit                     |
| [API](documentation/api.md)                   | REST-Endpunkte und Live-Events                                       |

## Lizenz

Noch offen.
