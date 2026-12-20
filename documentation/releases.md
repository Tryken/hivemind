# Releases

## Changelog

- **Epics:** Tickets lassen sich zu Epics gruppieren (Fortschritt, Filter im Board, Zuordnung im Ticket-Panel). Die Umbrella-Tickets HIVE-158 und HIVE-164 werden mit `pnpm --filter @ab/server db:migrate-epics` zu Epics mit ihren Untertickets, siehe [Bedienung](bedienung.md#epics).

## Release per Knopf

Auf GitHub unter **Actions › Release › Run workflow** den Branch wählen (meist `dev`) und die Art:

| Art | Beispiel |
| --- | --- |
| `dev` | `0.1.0-dev.12` → `0.1.0-dev.13` (nach einem fertigen `0.1.0`: `0.1.1-dev.1`) |
| `patch` | `0.1.0-dev.13` → `0.1.0` (die Vorabversion wird fertig), `0.1.0` → `0.1.1` |
| `minor` | → `0.2.0` |
| `major` | → `1.0.0` |

Der Workflow legt den Tag selbst an und baut Server-Image und Windows-App. Claude kann ihn genauso starten (`gh workflow run release.yml --ref dev -f bump=dev`). Von Hand taggen geht weiterhin:

Startest du den Release über Hivemind („Dev-Release erstellen“), speichert der Server die Tickets des Protokolls für die neue Version. Bei Releases per Hand oder automatisch fehlt diese Zuordnung; sie lässt sich mit `pnpm --filter @ab/server db:backfill-releases` aus Git nachtragen (markiert als „Unvollständig“).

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

Ist die CI nach einem Push auf `dev` grün, startet der Workflow „Auto dev release“ den Release-Workflow mit `bump=dev`. Version und Tag bestimmt der Release-Workflow selbst.

- Höchstens ein Release pro 30 Minuten: Merges kurz hintereinander werden zusammengefasst. Die Änderungen gehen mit der nächsten Vorabversion nach einem weiteren grünen Push auf `dev` raus.
- Abschalten: Repo-Variable `AUTO_DEV_RELEASE` auf `false` setzen (Settings → Variables → Actions).
- Gilt nur für `dev`, finale Versionen entstehen weiterhin nur per Hand-Tag.

## Server aktualisieren

In Portainer den Stack öffnen und „Pull and redeploy“ wählen. Datenbank-Migrationen laufen beim Start automatisch. Als Admin geht es auch per Knopfdruck in Hivemind, siehe [Server-Updates](server-updates.md).

## Lokale App aktualisieren

Die App prüft alle sechs Stunden auf neue Versionen, lädt sie im Hintergrund und fragt dann: „Jetzt aktualisieren“ oder „Später“. Laufen gerade Agenten, wartet die Frage, bis sie fertig sind.

Wird ein Release gerade erst gebaut, steht unter „Software aktualisieren“ der Hinweis „Update wird noch gebaut.“. Das ist kein Fehler: Die App prüft nach zwei Minuten automatisch erneut und schreibt dazu nur einen Hinweis (INFO) ins Protokoll. „App aktualisieren“ am Rechner meldet in dieser Zeit „Update wird noch gebaut“ statt eines Fehlers. Der Workflow legt das Release zuerst als Entwurf an und veröffentlicht es erst, wenn alle Dateien hochgeladen sind.

## Windows-Warnung

Ohne Code-Signing-Zertifikat zeigt Windows beim ersten Start „Der Computer wurde durch Windows geschützt“. Über „Weitere Informationen“ und „Trotzdem ausführen“ geht es weiter. Für eine Weitergabe an andere lohnt sich später ein Zertifikat.
