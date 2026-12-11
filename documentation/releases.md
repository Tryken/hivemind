# Releases

## Neue Version

```
git tag v0.2.0
git push origin v0.2.0
```

Der Workflow „Release“ baut dann:

- das Server-Image `ghcr.io/tryken/hivemind` mit den Tags `0.2.0`, `0.2` und `latest`,
- den Windows-Installer `Hivemind-Setup-0.2.0.exe` und hängt ihn an das GitHub-Release.

## Vorabversion von dev

```
git tag v0.1.0-dev.1   # auf dem Stand von dev
git push origin v0.1.0-dev.1
```

Alles mit Bindestrich im Tag gilt als Vorabversion: Das Image bekommt die Tags `0.1.0-dev.1` und `dev` (nicht `latest`), das GitHub-Release ist als Pre-release markiert. Im Stack `HIVEMIND_VERSION=dev` setzen, um immer die neueste Vorabversion zu ziehen. Eine installierte Vorabversion der App bietet auch spätere Vorabversionen als Update an.

Unter Actions → Release → „Run workflow“ entsteht der Installer ohne Tag als Download-Artefakt, zum Testen.

## Automatische Vorabversion

Ist die CI nach einem Push auf `dev` grün, legt der Workflow „Auto dev release“ selbst den nächsten Tag `vX.Y.Z-dev.N` an und startet den Release-Workflow. `X.Y.Z` kommt aus der `version` in `apps/local-agent/package.json`.

- Höchstens ein Release pro 30 Minuten: Merges kurz hintereinander werden zusammengefasst. Die Änderungen gehen mit der nächsten Vorabversion nach einem weiteren grünen Push auf `dev` raus.
- Abschalten: Repo-Variable `AUTO_DEV_RELEASE` auf `false` setzen (Settings → Variables → Actions).
- Gilt nur für `dev`, finale Versionen entstehen weiterhin nur per Hand-Tag.

## Server aktualisieren

In Portainer den Stack öffnen und „Pull and redeploy“ wählen. Datenbank-Migrationen laufen beim Start automatisch.

## Lokale App aktualisieren

Die App prüft alle sechs Stunden auf neue Versionen, lädt sie im Hintergrund und fragt dann: „Jetzt aktualisieren“ oder „Später“. Laufen gerade Agenten, wartet die Frage, bis sie fertig sind.

## Windows-Warnung

Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start „Der Computer wurde durch Windows geschützt“. Über „Weitere Informationen“ und „Trotzdem ausführen“ geht es weiter. Für eine Weitergabe an andere lohnt sich später ein Zertifikat.
