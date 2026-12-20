# Agenten-Konfiguration

Modelle, Prompts, Werkzeuge, Befehle und den Basis-Branch der Agenten pflegst du nur noch auf dem Server: in der Agenten-Bibliothek und in den Projekteinstellungen von Hivemind. Die frühere Konfigurationsdatei im Repo gibt es nicht mehr. Die App liest sie nicht und ein vorhandenes Exemplar hat keine Wirkung.

## Reihenfolge

Jeder Wert kommt aus der letzten Quelle, die ihn setzt:

1. **Standard** (in Hivemind eingebaut)
2. **Projekteinstellungen** in Hivemind

Wenn du dort einen Wert festlegst oder per Freigabe einen Befehl erlaubst, gilt er ab dem nächsten Lauf. Listen (`tools`, `commands`) werden ersetzt, nicht zusammengefügt. `autoMerge` bleibt immer aus.

## Anzeige in den Projekteinstellungen

Unter **Projekteinstellungen > Agenten-Konfiguration** siehst du jeden Wert und ein Badge, woher er kommt: Standard oder Projekteinstellungen.

## Schleifenbremse: Schwelle N

`loopThreshold` (Zahl 1 bis 20, Standard 3) legt fest, wie oft derselbe Agenten-Fehler (identischer Text) in Folge auftreten darf, bevor das Ticket mit dem Systemtag „Angehalten: Schleife“ angehalten wird. Eine zweite Rückgabe ohne neuen Commit hält das Ticket immer an, unabhängig von N. „Fortsetzen“ im Ticket hebt die Sperre auf. Details: bedienung.md, Abschnitt „Schleifenbremse“.

## Berechtigungsstufen

Was ein Agent darf, ist als Daten hinterlegt, nicht an Rollennamen im Code. Die Rechte sind in Bereiche gegliedert: Board, Code, CI, Befehle und Agenten. Je Bereich wählst du eine Stufe; unter „Erweitert“ schaltest du einzelne Rechte. Dazu kommen die erlaubten Zielspalten für Ticket-Verschiebungen. Unbekannte Rollen und unbekannte Werkzeuge sind verboten. Befehle laufen immer durch die Berechtigungsprüfung (keine Verkettung, kein `git push`).

## Vorlagen

Für die Standard-Agenten (Consultant, Designer, Entwickler, Reviewer) gibt es Vorlagen mit passenden Stufen, Werkzeugen, Befehlen und Prompt. Beim Serverstart legt Hivemind sie einmalig in der Agenten-Bibliothek an; vorhandene Einträge bleiben unberührt. Einen neuen Agenten legst du leer an oder dupliziert aus einem vorhandenen. Prompt-Änderungen erzeugen eine neue Version; mit „Zurücksetzen“ holst du eine ältere zurück.

## Slots

Jeder Agent hat `slotReserve` (Plätze, die für ihn frei bleiben) und `slotMax` (höchstens so viele gleichzeitige Läufe, leer = unbegrenzt). Zusammen mit der Anzahl paralleler Agenten des Projekts bestimmt das, wie viele Läufe gleichzeitig starten. Du pflegst beides am Agenten in der Bibliothek.

## Migration

Von der alten Konfigurationsdatei im Repo auf die Serverkonfiguration (Datenübernahme aus HIVE-206, Abschaltung der Datei in HIVE-211):

1. Beim Serverstart übernimmt HIVE-206 die bisherigen Rollen-Einstellungen der Projekte (`projects.agent_config`) in die Agenten-Bibliothek: Standard-Agenten, Verknüpfung je Projekt, Spaltenprompts und Orchestrator-Einstellungen. Der Schritt ist wiederholbar.
2. Werte, die nur in der alten Konfigurationsdatei standen, wurden nie auf dem Server gespeichert. Übertrage sie einmal von Hand: Modell, Prompt-Zusatz, Werkzeuge, Befehle, Limits und Basis-Branch in die Projekteinstellungen bzw. an den Agenten in der Bibliothek.
3. Prüfe unter **Projekteinstellungen > Agenten-Konfiguration**, dass die Badges „Projekteinstellungen“ zeigen und die Werte stimmen.
4. Starte einen Lauf und prüfe die Wirkung (Modell und Befehle im Lauf-Protokoll).
5. Lösche danach die alte Konfigurationsdatei aus dem Repo. Die Datenbankspalte `projects.agents_file` ist ungenutzt und wird in einem eigenen Ticket entfernt.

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

Schreibe keine Zugangsdaten in Prompts oder Befehle. Sie stehen in der Datenbank und im Lauf-Protokoll.
