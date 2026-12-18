# Installation

## Server (Portainer)

1. In Portainer einen neuen Stack anlegen und `docker-compose.yml` aus dem Repo einfügen.
2. Variablen aus `.env.example` setzen. Secrets erzeugen mit `openssl rand -hex 32` (nur Buchstaben und Ziffern, ein eigener Wert pro Variable).
3. Stack starten. Der Server legt die Datenbanktabellen beim ersten Start selbst an.

Das Image `ghcr.io/tryken/hivemind` entsteht beim Taggen einer Version (siehe unten). Ist das Repo bzw. Paket privat, in Portainer unter Registries `ghcr.io` mit einem GitHub-Token (Recht `read:packages`) hinterlegen.

## Nginx

```nginx
server {
  listen 443 ssl http2;
  server_name hivemind.example.de;
  ssl_certificate     /etc/letsencrypt/live/hivemind.example.de/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/hivemind.example.de/privkey.pem;
  client_max_body_size 20m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    # WebSockets für Live-Updates und den Rechner-Tunnel
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
  }
}
```

## Neo4j (Wissensgraph)

`NEO4J_URL` muss eine HTTP-Adresse sein, z. B. `http://neo4j:7474` (nicht `bolt://neo4j:7687`). Hivemind spricht Neo4j über HTTP an. Bei `bolt://` meldet der Start das im Log, der Graph gilt als nicht bereit und die Docs-Seite zeigt den Fehlerzustand. Der Server startet trotzdem. Dazu `NEO4J_PASSWORD` setzen.

## GitHub-Webhook für `wait_for_ci`

Mit dem Werkzeug `wait_for_ci` beenden Entwickler, Reviewer und Designer ihren Lauf, solange die CI-Checks ihres Branches laufen. Das Ticket bekommt den Tag „Wartet auf CI“. Sobald alle Checks fertig sind, schreibt Hivemind ein Ergebnis als Kommentar (grün/rot, Namen fehlgeschlagener Jobs) und startet den Agenten derselben Rolle genau einmal neu. Pause und Limits der Queue gelten dabei weiter.

Einrichtung im GitHub-Repository unter Settings → Webhooks → Add webhook:

- Payload URL: `https://<dein-server>/api/github/webhook`
- Content type: `application/json`
- Secret: ein langer Zufallswert; derselbe Wert kommt als `GITHUB_WEBHOOK_SECRET` in die Umgebung des Servers
- Events: „Check suites“ und „Workflow runs“

Hivemind prüft die Signatur (`X-Hub-Signature-256`) über den Rohkörper. Ohne gesetztes `GITHUB_WEBHOOK_SECRET` oder bei falscher Signatur antwortet der Server mit 401 und ignoriert das Event.

Der Webhook ist optional: Zusätzlich fragt der Server alle 60 Sekunden die Checks aller wartenden Tickets ab. Ohne Webhook dauert es dadurch bis zu eine Minute länger. Nach 45 Minuten ohne fertige Checks (auch wenn für den Commit gar keine Checks existieren) endet das Warten: Der Tag verschwindet, es gibt einen Kommentar und einen Eintrag im Posteingang, aber keinen Neustart.

## Erster Start

Hivemind immer über die https-Adresse aufrufen. `COOKIE_SECURE=auto` (Standard) setzt das Sitzungs-Cookie über https als sicher und lässt reine http-Tests im Heimnetz trotzdem zu. Ruft man mit `COOKIE_SECURE=true` die http-Adresse auf, verwirft der Browser das Cookie und die Anmeldung scheint nichts zu tun; die Oberfläche sagt das jetzt ausdrücklich.

Beim ersten Aufruf im Browser legst du dein Konto an. Danach führt Hivemind dich direkt zur Zwei-Faktor-Einrichtung. Ein zweites Konto lässt sich nicht anlegen.

## Claude-Connector (MCP)

Damit Claude (Chat, Desktop, App und Claude Code) dein Board bedienen kann, hat Hivemind einen MCP-Server unter `https://<deine-adresse>/api/mcp`.

Voraussetzungen:

- Hivemind ist per **https aus dem Internet** erreichbar. Claude ruft den Server aus Anthropics Cloud auf (Absender-Adressen `160.79.104.0/21`), nicht von deinem Rechner. Eine Firewall oder ein Zugriffsschutz vor Nginx muss diese Adressen durchlassen, für `/api/mcp`, `/api/oauth/*` und `/.well-known/*`.
- Optional `PUBLIC_URL=https://hivemind.example.de` im Stack setzen. Ohne nimmt Hivemind die Adresse aus der Anfrage (über die `X-Forwarded-*`-Header von Nginx), das reicht mit der Nginx-Vorlage oben.

