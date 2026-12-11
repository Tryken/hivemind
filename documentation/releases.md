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

## Server aktualisieren

In Portainer den Stack öffnen und „Pull and redeploy“ wählen. Datenbank-Migrationen laufen beim Start automatisch.

## Lokale App aktualisieren

Die App prüft alle sechs Stunden auf neue Versionen, lädt sie im Hintergrund und fragt dann: „Jetzt aktualisieren“ oder „Später“. Laufen gerade Agenten, wartet die Frage, bis sie fertig sind.

Wird ein Release gerade erst gebaut, steht unter „Software aktualisieren“ der Hinweis „Update wird noch gebaut.“. Das ist kein Fehler: Die App prüft nach zehn Minuten automatisch erneut. Der Workflow legt das Release zuerst als Entwurf an und veröffentlicht es erst, wenn alle Dateien hochgeladen sind.

## Windows-Warnung

Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start „Der Computer wurde durch Windows geschützt“. Über „Weitere Informationen“ und „Trotzdem ausführen“ geht es weiter. Für eine Weitergabe an andere lohnt sich später ein Zertifikat.
