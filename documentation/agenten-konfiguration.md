# Agenten-Konfiguration

Modelle, Prompts, Werkzeuge, Befehle und den Basis-Branch der Agenten pflegst du ausschließlich in Hivemind unter **Projekteinstellungen**. Die Konfiguration liegt auf dem Server. Eine Datei `agents.yaml` im Repo gibt es nicht mehr und wird nicht mehr gelesen.

## Reihenfolge

Jeder Wert kommt aus der letzten Quelle, die ihn setzt:

1. **Standard** (in Hivemind eingebaut)
2. **Projekteinstellungen** in Hivemind

Wenn du dort einen Wert festlegst oder per Freigabe einen Befehl erlaubst, gilt er. Listen (`tools`, `commands`) werden ersetzt, nicht zusammengefügt. Änderungen gelten ab dem nächsten Lauf.

## Berechtigungen

Was ein Agent darf, steckt pro Rolle in zwei Listen: `tools` (erlaubte Werkzeuge) und `commands` (erlaubte Shell-Befehle). Befehle werden nie als Text ausgeführt, sondern von der Berechtigungsprüfung begrenzt (keine Verkettung, kein `git push`). Fehlt ein Befehl, fragt der Agent per Formular nach; du gibst ihn einmalig („Nur dieses Mal“) oder dauerhaft frei. `autoMerge` bleibt immer aus.

## Vorlagen

Jede Rolle (`orchestrator`, `consultant`, `developer`, `reviewer`, `designer`) hat eine eingebaute System-Prompt-Vorlage mit dem Platzhalter `{{BASE}}` für den Basis-Branch. Dein Prompt-Zusatz in den Projekteinstellungen wird als „Project rules“ angehängt. Je Rolle sind `model`, `prompt`, `tools`, `commands`, `maxTurns` und `maxTokensPerTicket` einstellbar, dazu die Modellstufen nach Storypunkten.

## Slots

Wie viele Agenten gleichzeitig laufen, steuert „Parallele Agenten“ (1 bis 8) in den Projekteinstellungen. Mit „Einen Slot für Reviews freihalten“ bleibt immer ein Platz für den Reviewer frei. Weitere Läufe warten in der Warteschlange auf einen freien Slot.

## Migration von agents.yaml

Bestehende Werte aus einer `agents.yaml` wirken nicht mehr. So übernimmst du sie:

1. Öffne die Datei im Repo und **Projekteinstellungen > Agenten**.
2. Übertrage `baseBranch` und je Rolle `model`, `prompt`, `tools`, `commands`, `maxTurns` und `maxTokensPerTicket` in die gleichnamigen Felder. Die Werte haben dieselbe Bedeutung wie vorher.
3. Prüfe unter **Projekteinstellungen > Agenten-Konfiguration**, dass jeder Wert das Badge „Projekteinstellungen“ trägt.
4. Lösche die `agents.yaml` aus dem Repo.

Ohne diese Übernahme laufen die Agenten mit den Standardwerten.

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

- Die Konfiguration liegt nur auf dem Server, nicht im Repo. Ein Repo kann sie nicht verändern.
- Schreibe keine Zugangsdaten in Prompts. Sie sind für alle sichtbar, die das Projekt sehen.

## Anzeige in den Projekteinstellungen

Unter **Projekteinstellungen > Agenten-Konfiguration** siehst du jeden Wert und ein Badge, woher er kommt: Standard oder Projekteinstellungen.
