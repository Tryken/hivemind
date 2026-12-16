# Architektur

## Grundidee

Agenten verlieren in langen Sitzungen den Überblick, weil der Kontext vollläuft. Hivemind dreht das um: Das Wissen liegt in Tickets, Kommentaren, Anhängen, dem Projektdokument und zwei Graphen. Jeder Agentenlauf startet frisch und holt sich nur, was er für genau dieses Ticket braucht.

## Bausteine

| Baustein          | Technik                                                                | Aufgabe                                                  |
| ----------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| Web-Oberfläche    | React, Vite, Tailwind, TanStack Query, Zustand, dnd-kit, Framer Motion | Board, Tickets, Chat, Einstellungen                      |
| Server            | NestJS auf Fastify, Drizzle, PostgreSQL                                | API, Live-Events, Login, Warteschlange                   |
| Doku-Graph        | Neo4j Community                                                        | Entscheidungen, Features, Verknüpfungen zum Code (ab M6) |
| Lokale App        | Electron (Infobereich), Claude Agent SDK, CodeGraph                    | Agenten ausführen, Dateien, Git, Unity                   |
| Gemeinsames Paket | TypeScript, zod                                                        | Schemas und Typen für alle Teile                         |
| UI-Paket          | Design-Tokens                                                          | Farben, Abstände, Schrift, Bewegung aus dem Designsystem |

Alles liegt in einem Monorepo (pnpm, Turborepo): `apps/web`, `apps/server`, `apps/local-agent`, `packages/shared`, `packages/ui`.

## Datenfluss im Board

1. Die Oberfläche lädt Board und Tickets einmal und hält sie im Speicher (TanStack Query).
2. Änderungen wie Verschieben werden sofort im Speicher angewendet und dann an den Server geschickt.
3. Der Server speichert und sendet ein Live-Event über WebSocket (`/api/events`) an alle offenen Oberflächen.
4. Die Oberflächen patchen ihren Speicher mit dem Event. Neu geladen wird nichts.

## Sicherheit

- **Login:** Passwort als Argon2id-Hash, Zwei-Faktor per TOTP, Sperre nach fünf Fehlversuchen für 15 Minuten.
- **Sitzung:** zufälliges Token im Cookie (`httpOnly`, `SameSite=Strict`, `Secure` in Produktion). In der Datenbank liegt nur der SHA-256-Hash.
- **Zwei-Faktor-Geheimnis:** mit AES-256-GCM verschlüsselt, Schlüssel aus `APP_SECRET`.
- **Anhänge:** nur angemeldet abrufbar. Nur ungefährliche Typen (PNG, JPEG, GIF, WebP, Text, PDF) werden im Browser angezeigt, alles andere wird heruntergeladen.
- **Rechner:** Die lokale App baut die Verbindung (wss) von sich aus auf, zu Hause muss kein Port offen sein. Sie erzeugt ihr Token selbst und speichert es mit der Verschlüsselung des Betriebssystems. Der Server kennt nur den SHA-256-Hash. Jeder Rechner ist einzeln sperrbar, gesperrte Verbindungen werden sofort getrennt.
- **Claude-Connector:** eigener OAuth-2.1-Server in Hivemind. Claude registriert sich selbst (öffentlicher Client, PKCE S256 Pflicht), du stimmst nach dem normalen Login mit Zwei-Faktor zu und wählst die Projekte. Access-Token gelten eine Stunde, Refresh-Token rotieren bei jeder Erneuerung. Gespeichert sind nur SHA-256-Hashes, jede Verbindung ist einzeln trennbar.
- **Claude-Zugang:** bleibt auf deinem Rechner. Optional kann der Server Orchestrator und Consultant mit einem eigenen, verschlüsselt gespeicherten Token ausführen.

## Agenten (ab M4)

| Rolle        | Wann               | Was                                                                                                  |
| ------------ | ------------------ | ---------------------------------------------------------------------------------------------------- |
| Consultant   | Ticket in „Neu“    | Story verfeinern, Storypoints schätzen, betroffene Dateien nennen, bei Unklarheit Rückfrage-Formular |
| Entwickler   | Ticket in „Bereit“ | Im eigenen Git-Branch umsetzen, testen, Screenshots anhängen, Entscheidungen festhalten              |
| Orchestrator | Chat               | Tickets anlegen, verschieben, kommentieren, starten, stoppen, Rückfragen beantworten (nie Freigaben), Board steuern (wie der Connector, ohne Löschen und Updates), Doku lesen |