Einrichten in Claude:

1. In Claude unter Einstellungen › Connectors auf „Connector hinzufügen“ › Custom › Web.
2. Als URL `https://<deine-adresse>/api/mcp` eintragen. Erweiterte Einstellungen leer lassen, Claude registriert sich selbst.
3. „Verbinden“ klicken. Es öffnet sich Hivemind: anmelden (mit Zwei-Faktor-Code), Projekte wählen, **Zugriff erlauben**.

Das machst du einmal, danach steht der Connector in jedem Chat zur Verfügung. Unter Sicherheit › Verbundene Apps siehst du jede Verbindung und kannst sie trennen.

Claude Code: `claude mcp add --transport http hivemind https://<deine-adresse>/api/mcp`, dann in Claude Code `/mcp` aufrufen und anmelden.

## Lokale App (Windows)

Installer `Hivemind-Setup-<version>.exe` vom GitHub-Release laden und starten. Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start eine SmartScreen-Warnung („Weitere Informationen“ → „Trotzdem ausführen“). Die App fragt vor jedem Update nach.

### Bereiche der App

Das Fenster der App (Klick aufs Tray-Symbol) hat links eine Leiste mit fünf Bereichen:

- **Status:** Verbindung zum Server (Zustand, Grund, Zeitpunkt der letzten Verbindung), „Neu verbinden“ und die Version.
- **Agenten:** laufende Agenten auf diesem Rechner. Ohne Lauf steht dort „Keine Läufe auf diesem Rechner.“
- **Werkzeuge:** der Werkzeug-Check (siehe „Voraussetzungen prüfen“).
- **Protokoll:** die letzten Zeilen des App-Protokolls (siehe „Protokoll der App“).
- **Einstellungen:** Rechner-Token („Kopieren“, „Neues Token erzeugen“), Version mit „Nach Updates suchen“ und „Jetzt aktualisieren“, Darstellung (hell/dunkel), Server-Adresse, Name des Rechners, „Mit Windows starten“, „Protokoll an den Server senden“, die beiden Tray-Meldungen und unter „Entwicklereinstellungen“ „Updates automatisch installieren, sobald kein Agent läuft“. „Speichern und verbinden“ übernimmt die Angaben.

### Tray-Meldungen

Die App zeigt eine Windows-Meldung am Tray-Symbol bei:

- „Rückfrage offen“: Ein Agent wartet auf deine Antwort.
- „Freigabe offen“: Ein Agent wartet auf deine Freigabe.
- „Verbindung getrennt“: Die Verbindung zum Server ist abgerissen.

In den Einstellungen schaltest du Rückfrage/Freigabe und die abgerissene Verbindung getrennt ab. Dieselbe Meldung erscheint höchstens einmal in 30 Sekunden, damit eine flackernde Verbindung nicht nervt.

### Rechner verbinden

1. Die App öffnet beim ersten Start ihr Fenster (sonst Klick aufs Tray-Symbol). Im Bereich „Einstellungen“ die Server-Adresse eintragen, z. B. `https://hivemind.example.de`, und „Speichern und verbinden“.
2. Im selben Bereich beim Rechner-Token auf „Kopieren“ klicken. Die App hat das Token selbst erzeugt und speichert es mit der Windows-Verschlüsselung (DPAPI).
3. In Hivemind oben rechts auf das Bildschirm-Symbol (Rechner), „Rechner hinzufügen“, Namen eingeben und das Token einfügen.
4. Innerhalb von etwa 15 Sekunden springt der Rechner auf Online. Mit „Verbindung testen“ siehst du die Antwortzeit.
5. In den Projekteinstellungen den Rechner und den Projektordner wählen.

Damit Agenten auf dem Rechner laufen, muss dort einmal Claude Code angemeldet sein: im Terminal `claude` starten und mit `/login` dein Claude-Abo verbinden. Die App nutzt diese Anmeldung, der Zugang verlässt den Rechner nicht.

Optional, aber empfohlen: CodeGraph für die Code-Suche der Agenten. Einmal `npm i -g @colbymchenry/codegraph` ausführen und im Projektordner `codegraph init`. Developer und Consultant nutzen CodeGraph dann automatisch. Fehlt CodeGraph oder ist der Ordner nicht initialisiert, läuft der Agent trotzdem weiter und schreibt einen Hinweis als Kommentar ins Ticket.

