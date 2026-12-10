# Installation

## Server (Portainer)

1. In Portainer einen neuen Stack anlegen und `docker-compose.yml` aus dem Repo einfügen.
2. Variablen aus `.env.example` setzen. Secrets erzeugen mit `openssl rand -base64 48`.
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

Beim ersten Aufruf ist noch kein Konto da (`GET /api/auth/status` → `setupRequired: true`). Das erste Konto wird über `POST /api/auth/setup` angelegt, danach ist die Einrichtung gesperrt. Die Login-Oberfläche mit Zwei-Faktor-Einrichtung folgt in M2.

## Lokale App (Windows)

Installer `Hivemind-Setup-<version>.exe` vom GitHub-Release laden und starten. Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start eine SmartScreen-Warnung („Weitere Informationen“ → „Trotzdem ausführen“). Die App fragt vor jedem Update nach.

## Neue Version veröffentlichen

```
git tag v0.1.0 && git push origin v0.1.0
```

GitHub Actions baut dann das Server-Image (`latest` und `0.1.0`) und hängt den Windows-Installer an das Release.

## Backup

Postgres: `docker exec <postgres-container> pg_dump -U hivemind hivemind > backup.sql`. Neo4j (Community): Container stoppen und das Volume `neo4j` sichern.
