# Server-Updates

Admins können den Server aus Hivemind heraus aktualisieren. Du findest die Funktion unter **Server** (Symbol in der Kopfzeile, nur für Admins) → **Server-Updates**.

## App-Update ohne Administratorrechte

Das stille Update der Windows-App braucht keine Administratorrechte und zeigt keinen Dialog. Die App startet danach selbst neu. Das gilt für Installationen pro Nutzer. Eine alte Installation in einem geschützten Ordner kann so nicht still updaten; sie zeigt einmal den Hinweis zur Neuinstallation (siehe `installation.md`).

## Ablauf

1. **Auf Updates prüfen**: Der Server liest die Releases auf GitHub und nimmt die höchste Version (Entwürfe nie). Läuft eine Pre-Release-Version (z. B. `0.1.0-dev.9`), zählen auch Pre-Releases mit, sonst nur normale Releases. Die gefundene Version wird mit der laufenden verglichen. Es gibt keine automatische Prüfung, nur diesen Button. Das Ergebnis (Version, Zeitpunkt, Fehler) bleibt bis zum Neustart im Speicher.
2. Gibt es eine neuere Version **und** ist ein Webhook hinterlegt, erscheint **Server aktualisieren**.
3. Der Dialog nennt die laufenden und die wartenden Runs. Mit **Jetzt aktualisieren** pausiert der Server die Warteschlange (ohne Ende, nichts wird abgebrochen) und ruft danach den Webhook auf.
4. Die Seite zeigt „Server startet neu …“ und prüft `/api/health`, bis der Server wieder antwortet. Danach steht die neue Version in der Kopfzeile.

Das Update ist nur im **Leerlauf** möglich: Solange ein Run läuft, ist der Button deaktiviert, und der Server lehnt den Aufruf mit 409 ab, weil der Neustart den Run abbrechen würde. Wartende Runs bleiben in der Datenbank und starten nach dem Neustart.

Antwortet der Webhook mit einem Fehler (HTTP-Status oder nicht erreichbar), zeigt die Seite das an (nie die Adresse) und hebt die Pause wieder auf.

Antwortet der Webhook nicht innerhalb von 10 Sekunden, gilt das als „Update läuft“: Portainer antwortet oft erst nach dem Neu-Deployen, bei dem dieser Server selbst neu startet. Die Pause bleibt bestehen, die Seite zeigt „Server startet neu …“ mit der verstrichenen Zeit und fragt `/api/health` ab. Erfolg meldet sie erst, wenn der Server eine andere Version als vorher liefert; ein kurzer Ausfall allein reicht nicht. Nach 10 Minuten ohne neue Version erscheint ein Hinweis (Deployment in Portainer prüfen) und die Pause wird aufgehoben.

## Auto-Update (Entwicklereinstellungen)

Unter Server-Einstellungen › Entwicklereinstellungen schaltest du **Auto-Update** ein (standardmäßig aus). Der Server sucht dann alle 5 Minuten nach einem neuen Release. Gibt es eins, startet er keine neuen Agenten mehr. Sobald keiner mehr läuft, löst er den Update-Webhook selbst aus und startet neu. Meldet der Webhook einen Fehler, läuft die Warteschlange weiter und der nächste Durchgang versucht es erneut. Vorabversionen kommen nur, wenn schon eine Vorabversion installiert ist. Dafür braucht es einen hinterlegten Webhook.

Die Windows-App hat denselben Schalter in ihren Einstellungen: „Updates automatisch installieren, sobald kein Agent läuft“. Sie sucht dann alle 5 Minuten statt alle 6 Stunden und installiert ohne Nachfrage. Updates der App laufen immer still, ohne Installationsfenster; die App startet danach von selbst neu.

Auf der Seite **Rechner** aktualisierst du die App eines Rechners mit „App aktualisieren“ sofort, auch ohne Auto-Update-Schalter. Laufen dort gerade Agenten, lehnt die App ab.

Über den Claude-Connector kann Claude ein Update auch sofort anstoßen (`update_server`, `update_app`), aber nur, wenn der jeweilige Auto-Update-Schalter an ist und kein Agent läuft.