Vor jedem Lauf bereitet die App den Index automatisch vor: Fehlt `.codegraph` im Projektordner, führt sie dort einmal `codegraph init` aus (das ändert nur den ignorierten Ordner `.codegraph`). Für Developer-Läufe wird der Index in den Ticket-Worktree kopiert beziehungsweise per `codegraph sync` aktualisiert. Der Consultant nutzt den Index im Projektordner.

Die App verbindet sich von sich aus mit dem Server. Zu Hause muss kein Port offen sein. Ein gesperrter Rechner wird sofort getrennt. Mit „Neues Token erzeugen“ in der App bekommst du ein frisches Token, das alte gilt dann nicht mehr.

## Protokoll der App

Die App schreibt ein eigenes Protokoll, damit du nach einem Absturz siehst, was zuletzt passiert ist. Datei: `%APPDATA%\Hivemind\logs\hivemind.log` (Benutzerordner der App). Pro Ereignis eine Zeile mit Zeitstempel:

- App-Start und -Ende (Version; fehlt „App beendet (sauber)“, ist die App abgestürzt), Verbinden und Trennen vom Server.
- Agenten-Läufe: Start, Ende, Stopp, Abbruch, Fehler mit Ticket, Rolle, Dauer und Ergebnis.
- Einrichtung des Arbeitsordners (Cache-Treffer, Install, Zeitlimit, gelöschte Sperren).
- Updates: geprüft, heruntergeladen, installiert, abgelehnt.
- Alle Fehler und unbehandelten Ausnahmen mit Stacktrace, auch aus dem Hauptprozess und bei Renderer-Abstürzen.

Auch unbehandelte Fehler (`Unbehandelte Ausnahme`, `Unbehandelte Ablehnung`) und beendete Hilfsprozesse (`Renderer-Absturz`, `Prozess … beendet`) stehen mit Grund und Stack im Protokoll. Ein 404 bei der Update-Prüfung (Release noch nicht fertig) ist kein Fehler: die App schreibt „Update wird noch gebaut“ und prüft nach 2 Minuten erneut.

### Neustart-Wächter (Windows)

Ist „Mit Windows starten“ an, legt die App die Aufgabe `Hivemind-Waechter` in der Windows-Aufgabenplanung an (kein Administrator nötig). Sie startet alle 5 Minuten `Hivemind.exe --watchdog --hidden`:

- Läuft die App, beendet sich dieser Start sofort (Single-Instance-Sperre, auch zusammen mit dem Autostart-Eintrag).
- Wurde die App sauber beendet („Hivemind beenden“), passiert nichts.
- Ist sie abgestürzt oder per Taskkill beendet worden (die Datei `running.flag` im Datenordner ist noch da), startet der Wächter sie neu. Im Protokoll steht „Neustart-Wächter: App war abgestürzt, Neustart n von 3 …“.
- Schleifenschutz: höchstens 3 Neustarts in 10 Minuten. Danach stoppt der Wächter, das Protokoll enthält einen Fehler und Windows zeigt eine Meldung. Startest du die App von Hand, gilt der Schutz wieder von vorn.

Prüfen: `schtasks /Query /TN Hivemind-Waechter`. Entfernen: „Mit Windows starten“ ausschalten (oder `schtasks /Delete /TN Hivemind-Waechter /F`). Blockiert ein Virenscanner oder fehlende Rechte die Aufgabe, steht „Neustart-Wächter konnte nicht eingerichtet werden“ im Protokoll.

Nie im Protokoll: Ausgaben der Agenten. Tokens und Passwörter werden maskiert (`***`).

Die Größe ist begrenzt: höchstens 5 Dateien à 2 MB (10 MB gesamt), die älteste wird gelöscht.

Im Bereich „Protokoll“ der App siehst du die letzten Einträge direkt. „Nur Fehler“ filtert auf Warnungen und Fehler, „Kopieren“ legt die Ansicht in die Zwischenablage, „Aktualisieren“ lädt neu. „Protokoll öffnen“ und „Ordner öffnen“ öffnen die Datei bzw. den Ordner.

### Protokoll ohne Zugriff auf den PC

