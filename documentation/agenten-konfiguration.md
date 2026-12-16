# Agenten-Konfiguration (agents.yaml)

Modelle, Prompts, Werkzeuge, Befehle und den Basis-Branch der Agenten kannst du pro Repo in einer Datei `agents.yaml` pflegen. Sie liegt im Wurzelverzeichnis des Repos (dem Projektordner auf dem Rechner) und wandert mit dem Code.

## Reihenfolge

Jeder Wert kommt aus der letzten Quelle, die ihn setzt:

1. **Standard** (in Hivemind eingebaut)
2. **agents.yaml** im Repo
3. **Projekteinstellungen** in Hivemind

Die Projekteinstellungen haben das letzte Wort. Wenn du dort einen Wert festlegst oder per Freigabe einen Befehl erlaubst, gilt er auch dann, wenn die Datei etwas anderes sagt. Listen (`tools`, `commands`) werden ersetzt, nicht zusammengefügt.

Die Windows-App liest die Datei vor jedem Lauf neu. Änderungen gelten ab dem nächsten Lauf, ohne Neustart.

## Schleifenbremse: Schwelle N

`loopThreshold` (Zahl 1 bis 20, Standard 3) legt fest, wie oft derselbe Agenten-Fehler (identischer Text) in Folge auftreten darf, bevor das Ticket mit dem Systemtag „Angehalten: Schleife“ angehalten wird. Eine zweite Rückgabe ohne neuen Commit hält das Ticket immer an, unabhängig von N. „Fortsetzen“ im Ticket hebt die Sperre auf. Details: bedienung.md, Abschnitt „Schleifenbremse“.

## Beispiel

```yaml
# agents.yaml (alle Felder sind optional)
baseBranch: main
loopThreshold: 3 # Schleifenbremse: so oft derselbe Fehler in Folge hält das Ticket an

developer:
  model: sonnet
  prompt: Halte dich an die Regeln aus CLAUDE.md.
  tools: [Read, Glob, Grep, Edit, Write, Bash]
  commands:
    - pnpm test
    - pnpm lint
  maxTurns: 60

reviewer:
  model: opus
  maxTokensPerTicket: 400000
```

Es gibt die Abschnitte `orchestrator`, `consultant`, `developer`, `reviewer` und `designer`. Je Abschnitt sind `model`, `prompt`, `tools`, `commands`, `maxTurns` und `maxTokensPerTicket` möglich. Unbekannte Felder werden ignoriert. `autoMerge` bleibt immer aus.

## UI-Tickets und der Designer

- Der Consultant prüft jedes Kriterium, ob ein Agent es mit seinen Werkzeugen belegen kann. Sonst markiert er es mit „Abnahme durch Sven“ und ergänzt eine Prüfanleitung. Der Reviewer behandelt solche Kriterien nicht als Blocker, mergt und schiebt das Ticket mit der Prüfanleitung nach „Bereit zum Testen“.
- Immer erlaubt für Entwickler und Designer, ohne Rückfrage: `pnpm store path`, `gh run list --branch <eigener Branch>` (exakter Vergleich), `gh run view <id> [--log-failed]` und `rm <Datei>` nur für Dateien, die der Agent im selben Lauf selbst mit Write angelegt hat (im Worktree, nie Ordner, nie `node_modules`, keine Platzhalter oder `-r`).
- Der Consultant markiert Tickets mit sichtbarer UI-Änderung mit der Zeile `Tag: ui` am Anfang der Beschreibung.
- Gibt es in `design/drafts` keinen passenden Entwurf oder muss er angepasst werden, schiebt der Consultant das Ticket in die Spalte „Design“. Gibt es einen passenden Entwurf, geht es direkt nach „Bereit“.
- Der Designer legt Entwurf sowie die Bilder „vorher“ und „nachher“ ins Ticket und stellt dir die Freigabe als Formular: „Passt der Entwurf?“ mit **Passt so** oder **Änderungen nötig** und einem Feld für Anmerkungen. Das Ticket steht dann in „Rückfrage / Freigabe“. Mit **Passt so** geht es nach „Bereit“ und der Entwickler startet; mit **Änderungen nötig** setzt der Designer deine Anmerkungen um und fragt erneut. Auch jede andere Frage des Designers kommt als Formular, nie als bloßer Kommentar.
- Der Entwickler hängt nach dem Merge der CI-Referenzen die Screenshots an das Ticket. Der Reviewer prüft, dass sie dort hängen.
- Bilder landen nie im Modellkontext. Agenten hängen sie nur per `attach_file` an. `Read` auf png, jpg, jpeg, webp und gif wird verweigert. Die Sperre hebst du pro Ticket auf: setze den Tag `bild-ansehen` oder schreib als Kommentar „schau dir das Bild an“ (Groß- und Kleinschreibung egal). Nur du als Mensch kannst das; Agenten ändern keine Tags. `attach_file` ist von der Sperre ausgenommen und liefert nur Anhang-ID und Namen zurück, nie Bilddaten.
- Entwickler und Designer erzeugen Screenshots der App mit `pnpm --filter @ab/web shot <seite>` (siehe Entwicklung) und hängen die Datei aus `.shots/` an, ohne sie anzusehen.

## Sicherheit

- Die Datei wird nur als Daten gelesen und gegen das Schema geprüft. Befehle daraus werden nie als Text ausgeführt, sondern wie Befehle aus den Projekteinstellungen von der Berechtigungsprüfung begrenzt (keine Verkettung, kein `git push`).
- Gelesen wird nur `agents.yaml` direkt im Repo-Wurzelverzeichnis. Links, Ordner und Dateien über 64 KB werden abgelehnt.
- Schreibe keine Zugangsdaten in die Datei. Sie liegt im Repo und ist für alle sichtbar, die es lesen können.

## Wenn die Datei ungültig ist

Der Lauf startet dann nicht. Die Fehlermeldung steht im Lauf des Tickets und nennt Datei, Zeile, Feld und Problem, zum Beispiel:

```
agents.yaml, Zeile 4: Feld „developer.maxTurns“ muss ein Wert vom Typ Zahl sein
```

Behebe den Fehler in der Datei und starte den Agenten erneut. Fehlt die Datei, läuft alles ohne Fehler mit Standard und Projekteinstellungen.

## Anzeige in den Projekteinstellungen

Unter **Projekteinstellungen > Agenten-Konfiguration** siehst du jeden Wert und ein Badge, woher er kommt: Standard, agents.yaml oder Projekteinstellungen. Ob die Datei gefunden wurde, meldet die App bei jedem Lauf. Vor dem ersten Lauf steht dort „Keine agents.yaml gefunden“. Bei einer ungültigen Datei erscheint die Fehlermeldung.
