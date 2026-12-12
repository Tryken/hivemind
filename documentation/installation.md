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

## Erster Start

Hivemind immer über die https-Adresse aufrufen. `COOKIE_SECURE=auto` (Standard) setzt das Sitzungs-Cookie über https als sicher und lässt reine http-Tests im Heimnetz trotzdem zu. Ruft man mit `COOKIE_SECURE=true` die http-Adresse auf, verwirft der Browser das Cookie und die Anmeldung scheint nichts zu tun; die Oberfläche sagt das jetzt ausdrücklich.

Beim ersten Aufruf im Browser legst du dein Konto an. Danach führt Hivemind dich direkt zur Zwei-Faktor-Einrichtung. Ein zweites Konto lässt sich nicht anlegen.

## Lokale App (Windows)

Installer `Hivemind-Setup-<version>.exe` vom GitHub-Release laden und starten. Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start eine SmartScreen-Warnung („Weitere Informationen“ → „Trotzdem ausführen“). Die App fragt vor jedem Update nach.

Rechner verbinden:

1. Die App öffnet beim ersten Start ihr Fenster (sonst Klick aufs Tray-Symbol). Dort die Server-Adresse eintragen, z. B. `https://hivemind.example.de`, und „Speichern und verbinden“.
2. Im selben Fenster beim Rechner-Token auf „Kopieren“ klicken. Die App hat das Token selbst erzeugt und speichert es mit der Windows-Verschlüsselung (DPAPI).
3. In Hivemind oben rechts auf das Bildschirm-Symbol (Rechner), „Rechner hinzufügen“, Namen eingeben und das Token einfügen.
4. Innerhalb von etwa 15 Sekunden springt der Rechner auf Online. Mit „Verbindung testen“ siehst du die Antwortzeit.
5. In den Projekteinstellungen den Rechner und den Projektordner wählen.

Damit Agenten auf dem Rechner laufen, muss dort einmal Claude Code angemeldet sein: im Terminal `claude` starten und mit `/login` dein Claude-Abo verbinden. Die App nutzt diese Anmeldung, der Zugang verlässt den Rechner nicht.

Optional, aber empfohlen: CodeGraph für die Code-Suche der Agenten. Einmal `npm i -g @colbymchenry/codegraph` ausführen und im Projektordner `codegraph init`. Developer und Consultant nutzen CodeGraph dann automatisch. Fehlt CodeGraph oder ist der Ordner nicht initialisiert, läuft der Agent trotzdem weiter und schreibt einen Hinweis als Kommentar ins Ticket.

Die App verbindet sich von sich aus mit dem Server. Zu Hause muss kein Port offen sein. Ein gesperrter Rechner wird sofort getrennt. Mit „Neues Token erzeugen“ in der App bekommst du ein frisches Token, das alte gilt dann nicht mehr.

## Voraussetzungen prüfen

Im Einstellungsfenster der App zeigt der Bereich „Voraussetzungen“, ob der Rechner bereit für Developer- und Consultant-Läufe ist: Git, Node, pnpm, CodeGraph, Claude-Login und der Repo-Pfad je Projekt. Gefundene Komponenten zeigen ihre Version. Fehlt etwas, steht dort ein kurzer Hinweis und der Installationsbefehl, den du mit „Kopieren“ in die Zwischenablage legst und im Terminal ausführst. Die App installiert selbst nichts.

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

## Backup

Anhänge liegen im Volume `attachments` (`/app/data`), sichere es mit.

Postgres: `docker exec <postgres-container> pg_dump -U hivemind hivemind > backup.sql`. Neo4j (Community): Container stoppen und das Volume `neo4j` sichern.