- **Option aus (Standard):** Solange die App läuft, fragt der Server sie über den Tunnel. Das MCP-Werkzeug `machine_info` liefert im Feld `log` die letzten Zeilen (`tail`) und die letzten Warnungen und Fehler (`errors`).
- **Option „Protokoll an den Server senden“ an** (Bereich „Einstellungen“ der App, Speichern und verbinden): Die App schickt neue Protokolleinträge beim Verbinden und danach alle 30 Sekunden an den Server (bereits maskiert, ohne Agenten-Ausgaben). Der Server speichert höchstens 10 MB pro Rechner, die ältesten Einträge fallen zuerst weg. Du liest sie auch bei ausgeschaltetem PC oder abgestürzter App:
  - MCP-Werkzeug `machine_info`: Ist der Rechner nicht erreichbar, antwortet es mit `online: false` und den letzten Einträgen in `storedLog`.
  - Server-Schnittstelle `GET /api/machines/<id>/log`: die letzten 200 Einträge samt Zeitpunkt der letzten Übertragung.
  - Ohne die Option bleibt `storedLog` leer.

## Voraussetzungen prüfen

In der App zeigt der Bereich „Werkzeuge“, ob der Rechner bereit für Developer- und Consultant-Läufe ist: Git, Node, pnpm, CodeGraph, Claude-Login und der Repo-Pfad je Projekt. Gefundene Komponenten zeigen ihre Version. Fehlt etwas, steht dort ein kurzer Hinweis und der Installationsbefehl, den du mit „Kopieren“ in die Zwischenablage legst und im Terminal ausführst. Die App installiert selbst nichts.

- „Erneut prüfen“ startet alle Prüfungen neu, zum Beispiel nach einer Installation.
- Jeder Befehl hat 5 Sekunden Zeit. Antwortet er nicht, steht der Eintrag als „Prüfung fehlgeschlagen“ da.
- Claude-Login: Die App prüft nur, ob `claude` vorhanden ist und der Ordner `.claude` in deinem Benutzerprofil existiert. Das Token liest sie nie.
- Repo-Pfade kennt die App erst, wenn auf dem Rechner ein Lauf für ein Projekt gestartet wurde. Vorher steht dort ein Hinweis.
- Fehlt mindestens eine Voraussetzung, zeigt das Tray-Symbol im Tooltip und im Menü die Anzahl.

## Neue Version veröffentlichen

```
git tag v0.1.0 && git push origin v0.1.0
```

GitHub Actions baut dann das Server-Image (`latest` und `0.1.0`) und hängt den Windows-Installer an das Release.

## Abhängigkeiten in Arbeitsordnern (Laufwerk und Virenscanner)

Neue Arbeitsordner bekommen ihr `node_modules` per `pnpm install`. Die App führt Installs nacheinander aus (ein zweiter Lauf wartet) und nutzt die Import-Methode `hardlink`. Geht das nicht, versucht sie es mit `copy` und schreibt einen Hinweis ins Lauf-Protokoll. Nach 60 Sekunden ohne Ausgabe steht "pnpm hängt bei: …" im Protokoll, nach 5 Minuten bricht die Einrichtung ab und der Lauf geht ohne Install weiter.

Damit der Install schnell bleibt:

- Lege `.hivemind-worktrees` und den pnpm-Store auf dasselbe Laufwerk, und zwar auf ein NTFS-Laufwerk (Hardlinks gehen nicht auf exFAT/FAT32 oder Netzlaufwerken).
- Nimm bei Bedarf `.hivemind-worktrees` und den Store vom Virenscan aus (Windows-Sicherheit, Ausschlüsse). Die App ändert das nicht selbst.

### Install-Cache (schnelle Arbeitsordner)

Die App baut pro Lockfile-Stand einmal einen Install-Cache unter `.hivemind-worktrees/<Repo>/_deps/<Hash>` (Hash aus `pnpm-lock.yaml`, pnpm-Version und Node-Hauptversion). Neue Arbeitsordner bekommen ihre `node_modules` als Junctions auf diesen Cache, das dauert Sekunden statt Minuten. Verweise auf Workspace-Pakete zeigen dabei auf den Arbeitsordner, Änderungen am eigenen Code werden also gesehen.

