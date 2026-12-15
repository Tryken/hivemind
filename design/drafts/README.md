# UI-Entwürfe (Claude Design „Hivemind Seiten“)

Export der Entwürfe vom 10.12.2026. Jede `*.dc.html` ist eine Seite (Artboard) als HTML mit den Design-Tokens aus `ds/agentenboard/`. Sie sind die Vorlage für die Oberfläche (HIVE-35).

| Datei | Seite |
|---|---|
| Main.dc.html | Board mit Ticket |
| Nav.dc.html | Seitenleiste |
| Question.dc.html | Rückfragen |
| Mobile.dc.html | Mobil: Rückfragen |
| Chat.dc.html | Orchestrator-Chat |
| Docs.dc.html | Dokumentation |
| Projects.dc.html | Projekte |
| Settings.dc.html | Projekteinstellungen |
| Machines.dc.html | Rechner |
| Usage.dc.html | Token-Verbrauch |
| Overlays.dc.html | Benachrichtigungen und Befehlspalette |
| Login.dc.html | Anmeldung |
| HIVE-104-push-einstellungen.dc.html | Push: Schalter pro Art, Erlaubnis-Dialog, Zustände |

`canvas.json` beschreibt die Anordnung auf der Zeichenfläche. `{{theme}}` in den Dateien ist `light` oder `dark`. `support.js` gehört zur Design-Umgebung und fehlt hier; zum Rendern (z. B. für Screenshot-Referenzen mit Playwright) `{{theme}}` ersetzen und die Seite ohne `support.js` laden.

Nur Lesen: Änderungen an den Entwürfen macht der Mensch oder der Designer.

## Ablauf mit Claude Design

Es gibt keine bestätigte offizielle Anbindung von Claude Design an Agenten (Spike HIVE-62). Steuerung von Claude Design über den Browser ist verboten (inoffiziell, Kontorisiko).

1. `design/drafts/` ist die Quelle. Der Designer ändert dort und committet auf dem Ticket-Branch.
2. Sven gibt frei (HIVE-34), danach folgt das Review.
3. Der Abgleich mit Claude Design „Hivemind Seiten“ läuft nur auf Svens Wunsch über Claude im Chat (Connector).
4. Neue Exporte überschreiben Repo-Änderungen seit dem letzten Export nicht ohne Bestätigung.
