# Agenten-Konfiguration (agents.yaml)

Modelle, Prompts, Werkzeuge, Befehle und den Basis-Branch der Agenten kannst du pro Repo in einer Datei `agents.yaml` pflegen. Sie liegt im Wurzelverzeichnis des Repos (dem Projektordner auf dem Rechner) und wandert mit dem Code.

## Reihenfolge

Jeder Wert kommt aus der letzten Quelle, die ihn setzt:

1. **Standard** (in Hivemind eingebaut)
2. **agents.yaml** im Repo
3. **Projekteinstellungen** in Hivemind

Die Projekteinstellungen haben das letzte Wort. Wenn du dort einen Wert festlegst oder per Freigabe einen Befehl erlaubst, gilt er auch dann, wenn die Datei etwas anderes sagt. Listen (`tools`, `commands`) werden ersetzt, nicht zusammengefügt.

Die Windows-App liest die Datei vor jedem Lauf neu. Änderungen gelten ab dem nächsten Lauf, ohne Neustart.

## Beispiel

```yaml
# agents.yaml (alle Felder sind optional)
baseBranch: main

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