Im Lauf-Protokoll steht "Abhängigkeiten: Cache-Treffer (…)" oder "Cache aufgebaut in Xs". Jeder Stand des Lockfiles bekommt einen eigenen Cache, auch ein Ticket-Branch, der hinter `origin/dev` liegt oder eigene Pakete mitbringt. Der Aufbau eines Caches ist ein einmaliger voller Install und darf bis zu 20 Minuten dauern. Schlägt er fehl, installiert die App wie früher lokal im Arbeitsordner. Fügt ein Agent während des Laufs selbst Pakete hinzu, löst die App vorher die Verlinkung und schreibt nie in den Cache. Zwei Läufe mit gleichem Hash lösen nur einen Install aus. Nach jedem Abgleich von `origin/dev` für den Basis-Ordner wärmt die App den Cache im Hintergrund vor. Aufgeräumt wird auf die Caches, die ein Arbeitsordner nutzt, plus die zwei neuesten.

Ruft ein Agent selbst `pnpm install`, `pnpm i` oder `pnpm add` auf, führt die App den Befehl aus, und zwar hinter derselben Install-Sperre. Es läuft nie mehr als eine Installation gleichzeitig. Die Wartezeit auf die Sperre zählt nicht ins Zeitlimit. Der Befehl läuft mit festem Import per Hardlink. Vor dem Start fragt die App `pnpm store path` ab und warnt im Protokoll, wenn der Store auf einem anderen Laufwerk als der Arbeitsordner liegt (pnpm kopiert dann statt zu verlinken). Hängt er bis zum Zeitlimit, nennt die Meldung diese gemessene Ursache, falls vorhanden, und die Meldung die letzte pnpm-Ausgabe und die möglichen Ursachen (Netz oder Registry, pnpm-Store auf einem anderen Laufwerk, Virenscanner, voller Speicher). Der gemeinsame Cache bleibt dabei unverändert. Ein Normales `pnpm install` bei unverändertem Lockfile ist ein No-op, der Agent sieht nur einen Hinweis. Bei `pnpm add` entfernt die App vorher die Junctions, damit nie in den geteilten Cache geschrieben wird. Scheitert beim Reviewer die volle Installation, prüft er gezielt die betroffenen Pakete (`pnpm install --filter <Paket>...`, `pnpm --filter <Paket> verify`). Er merged nur, wenn diese Prüfungen grün sind, und nennt die Pakete im Review-Kommentar.

Beim Start räumt die App auf: Arbeitsordner (und Branches) von Tickets, deren Branch schon in `origin/<Basis>` enthalten ist, werden entfernt, sofern sie keine uncommitteten Änderungen haben und kein Lauf auf ihnen läuft. Von den Cache-Generationen bleiben nur die neueste und die neueste fertige, Generationen mit `.hm-broken` verschwinden, solange kein Arbeitsordner auf sie verweist. Der Ordner `<Laufwerk>:\.hm-trash` wird geleert. Lässt sich ein Eintrag nicht löschen, steht ein Hinweis im Protokoll, dann bitte von Hand löschen.

Der Windows-Installer installiert pro Nutzer nach `%LOCALAPPDATA%\Programs\Hivemind`, ohne Administrator-Abfrage und ohne Verzeichniswahl (Ein-Klick-Installer). Updates laufen dadurch still durch.

Hast du eine ältere Version in einem geschützten Ordner (z. B. `C:\Program Files`) installiert, bleibt sie unverändert. Beim Start erscheint einmalig der Hinweis "Bitte einmal neu installieren". Führe dann den aktuellen Installer einmal aus und entferne die alte Installation unter "Apps".

## Datenordner und Rechte

Der Server läuft als Benutzer `node` und schreibt Anhänge, Design-Entwürfe, Screenshots und Server-Läufe nach `/app/data` (Volume `attachments`). Docker legt ein neues Volume mit dem Besitzer `root` an, dort darf `node` nichts schreiben. Das Image enthält deshalb `docker-entrypoint.sh`: Beim Start setzt es den Besitzer des Ordners auf `node` und gibt die Root-Rechte danach sofort ab. Ein Volume aus einer älteren Version bekommt die Rechte damit beim ersten Start mit dem neuen Image.

Mit einem älteren Image holst du das einmal von Hand nach, ohne neu zu deployen:

```powershell
docker exec -u 0 <server-container> chown -R node:node /app/data
```

Hakt es, schreibt der Server beim Start „Datenordner nicht beschreibbar“ ins Log. Anhänge scheitern dann mit einer Fehlermeldung, und die Design-Seite nennt den Grund, warum der Abgleich nichts ablegen konnte.

## Backup

Anhänge liegen im Volume `attachments` (`/app/data`), sichere es mit.

Postgres: `docker exec <postgres-container> pg_dump -U hivemind hivemind > backup.sql`. Neo4j (Community): Container stoppen und das Volume `neo4j` sichern.