## Rechner bleibt nach einem Update offline

Verbindet sich ein Rechner nach einem Update (App-Update oder Server-Neustart) nicht binnen 10 Minuten wieder, erscheint in der Glocke die Meldung „<Rechner> ist nach dem Update seit 10 Minuten offline“. Ein Klick öffnet die Seite „Rechner“. Pro Ausfall gibt es eine Meldung. Die App bricht außerdem das Aufräumen vor dem Update nach 20 Sekunden ab, damit der Installer immer startet.

## Rechner meldet sich nicht mehr (kein Heartbeat)

Hat ein Rechner länger als 15 Minuten keine Verbindung und keinen Heartbeat mehr, erscheint in der Glocke (und als Push) „<Rechner> ist seit über 15 Minuten ohne Verbindung“. Pro Ausfall gibt es eine Meldung; Rechner, die schon länger als etwa 2 Stunden weg sind, melden sich nicht mehr. Der Wert ist über die Umgebungsvariable `MACHINE_STALE_MINUTES` einstellbar (Standard 15). Ursache suchst du im Protokoll der App (siehe `installation.md`, „Neustart-Wächter“).

## Portainer-Webhook anlegen

1. In Portainer den Stack (oder Container) von Hivemind öffnen.
2. Bei einem Stack: **Webhook** aktivieren („Stack webhook“). Bei einem Container: **Container webhook** aktivieren.
3. Die angezeigte URL kopieren.
4. In Hivemind unter **Server** → **Server-Updates** in das Feld **Webhook-Adresse** einfügen und **Webhook speichern** wählen.

Der Webhook zieht das neue Image (Stack: „Pull and redeploy“) und startet den Server neu. Datenbank-Migrationen laufen beim Start automatisch. Verwende im Stack einen Tag wie `latest`, damit der Pull die neue Version holt.

## Sicherheit

- Die Webhook-Adresse ist ein Geheimnis: Sie wird verschlüsselt gespeichert (Schlüssel aus `APP_SECRET`) und nie wieder angezeigt, auch nicht in Logs oder Fehlermeldungen. Die Oberfläche zeigt nur „hinterlegt“ und den Host, z. B. `portainer.lan:9443…`. Ändert sich `APP_SECRET`, gilt der Webhook als nicht hinterlegt und muss neu eingetragen werden.
- Erlaubt sind `http://` und `https://`. Link-Local- und Metadata-Adressen (169.254.0.0/16, `fd00:ec2::254`, `fe80::/10`) sind gesperrt, private Adressen (LAN) bleiben erlaubt.
- Alle Endpunkte (`/api/server/update…`) prüfen die Rolle auf dem Server: Wer kein Admin ist, bekommt 403.

## Einstellungen (Umgebung)

| Variable        | Standard           | Bedeutung                                                   |
| --------------- | ------------------ | ----------------------------------------------------------- |
| `UPDATE_REPO`   | `Tryken/hivemind`  | GitHub-Repository, dessen neuestes Release gilt             |
| `UPDATE_TRIGGER`| `webhook`          | Art des Update-Auslösers (bisher nur der Webhook)           |
| `MACHINE_STALE_MINUTES` | `15`       | Minuten ohne Heartbeat, bis ein Rechner gemeldet wird       |

## API

| Endpunkt                        | Zweck                                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `GET /api/server/update`        | Stand: `current`, `latest`, `updateAvailable`, `checkedAt`, `error`, `webhookConfigured`, `webhookMasked`, `running`, `queued` |
| `POST /api/server/update/check` | Version bei GitHub prüfen und Ergebnis zwischenspeichern                                |
| `PUT /api/server/update/webhook`| `{ url }` speichern, `{ url: null }` entfernen                                          |
| `POST /api/server/update/run`   | Queue pausieren, Webhook aufrufen: `{ result: "ok" \| "error" \| "timeout" }`; 409 bei laufenden Runs. Bei `timeout` bleibt die Pause |
| `POST /api/server/update/abort` | Update-Pause aufheben (204), wenn die Oberfläche das Warten aufgibt |