Eine Warteschlange pro Projekt achtet auf die Zahl paralleler Agenten und auf das Fünf-Stunden-Limit des Claude-Abos. Ist es erreicht, pausiert sie und läuft nach dem Zurücksetzen von selbst weiter.

## Doku-Graph (Neo4j)

Der Graph hilft Agenten, Doku und frühere Entscheidungen gezielt zu finden, statt alles zu lesen.

- **Knoten:** `Feature`, `Decision`, `Ticket`, `DocSection` (dazu `CodeSymbol` als Ziel der Code-Verweise). **Kanten:** `AFFECTS`, `SUPERSEDES`, `BELONGS_TO`, `REFERS_TO_CODE` (mit Pfad und Symbol).
- **Mandantentrennung:** Neo4j Community kennt nur eine Datenbank. Jeder Knoten und jede Kante trägt deshalb `projectId`. Die Repository-Schicht (`apps/server/src/docs`) erzwingt den Filter zentral: Sie setzt `projectId` selbst in jede Abfrage und lehnt jede Abfrage ab, in der ein Knoten- oder Kantenmuster ihn nicht enthält. Das Projekt kommt immer aus dem Lauf, nie vom Agenten.
- **Embeddings:** laufen lokal im Server (eingebauter Hash-Embedder), ohne externen Dienst und ohne Modelldatei. Die Vektoren liegen als Knoteneigenschaft, die Ähnlichkeit wird pro Projekt berechnet.
- **Werkzeuge der Agenten:**
  - `search_docs`: Vektorsuche, höchstens 8 Einstiegspunkte mit Titel und gekürzter Zusammenfassung.
  - `expand_doc`: eine Ebene tiefer, also Text (gekürzt) und direkte Nachbarn.
  - `record_decision`: legt nach dem Ticket eine Entscheidung an, verknüpft mit Ticket, Features und Code-Symbolen. Bei `fundamental` landet sie zusätzlich im Projektdokument.
- „Welche Entscheidungen betreffen X?“ geht in zwei Aufrufen: `search_docs` mit X, dann `expand_doc` auf dem Feature.
- **Betrieb:** Neo4j läuft im Stack (`NEO4J_PASSWORD`), der Server spricht es über HTTP (Port 7474) an. Ohne Passwort melden die Werkzeuge einen Fehler, alles andere läuft weiter.

## Agenten (M4)

- **Warteschlange auf dem Server:** Tickets in Spalten mit Agent erzeugen Läufe. Der Server verteilt sie an den Rechner des Projekts, beachtet „Agenten gleichzeitig“, die Projektpause und das 5-Stunden-Limit (Pause bis zum Reset, dann weiter). Geht ein Rechner offline, kommen seine Läufe zurück in die Warteschlange. Reihenfolge: Orchestrator-Chats zuerst, dann Priorität 1 zuerst (Spaltenrang, Alter), dann alle übrigen nach Spaltenrang, Ticket-Priorität und Alter. Schloss, Pausen und Limits werden dadurch nicht umgangen.
- **Läufe auf dem Rechner:** Jeder Lauf ist eine frische Sitzung mit dem Claude Agent SDK. Kontext: kurze Rollenanweisung, Projektdokument, Ticket mit den letzten Kommentaren. Kein Chatverlauf, das Ticket ist das Gedächtnis.
- **Board-Werkzeuge** laufen als MCP-Server in der App und gehen über den Tunnel zum Server.
- **Rechte:** Jeder Werkzeugaufruf wird geprüft (`apps/local-agent/src/permissions.ts`, 100 % getestet): nur freigegebene Werkzeuge, nur im Arbeitsordner, gesperrte Ordner, Befehle nur per Freigabeliste ohne Verkettung, kein `git push`.
- **Designer (HIVE-34):** Eigene Rolle `designer`. Das Berechtigungs-Gate (`packages/shared/src/permissions.ts`) sperrt Schreibzugriffe des Entwicklers auf `DESIGN_PATHS` (`design/`, `packages/ui/src/`) und erlaubt dem Designer nur dort zu schreiben. Die Ablehnung steht im Lauf-Protokoll. Ablauf über die Spalten „Design“ (Trigger: Designer) und „Freigabe“ (ohne Agent, du entscheidest).
