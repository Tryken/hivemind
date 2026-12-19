# Bedienung

## Anmelden

Beim allerersten Aufruf legst du dein Konto an (Benutzername, Passwort mit mindestens 12 Zeichen). Danach führt Hivemind dich direkt zur Zwei-Faktor-Einrichtung: QR-Code mit einer Authenticator-App scannen (z. B. Google Authenticator, 1Password, Aegis) und den sechsstelligen Code eingeben. Ab dann fragt der Login nach Passwort und Code.

Nach fünf falschen Passwörtern oder Codes ist die Anmeldung für 15 Minuten gesperrt.

## Navigation

Links liegt die Seitenleiste (Hauptnavigation) in drei Gruppen: „Projekt <KEY>“ (Board, Chat, Docs, Design, Archiv, Einstellungen), „Arbeitsplatz“ (Posteingang, Projekte, Agenten, Rechner, Server nur für Admins) und „Konto“ (Sicherheit, Abmelden, Token-Verbrauch, Serverstatus). Die Gruppenüberschriften klappst du per Klick auf und zu. Die Projekt-Punkte sind ausgegraut, solange du kein Projekt geöffnet hast. Die aktuelle Seite ist hervorgehoben. Eingeklappt zeigt die Leiste nur Icons mit Tooltip, die Gruppen trennen Linien. Die Board-Kopfzeile enthält nur noch Titel, Filter, „Alle anhalten“ und den Orchestrator-Link. Archiv, Docs, Design und Einstellungen erreichst du über die Seitenleiste.

In der Seitenleiste klappst du „Projekt“, „Arbeitsplatz“ und „Konto“ über ihre Überschrift auf und zu. Unter „Docs“ erscheinen die Bereiche Inhalt, Entscheidungen und Tickets. Mit Pfeil hoch und runter springst du zwischen den Einträgen. Ist der Server nicht erreichbar, zeigt die Leiste „Server nicht erreichbar“ mit der Schaltfläche „Erneut versuchen“.

Auf dem Handy (unter 768 Pixel Breite) gibt es keine Seitenleiste. Stattdessen liegt unten eine Leiste mit Posteingang, Board, Chat und Mehr. Board und Chat sind abgeblendet, solange du kein Projekt geöffnet hast; ein Tipp darauf führt zur Projektliste, ebenso „Mehr“ › „Projekte“. „Mehr“ öffnet ein Blatt mit denselben Gruppen wie die Seitenleiste (Projekt, Arbeitsplatz inklusive Server für Admins, Konto), Abmelden und dem Token-Verbrauch. Mit Escape oder einem Tipp daneben schließt du das Blatt.

Unten zeigt die Seitenleiste zwei Zeilen mit Balken: „5h-Fenster 42 %, neu ab 14:30“ und „Woche 63 %, neu ab Di 09:00“. Ab 80 % färben sich Text und Balken in der Warnfarbe. Ist ein Limit erreicht, steht dort „Limit erreicht, weiter ab …“ und die Warteschlange pausiert bis zum Reset (beim Wochenlimit genauso wie beim 5h-Limit). Die Werte kommen von den Agenten-Läufen; im Leerlauf fragt die App alle 15 Minuten selbst nach, falls das Claude-SDK das anbietet. Nach jedem Verbinden mit dem Server meldet die App die Werte sofort. Darunter steht „Stand 12:45“, also wann zuletzt echte Werte kamen; ist das länger als 30 Minuten her, steht „veraltet“ dahinter. Der Server speichert die letzten Werte, sie bleiben auch nach einem Server-Update sichtbar. Die Abfrage läuft über den lokalen Claude-Login des Rechners, nicht über den zentralen Token. Hat dieser Login kein Profilrecht, erscheint „Nutzung nicht abrufbar: Token ohne Profilrecht, `claude login` auf einem Rechner ausführen“; der Hinweis verschwindet, sobald Werte ankommen, und steht auch im Connector-Werkzeug `queue_state` (`usageNote`). Solange noch kein Wert bekannt ist, siehst du stattdessen die Zahl laufender und wartender Läufe bzw. die Update-Pause. Darunter steht der Serverstatus. Ist das Wochenbudget (siehe unten) erreicht, erscheint dort „Wochenbudget erreicht“. Ist das Tagesbudget eingeschaltet, kommt eine dritte Zeile „Tagesbudget 4,5 von 10 %“ dazu; ist es aufgebraucht, steht dort „Tagesbudget erreicht, weiter ab 00:00“. Mit dem Pfeil-Button oben klappst du die Leiste ein; dann bleiben nur die Symbole, der Name erscheint als Tooltip. Die Wahl bleibt im Browser gespeichert. Auf schmalen Fenstern (unter 768 Pixel) startet die Leiste eingeklappt und legt sich beim Ausklappen über den Inhalt. Mit Escape oder einem Klick daneben schließt du sie wieder.

Die Kopfzeile enthält nur noch die Suche (Strg K), die Benachrichtigungen und den Theme-Wechsel.

## Posteingang

Der Posteingang ist auf dem Handy die Startseite und sammelt alles, was auf dich wartet. Er zeigt die Karten aller Projekte zusammen, den Projektschlüssel siehst du auf jeder Karte. Ein Projekt öffnest du über „Board“ in der Leiste unten oder über „Mehr“ › „Projekte“. Die Karten sind in drei Abschnitte mit Anzahl gruppiert:

- **Rückfragen:** Agenten warten auf deine Antwort. „Beantworten“ öffnet das Ticket, die Antwort schickst du dort.
- **Freigaben:** Entwürfe, die auf deine Freigabe warten. Mit „Ansehen“ prüfst du sie, mit „Freigeben“ gibst du sie frei.
- **Bereit zum Testen:** Tickets in der Testspalte, bereit für deine Prüfung.

Dazu kommt oben der Abschnitt **Hängt**: Tickets in einer Agenten-Spalte oder in „In Arbeit“, die seit mehr als 15 Minuten ohne Lauf sind. „Neu starten“ stellt einen neuen Lauf in die Warteschlange.

## Warum wartet dieses Ticket?

Ein Ticket ohne laufenden Agenten zeigt den Grund unter dem Titel der Karte (eine Zeile) und oben im Detail (mit passendem Knopf). Gründe:

- **wartet auf HIVE-12** (Schloss): Vorgänger offen. „Trotzdem starten“ übersteuert die Sperre einmal.
- **wartet auf HIVE-12 (gleiche Dateien)** (Schloss): Ein Ticket in „In Arbeit“ oder „Review“ fasst dieselben Dateien an. Grundlage ist der Abschnitt „## Dateien“ (Bullet-Liste mit Pfaden oder Mustern wie `apps/api/src/agents/*`) in der Beschreibung; fehlt er, wird nicht gesperrt. „Trotzdem starten“ übersteuert die Sperre einmal. Der Grund steht auch in `queue_state` und `list_runs`.
- **Rechner offline:** „Rechner ansehen“ öffnet die Rechner-Seite.
- **5h-Limit bis 17:30**, **Tagesbudget erreicht**: Der Agent startet danach von selbst.
- **Warteschlange, Platz 3** und Projekt-Limit erreicht. Reihenfolge: Priorität 1 zuerst (dringende Tickets vor allen anderen, untereinander nach Spaltenrang, dann Alter). Danach wie bisher nach Spaltenrang, Priorität und Alter. Schloss, Pausen und Limits gelten weiterhin, auch für dringende Tickets.
- **Spalte hat keinen Agenten** („In Arbeit“ ohne Agent): „Agent starten“.
- **Entwickler hat abgegeben:** Das Ticket wartet in „Bereit zum Testen“ auf die Rückgabe.
- **Hängt seit n Min:** kein Lauf seit mehr als 15 Minuten, rot markiert, „Neu starten“.
- **Angehalten: Schleife:** Die Schleifenbremse hat das Ticket gestoppt (siehe unten). Kein Agent startet, bis du „Fortsetzen“ klickst.

### Schleifenbremse

Damit Rückgabe-Schleifen kein Kontingent verbrauchen, hält das Board ein Ticket an, wenn
- ein Entwickler-/Designer-Lauf zum zweiten Mal fertig wird, ohne dass der Branch einen neuen Commit hat (gleicher HEAD wie bei der letzten Rückgabe), oder
- derselbe Agenten-Fehler (identischer Text) mehrmals in Folge auftritt (Standard 3, einstellbar mit `loopThreshold`, siehe Agenten-Konfiguration).

Das Ticket bekommt den roten Systemtag „Angehalten: Schleife“, im Ticket-Detail steht oben der Grund mit dem Knopf **Fortsetzen**, und im Posteingang erscheint ein Eintrag „Angehalten“ mit dem letzten Grund und dem Link zum Ticket. „Fortsetzen“ entfernt den Tag, setzt die Zähler zurück und startet den Agenten der Spalte neu. Ein neuer Commit oder ein erfolgreicher Lauf setzt die Zähler von selbst zurück. Läufe auf dem Server ohne Repo melden keinen HEAD, dort greift nur der Fehler-Zähler.

**Stillstands-Alarm:** Hängt ein Ticket in einer Agenten-Spalte 15 Minuten ohne Lauf und ohne Wartegrund, meldet es sich einmal im Posteingang (Ticket, Spalte, Zeitpunkt, letzter Lauf, letzter Kommentar). Als geparkt gelten und melden sich nicht: offene Sperre, offene Rückfrage oder Freigabe, Rechner offline, Limit oder Tagesbudget, Warteschlange, „Bereit zum Testen“, „Wartet auf CI“ und pausierte Projekte. Über den Connector listet `list_stalled_tickets(project)` die Tickets im Stillstand.

Ohne Wartegrund entfällt die Zeile. Der Server aktualisiert die Gründe alle 30 Sekunden.

Beim Laden siehst du Platzhalter, ohne offene Punkte einen Leerzustand und bei einem Fehler eine Meldung mit Wiederholen. Spezifikation: F-45.

## Projekte

Auf der Startseite legst du Projekte mit einem Assistenten an. Er hat vier Schritte, mit **Zurück** kommst du ohne Datenverlust zu früheren Schritten:

1. **Basis:** Name und **Kürzel** (z. B. `CBS`). Das Kürzel wird aus dem Namen vorgeschlagen, muss eindeutig sein und taucht in jeder Ticket-ID auf (`CBS-12`).
2. **Maschine:** optional ein verbundener, nicht gesperrter Rechner. Ohne Maschine hat das Projekt noch keinen Lauf-Ort. Du kannst ihn später in den Projekteinstellungen setzen.
3. **Repository und Limits:** optional Pfad auf der Maschine und Repo-URL, dazu wie viele Agenten gleichzeitig laufen dürfen (1 bis 8, Standard 1).
4. **Zusammenfassung:** Angaben prüfen und **Projekt anlegen**. Danach öffnet sich das Board.

### GitHub-Account für Server-Agenten

Läuft ein Agent auf dem Server (Orchestrator, Berater), braucht er Zugriff auf das Repository. Dafür legst du einen Server-Account mit einem GitHub-Token an:

1. **Token erstellen:** auf GitHub unter Settings › Developer settings › Personal access tokens › **Fine-grained tokens** ein neues Token anlegen.
2. **Repositories begrenzen:** unter *Repository access* nur die Repositories wählen, die das Projekt braucht (*Only select repositories*).
3. **Rechte:** *Actions*: Read and write, *Contents*: Read, *Metadata*: Read. Keine Admin-Rechte und keine weiteren Rechte vergeben.
4. **Account anlegen:** in Hivemind einen Account mit Bezeichnung und Token speichern (nur als Admin). Das Token wird verschlüsselt abgelegt, danach siehst du nur die letzten 4 Zeichen. Mit „Token prüfen“ testest du, ob die Rechte reichen. Läuft das Token ab, zeigt „Token prüfen“ das Datum an der Karte („läuft am 30.06.2027 ab“). Ab 14 Tagen vorher erscheint eine Warnung mit Punkt und Text, abgelaufene Token stehen als Fehler da. Token ohne Ablauf (klassische Tokens) zeigen keine Zeile.
5. **Projekt zuordnen:** in den Projekteinstellungen Account, Repository (`owner/repo`) und Basis-Branch wählen. Das Projekt ist dann an dieses Repository gebunden.

Hinweis: Bestehende Ticket-Branches werden vom lokalen Agenten nicht automatisch per Rebase oder Reset verändert. Eine Rebase-Strategie ist geplant (siehe `docs/decisions.md`).

Jedes neue Projekt bekommt die Spalten:

| Spalte            | Bedeutung                                                   |
| ----------------- | ----------------------------------------------------------- |
| Neu               | Hier startet später der Consultant und verfeinert die Story |
| Rückfrage / Freigabe | Ein Agent wartet auf deine Antwort oder Freigabe         |
| Bereit            | Hier startet später der Entwickler                          |
| In Arbeit         | Ein Agent arbeitet daran                                    |
| Review            | Hier startet der Reviewer, prüft und merged nach `dev`      |
| Bereit zum Testen | Geprüft und gemerged, Tests grün, du prüfst                 |
| Fertig            | Abgenommen                                                  |

### Abnahme in „Bereit zum Testen“

Im Ticket (und im Posteingang) siehst du dort den Abschnitt „Abnahme“. Er zeigt die Punkte unter „Akzeptanzkriterien“ als Checkliste. Die Haken speichert Hivemind pro Ticket. Einen Punkt kannst du auch bewusst überspringen. Die Haken hängen am Text des Kriteriums: Änderst du den Wortlaut eines Kriteriums, gilt der Punkt als neu und der alte Haken entfällt.

- **Bestanden:** Schiebt das Ticket nach „Fertig“. Der Knopf ist gesperrt, bis alle Punkte gehakt oder übersprungen sind. Hängt noch ein offener Fehler am Ticket, fragt Hivemind vorher nach („Trotzdem bestanden“).
- **Bildbetrachter:** Ein Tipp auf einen Screenshot am Ticket öffnet ihn über dem ganzen Fenster auf abgedunkeltem Hintergrund. Zoom 100 bis 800 % per Mausrad, mit − / + oder am Handy mit zwei Fingern. Ist das Bild größer als das Fenster, verschiebst du es per Ziehen. „Zurücksetzen“ zeigt es wieder ganz. Mit Zurück / Weiter (oder den Pfeiltasten) blätterst du durch die Bilder des Tickets, der Zoom wird dabei zurückgesetzt. Schließen per Knopf, Esc oder Klick auf den dunklen Hintergrund.
- **Fehler melden:** Beschreibe, was passiert und was du erwartest. Optional hängst du ein Bild an oder nimmst es mit der Kamera auf. Hivemind legt ein Bug-Ticket an, das das Ursprungsticket blockiert. Mit dem Schalter „Zurück an die Entwicklung“ entsteht kein neues Ticket: Das Ursprungsticket geht mit deinem Befund als Kommentar nach „Bereit“.
- Im Posteingang stehen dieselben zwei Knöpfe. Fehlen noch Haken, steht dort „Prüfen“ statt „Fehler melden“ und führt ins Ticket.

Rückfragen und Freigaben teilen sich eine Spalte. Das Board setzt dort den Systemtag „Rückfrage“ oder „Freigabe“, damit du sie auseinanderhältst. Bestehende Boards werden beim Update umgestellt: Die Spalte „Rückfrage“ heißt jetzt „Rückfrage / Freigabe“. Die Design-Spalte „Freigabe“ (siehe unten) bleibt eine eigene Spalte. Alte Agenten-Prompts, die „Rückfrage“ nennen, funktionieren weiter.

### Wartet auf CI

- Nach dem Push wartet das Ticket auf die CI-Prüfung. Es trägt den Tag „Wartet auf CI“ und gilt als geparkt (kein Stillstands-Alarm).
- Zeitlimit: 45 Minuten. Ist die CI bis dahin nicht fertig, endet das Warten und du bekommst einen Eintrag im Posteingang.
- Sind alle Prüfungen durch, steht das Ergebnis als Kommentar am Ticket und der Agent läuft weiter.
- Erzeugt CI einen Screenshot-Commit, hängt Hivemind die geänderten Bilder als Anhänge ans Ticket.

## Backlog

Der Backlog (Seitenleiste, auf dem Handy unter „Mehr“) sammelt Ideen, die noch nicht geplant sind. Tickets dort starten keinen Agenten, erzeugen keine Benachrichtigung, stehen nicht im Posteingang und zählen nicht in den Agentengrenzen.

- **Schnellerfassung:** Titel tippen, Enter, nächstes Ticket. Alles andere ergänzt du später.
- **Reihenfolge:** Ziehe eine Zeile am Griff oder greife sie per Tastatur (Leertaste, Pfeiltasten, Leertaste). Die Reihenfolge ist die Priorität.
- **Planen:** Wähle Tickets aus und verschiebe sie „Nach Neu“ (der Consultant verfeinert) oder „Nach Bereit“. „Nach Bereit“ geht nur, wenn Beschreibung und Akzeptanzkriterien (`- [ ]`) vorhanden sind. Die Leiste zeigt die Summe der Punkte.
- Im Board erscheint der Backlog nicht als Spalte, nur als Link „Backlog 12“. Der Orchestrator kann Tickets mit der Spalte „Backlog“ anlegen; ohne Spalte landen sie in „Neu“.

## Board

- **Tags:** Karten zeigen ihre Tags als Chips. Systemtags („Rückfrage“, „Freigabe“, rot „Angehalten: Schleife“) sind farbig hinterlegt und setzt nur das Board. Die ersten beiden fallen nach deiner Antwort weg, „Angehalten: Schleife“ erst mit „Fortsetzen“. Eigene Tags fügst du im Ticket-Panel hinzu (siehe unten).
- **Nach Tags filtern:** Über der Spalten-Ansicht wählst du Tags aus. Mehrere Tags gelten zusammen (UND): Es erscheinen nur Tickets, die alle gewählten Tags tragen. Der Server sucht dabei in allen Tickets des Projekts, nicht nur in den geladenen Karten. „Filter zurücksetzen“ zeigt wieder alles.
- **Epic auf der Karte und Epic-Filter:** Gehört ein Ticket zu einem Epic, zeigt die Karte einen Chip mit dem Epic-Namen und dem Fortschritt (fertige von allen Tickets, z. B. 2/5). Unter der Tag-Leiste wählst du Epics zum Filtern aus. Mehrere Epics gelten alternativ (ODER), weil ein Ticket nur ein Epic hat. Auf dem Handy scrollt die Leiste seitwärts.
- **Ticket anlegen:** Plus an einer Spalte, Titel tippen, Enter. Esc schließt das Feld.
- **Ticket-Typen:** Jedes Ticket ist eine Story (Standard) oder ein Bug. Beim Anlegen wählst du den Typ unter dem Titelfeld. Die Karte zeigt ein Symbol (Lesezeichen für Story, Käfer für Bug) mit Farbe, Screenreader lesen „Story“ oder „Bug“. Bestehende Tickets sind Stories.
- **Filter:** Oben rechts filterst du das Board nach Alle, Story oder Bug. Passt kein Ticket, steht dort ein Hinweis, mit „Alle“ siehst du wieder alles.
- **Bug-Vorlage:** Hat ein Bug noch keine Beschreibung, füllt das Ticket sie mit den Abschnitten „Schritte zum Nachstellen“, „Erwartet“ und „Tatsächlich“. Eine vorhandene Beschreibung bleibt unverändert. Der Entwickler-Agent schreibt bei Bugs zuerst einen Test, der den Fehler zeigt, und behebt ihn dann.
- **Verschieben:** Karte ziehen und ablegen. Die Karte bewegt sich sofort, der Server bestätigt im Hintergrund. Klappt das nicht, springt sie zurück und eine Meldung erklärt warum.
- **Ticket am Handy:** Unter Desktop-Breite öffnet sich das Ticket als Vollbild. Der Pfeil „Zurück zum Board“ oben links schließt es. „Weiter nach <Spalte>“, „Verschieben nach …“ und „Antworten“ auf eine Rückfrage sind dort mindestens 44 Pixel hoch. Ab Desktop-Breite bleibt es das Seitenpanel. Bei reduzierter Bewegung erscheint das Ticket ohne Animation.
- **Per Knopf verschieben:** Im geöffneten Ticket schiebt „Weiter nach <Spalte>“ das Ticket in die Spalte rechts davon (Tastatur: Alt+→). In der letzten Spalte fehlt der Knopf. Das Menü „Verschieben nach …“ bietet alle anderen Spalten an. Dasselbe steht auf der Karte im Rechtsklick-Menü und hinter den drei Punkten. Das Ticket landet oben in der Zielspalte, ein Agent startet wie beim Ziehen, wenn die Zielspalte einen hat. Im Menü wählst du mit Pfeil hoch/runter und Enter, Esc schließt es.
- **Spalten:** Doppelklick auf den Spaltennamen zum Umbenennen. Leere Spalten lassen sich dabei auch löschen. „Spalte hinzufügen“ steht rechts neben der letzten Spalte.
- **Handy:** Auf schmalen Bildschirmen zeigt das Board genau eine Spalte. Oben stehen Tabs mit Spaltenname und Anzahl (inklusive noch nicht geladener Tickets), die Leiste scrollt waagerecht und die aktive Spalte bleibt sichtbar. Du wechselst per Tipp auf einen Tab oder indem du nach links oder rechts wischst. Karten ziehst du dort nicht, verschiebe sie über den Knopf im geöffneten Ticket. Bei Reduced Motion entfällt die Wechsel-Animation.
- **Viele Karten:** Hat eine Spalte mehr als 50 geladene Karten, zeichnet das Board nur die sichtbaren (plus ein paar darüber und darunter). Das hält das Board flüssig. Ziehen, Umsortieren per Tastatur und Scrollen funktionieren wie sonst, „Mehr laden“ steht unter der letzten Karte. Der Zähler im Spaltenkopf bleibt die Gesamtzahl.
- **Live:** Änderungen erscheinen ohne Neuladen in allen offenen Tabs und Geräten.
- **Archiv:** Tickets, die länger als N Tage (Standard 14) in „Fertig“ liegen, archiviert der Server automatisch (stündliche Prüfung). Sie verschwinden vom Board. Tickets mit laufendem Agenten bleiben vorerst liegen. Über „Archiv“ oben rechts durchsuchst du sie, der Filter „Alle inklusive archiviert“ sucht zusätzlich im Board. „Wiederherstellen“ legt das Ticket oben in seine Spalte zurück (bei „Fertig“ beginnt die Frist neu).
- **Von Hand archivieren:** „Archivieren“ im Karten-Menü (⋯ oder Rechtsklick) und im Ticket-Detail. Danach erscheint 8 Sekunden lang ein Hinweis mit „Rückgängig“ (per Tastatur erreichbar). Rückgängig setzt das Ticket in dieselbe Spalte an dieselbe Stelle. Wurde es zwischendurch schon wiederhergestellt, bekommst du eine Meldung und nichts wird überschrieben. Arbeitet gerade ein Agent daran, fragt ein Dialog nach; erst „Stoppen und archivieren“ stoppt ihn, „Abbrechen“ ändert nichts. Archivierte Tickets starten keine Läufe und fehlen im Posteingang.

## Ticket-Panel

Ein Klick auf eine Karte öffnet das Ticket rechts neben dem Board. Bereits geöffnete Tickets erscheinen sofort, weil sie im Speicher bleiben. Schon beim Überfahren mit der Maus wird das Ticket vorgeladen.

- Titel direkt im Feld ändern, Enter speichert.
- **Typ:** Story oder Bug. Orchestrator, Consultant und der Connector können ihn ebenfalls setzen.
- Storypoints (1, 2, 3, 5, 8, 13) und Priorität (Dringend, Hoch, Mittel, Niedrig) wählen.
- **Tags:** Tag eintippen und Enter drücken, das Feld schlägt bereits genutzte Tags des Projekts vor. Mit dem × am Chip entfernst du einen Tag. Tags sind klein geschrieben, bis 24 Zeichen lang (Buchstaben, Ziffern, Leerzeichen, `_`, `.`, `-`), höchstens 10 pro Ticket. „Rückfrage“ und „Freigabe“ sind reserviert und nicht entfernbar.
- **Beschreibung** ist Markdown, inklusive Checklisten (`- [ ]`), Code und Tabellen. „Bearbeiten“ öffnet den Editor.
- **Aufbau des Tickets:** Unter dem Titel steht eine offene Rückfrage oder Freigabe als fixierte Karte „Offene Rückfrage“, bis du antwortest. Darunter folgen die Reiter „Verlauf“, „Lauf“ und „Anhänge“. Spalte, Typ, Punkte, Priorität, Tags und Abhängigkeiten stecken in der einklappbaren Zeile „Eigenschaften“.
- **Anhänge:** „Datei anhängen“ lädt eine Datei hoch (bis 20 MB). Bilder erscheinen als Galerie mit großer Vorschau; ein Klick öffnet die Großansicht. Dort wechselst du mit den Pfeiltasten, Esc schließt sie. Bilder mit „vorher“ und „nachher“ im Namen stehen auch im Verlauf nebeneinander unter dem letzten Agenten-Kommentar. Hat der Agent kein Formular gestellt, antwortest du neben den Bildern mit „Passt“ oder „Änderungen“ (mit Textfeld). Die Antwort landet als Kommentar im Verlauf. Bilder gehen nie an einen Agenten, außer das Ticket nennt sie per `attachment:`-Verweis.
- **Verlauf:** Kommentare von dir und später von den Agenten, ebenfalls Markdown. Das Eingabefeld steht oben, darunter die Kommentare mit dem neuesten zuerst; „Ältere Kommentare laden“ steht am Ende der Liste. Kommt ein Kommentar live dazu, während du weiter unten liest, springt die Ansicht nicht. Stattdessen erscheint „1 neuer Kommentar oben“, ein Tipp scrollt nach oben. Die Agenten bekommen die Kommentare weiterhin in zeitlicher Reihenfolge. Eigene Kommentare (auch über den Connector) löschst du über das Menü „⋯“ am Kommentar; Admins löschen alle menschlichen Kommentare. Agenten-Kommentare und Rückfragen ohne Antwort lassen sich nicht löschen. Danach steht im Verlauf „Kommentar entfernt“ ohne Text, und 8 Sekunden lang bietet ein Hinweis „Rückgängig“ an (Esc schließt ihn). Nach Ablauf wird der Text endgültig gelöscht. Schlägt das Löschen fehl, bleibt der Kommentar und „Erneut versuchen“ erscheint.
- **Builds:** Im Reiter „Lauf“ zeigt der Abschnitt „Builds“ die letzten Läufe des Ticket-Branches auf GitHub (Workflow, Ergebnis, Dauer, Link). Bei einem roten Lauf steht der Name des fehlgeschlagenen Schritts dabei. „CI starten“ und „Screenshots neu erzeugen“ starten den Workflow „CI“ beziehungsweise „Update screenshots“ auf dem Branch. Solange ein Lauf aktiv ist, aktualisiert sich die Ansicht alle 30 Sekunden, danach nicht mehr. Der Server speichert die Antworten von GitHub zwischen, ein Seitenaufruf löst also keinen eigenen Abruf aus.
- **Screenshots auf alten Branches:** Der Workflow „Update screenshots“ wird immer von `dev` gestartet (`gh workflow run update-screenshots.yml --ref dev -f branch=<Ticket-Branch>`). Er testet den Ticket-Branch, nimmt Playwright-Konfiguration und Entwurfs-Renderer aber von `dev`, funktioniert also auch auf Branches, die älter als der Workflow sind. Die Bilder landen als Commit auf dem Ticket-Branch. Entwickler und Designer dürfen genau diesen Befehl für den eigenen Branch ohne Rückfrage ausführen (dazu lesend `gh run list/view/watch`); fremde Branches und andere Workflows brauchen deine Freigabe.
- **Block „Code“ im Ticket-Detail (Tab „Lauf“):** oben der Branch-Name (Tippen kopiert ihn) mit dem CI-Status daneben. Darunter steht eine Zeile wie „5 Commits vor dev, letzter vor 10 Minuten“ (der genaue Zeitpunkt steht im Tooltip) und drei Links nach GitHub: Branch, Änderungen gegen dev (Vergleich) und Commits. Die Liste der geänderten Dateien klappst du auf; oben steht die Summe (Dateien, Zeilen + und −), je Datei siehst du + und − sowie neu, geändert oder gelöscht. Ein Klick auf eine Datei öffnet ihre Änderung im GitHub-Vergleich. GitHub listet höchstens 300 Dateien, dann erscheint ein Hinweis. Ohne Branch steht dort „Kein Branch“. Ist das Projekt nicht mit GitHub verbunden, siehst du nur den Branch-Namen ohne Links. Ist der Branch gelöscht oder gemergt, zeigt der Block einen Hinweis statt eines Fehlers. Antworten von GitHub merkt sich der Server etwa eine Minute.
- **CI-Symbol auf der Karte:** neben dem Schlüssel: Kreisel = läuft, Haken = grün, Kreuz = rot, Strich = keine CI. Der Tooltip nennt den Zeitpunkt des Abrufs. Ist das Projekt nicht mit GitHub verbunden, erscheint kein Symbol, und der Abschnitt „Builds“ verweist auf die Projekteinstellungen.
- Esc oder das X schließt das Panel.
- **Epic zuordnen:** Unter „Eigenschaften“ wählst du im Feld „Epic“ ein Epic oder „Kein Epic“ (entfernt die Zuordnung).

## Epics

Unter „Epics“ in der Projekt-Navigation legst du Epics an, benennst sie um und löschst sie. Jedes Epic zeigt seine Tickets, „fertig von gesamt“ (Tickets und Punkte) und einen Fortschrittsbalken. Über das X neben einem Ticket entfernst du es aus dem Epic. Ein Name, den es im Projekt schon gibt (Groß-/Kleinschreibung egal), sperrt das Speichern. Löschst du ein Epic, bleiben seine Tickets erhalten und verlieren nur die Zuordnung. Die Liste zeigt die Tickets, die im Board geladen sind.

- **Anlegen:** „Epic anlegen“ auf der Seite „Epics“, Namen eintippen, Enter. Danach ordnest du Tickets im Ticket-Panel unter „Eigenschaften › Epic“ zu.
- **Filtern:** Im Board wählst du unter der Tag-Leiste ein oder mehrere Epics (ODER).
- **Umbrella-Tickets als Epics:** Die früheren Sammel-Tickets HIVE-158 (158a–158e) und HIVE-164 (164a–164g) sind Epics mit ihren Untertickets. Ein Admin überträgt sie mit `pnpm --filter @ab/server db:migrate-epics [PROJEKT]` (braucht `DATABASE_URL`, mehrfaches Ausführen ist unbedenklich). Die Umbrella-Tickets selbst bearbeitest du nicht mehr, Arbeit läuft in den Untertickets.

## Ticket schnell anlegen

- „Neues Ticket“ gibt es überall: Plus in der Kopfzeile (Handy) bzw. Knopf „Neues Ticket“ (Desktop) und in der Befehlspalette (Strg+K).
- Formular: Projekt (vorbelegt), Titel, Text (optional, am Handy per Diktat der Tastatur), Typ und Bilder. Das Ticket landet in „Neu“, dort verfeinert der Consultant.
- **Teilen aus anderen Apps:** Ist Hivemind als App installiert (siehe unten), erscheint es im Teilen-Menü des Handys. Text oder Screenshot teilen öffnet das Formular vorbefüllt mit dem Hinweis „Aus anderer App geteilt“. Bist du nicht angemeldet, meldest du dich an und landest danach wieder im Formular.
- **Rückgängig:** Nach Verschieben und „Alle anhalten“ erscheint 8 Sekunden lang der Knopf „Rückgängig“ (per Tab erreichbar). Hat zwischendurch ein Agent das Ticket bewegt, kommt eine Meldung und nichts wird überschrieben.

## Suchen und Tastenkürzel

| Kürzel              | Wirkung                                     |
| ------------------- | ------------------------------------------- |
| Strg+K (Mac: Cmd+K) | Befehlspalette: Projekte, Tickets, Aktionen |
| Pfeiltasten, Enter  | In der Befehlspalette auswählen und öffnen  |
| Esc                 | Palette, Panel oder Eingabe schließen       |

## Benachrichtigungen

Die Glocke oben rechts zeigt ungelesene Einträge, z. B. wenn ein Agent eine Frage hat oder ein Ticket bereit zum Testen ist. Ein Klick springt ins Ticket und markiert den Eintrag als gelesen.

### Push-Nachrichten aufs Handy

Hivemind kann dir Nachrichten schicken, auch wenn die App geschlossen ist: bei neuer Rückfrage, neuer Freigabe, Ticket in „Bereit zum Testen“, Fehler und erreichtem Limit. Du brauchst dafür kein Apple-Konto.

- **Aktivieren:** Beim ersten Öffnen fragt Hivemind einmal, ob es Benachrichtigungen schicken darf. Tippe auf „Aktivieren“ und bestätige die Erlaubnis des Browsers. Später geht es jederzeit unter „Benachrichtigungen“ in der Seitenleiste.
- **Pro Gerät:** Jedes Gerät meldest du einzeln an. „Auf diesem Gerät abmelden“ entfernt es wieder.
- **Einstellungen:** Rückfragen, Freigaben, „Bereit zum Testen“, Fehler und Limit schaltest du einzeln ab. Standard: alle an. Meldungen zum Limit kommen höchstens alle 10 Minuten.
- **Tippen auf die Nachricht** öffnet direkt das Ticket.
- **iPhone:** Push geht ab iOS 16.4, aber nur, wenn du Hivemind zum Home-Bildschirm hinzugefügt hast (Teilen › Zum Home-Bildschirm) und von dort öffnest. In Safari selbst gibt es keine Push-Nachrichten.
- **Erlaubnis abgelehnt?** Erlaube Benachrichtigungen für Hivemind in den Einstellungen des Browsers oder Handys und lade die Seite neu.

## Standard-Freigaben

Diese harmlosen Befehle laufen für Entwickler, Reviewer und Designer ohne Rückfrage. Die Liste ist fest mitgeliefert und steht in den Server-Einstellungen unter „Standard-Freigaben“ (nur Ansicht).

- **Git lesen:** `git status`, `git log`, `git show`, `git diff`, `git ls-tree` (mit Argumenten; Pfade mit `..`, absolute Pfade, Sonderzeichen und Schreib-Optionen wie `--output` werden abgelehnt).
- **CI lesen:** `gh run list`, `gh run view <Lauf-ID>` (auch mit `--log-failed`).
- **Konflikte in Bildern lösen:** `git checkout --ours|--theirs <Pfad> …` und `git add <Pfad> …` mit mehreren Pfaden in einem Befehl, wenn jeder Pfad unter `apps/web/e2e/__screenshots__/` liegt. `git checkout` an anderer Stelle fragt weiter nach.

Verkettung (`&&`, `;`, `|`), Umleitung (`>`, `>>`) und Unterbefehle (`$(...)`, Backticks) bleiben gesperrt.

## Projekteinstellungen

Die Einstellungen sind in Abschnitte gegliedert, jeder mit eigener Adresse (`/p/KEY/settings/allgemein`, `/ordner`, `/agenten`, `/budget`, `/design`). `/p/KEY/settings` führt auf „Allgemein“. Links steht die Unternavigation (auf dem Handy eine Tab-Leiste), dieselben Punkte erscheinen unter „Einstellungen“ in der Seitenleiste. Jeder Abschnitt lädt für sich; ein Fehler in einem Abschnitt blockiert die anderen nicht.

Jeder Abschnitt hat unten eine feste Leiste mit „Speichern“ und „Verwerfen“ und speichert nur seine eigenen Felder. Bei Änderungen zeigt sie „Ungespeicherte Änderungen“. Wechselst du dann den Abschnitt, fragt ein Dialog: „Weiter bearbeiten“, „Verwerfen“ oder „Speichern und wechseln“ (Esc = weiter bearbeiten). Agentenzahl 0 und Budget 0 zeigen eine Warnung.

Zuordnung: **Allgemein** (Name, Pausieren, Archivieren, Projektdokument) · **Ordner** (Rechner, Projektordner, Orchestrator-Ort, Claude-Token für den Server) · **Agenten** (Min/Max, Übersteuern, Rollen, Modelle) · **Budget** (Tagesbudget, Platz für Reviews, Orchestrator-Freigabe, Warteschlange) · **Design** (Doku neu aufbauen). Archivieren und Löschen des Projekts gibt es noch nicht.

**Orchestrator-Freigabe** (Budget, Standard: an): Fragt ein Agent nach einer Befehlsfreigabe, prüft zuerst der Orchestrator. Harmlose Befehle (lesen, `git add`, `git checkout -- <Pfade>`, `git merge --abort`, `git diff/log/status`, `gh run list/view`) gibt er nur „Nur dieses Mal“ frei. Alles Riskante (Löschen, Push, Zugangsdaten, Netzwerk, Paketänderungen, Pfade außerhalb des Arbeitsordners) und alles Unklare geht weiter an dich; diese Sperrliste steht fest im Code. Jede Entscheidung steht als Kommentar im Ticket (Befehl, Ja/Nein, Begründung) und im Posteingang als „Vom Orchestrator freigegeben“. Derselbe Befehl wird pro Ticket höchstens dreimal automatisch freigegeben. Schaltest du die Einstellung aus, fragt jeder Agent dich direkt.

Die Felder im Einzelnen:

- **Min und Max:** wie viele Agenten in diesem Projekt parallel laufen dürfen (Min ab 1, Min höchstens Max, Max bis 8). Bei Min = Max gilt ein fester Wert. Die aktuelle Zahl liegt zwischen Min und Max und wird als „3 von 1–8“ angezeigt (hier und in der Agenten-Ansicht). Ohne **Tagesbudget (Tokens)** gilt Max. Mit Budget zählt der Verbrauch (Ein- und Ausgabe) der heutigen Läufe; ist er zu mehr als 10 Prozentpunkten schneller als der Tag verstreicht, sinkt die Zahl um einen Schritt Richtung Min („gedrosselt“). Liegt er so weit darunter und warten Läufe, steigt sie wieder Richtung Max. Pro Projekt ändert sich die Zahl höchstens alle 15 Minuten; die Tagesgrenze ist 0 Uhr Serverzeit. Die Anzeige steht auch im Board-Kopf. Laufende Agenten werden nie abgebrochen, es starten nur weniger neue.
- **Übersteuern:** In der Agenten-Ansicht und hier ändern „Weniger“ und „Mehr“ die aktuelle Zahl von Hand. Das gilt bis zum Ende des Tages (Serverzeit) oder bis „Übersteuerung aufheben“. Per MCP geht das mit `set_agent_override`.
- **Rechner:** auf welchem verbundenen Rechner die Entwickler-Agenten dieses Projekts arbeiten.
- **Projektordner auf dem Rechner:** wo das Repo auf diesem Rechner liegt.
- **Orchestrator und Consultant laufen auf:** „Rechner des Projekts“ (Standard) oder „Server“. Entwickler-Agenten laufen immer auf dem Rechner. „Server“ lässt sich erst wählen, wenn unter „Claude-Token für den Server“ ein Token hinterlegt ist. Siehe [Server-Läufe](#server-läufe).
- **Projekt pausieren:** Agenten starten keine neuen Tickets.
- **Archivieren nach (Tage):** eigener Wert für dieses Projekt (ganze Zahl ab 1). Leer heißt: der globale Wert gilt.
- **Globaler Standard:** gilt für alle Projekte ohne eigenen Wert, voreingestellt sind 14 Tage. Er wird beim Verlassen des Feldes gespeichert.
- **Doku neu aufbauen:** verarbeitet einmalig alle Tickets in „Fertig“ und im Archiv sowie die Repo-Doku (`docs/` und `documentation/`) und zeigt den Fortschritt („x von y Tickets“, „x von y Dateien“). Die Repo-Doku liest der Rechner des Projekts aus dem Stand der Basis-Branch. Ist der Rechner offline, bleibt der Lauf wartend („Wartet auf den Rechner“) und läuft weiter, sobald er online ist. Dasselbe startet das Connector-Werkzeug `rebuild_docs`. Nach dem Umstieg auf das Embedding-Modell (multilingual-e5-small, im Server-Image mitgepackt) musst du die Doku einmal neu aufbauen, weil alte Hash-Vektoren und neue Modell-Vektoren nicht gemischt werden dürfen. Lädt das Modell nicht, nutzt der Server mit Warnung im Log den Hash-Rückfall.
- **Repo-Doku nach dem Merge:** Nach jedem erfolgreichen Reviewer-Lauf schickt die Windows-App geänderte Markdown-Dateien aus `docs/` und `documentation/` an den Server. Unveränderte Dateien werden übersprungen (SHA-256 je Datei, der Stand liegt pro Projektordner auf dem Rechner).
- **Projektdokument:** Ziel, Architektur und wichtige Entscheidungen in Markdown. Jeder Agent bekommt es mit, also kurz halten (ein paar tausend Tokens).

## Server-Läufe

Orchestrator und Consultant können statt auf deinem Rechner auf dem Server laufen. Das ist praktisch, wenn kein Rechner online sein soll, damit der Chat antwortet. Entwickler-Agenten bleiben immer lokal, denn nur dort liegen Repo und Git.

1. Auf deinem Rechner `claude setup-token` ausführen und den Token kopieren.
2. In den Projekteinstellungen unter „Claude-Token für den Server“ einfügen und „Token speichern“ klicken. Der Token gilt für den ganzen Server, nicht für ein einzelnes Projekt. Mit „Token ersetzen“ tauschst du ihn aus, mit „Token löschen“ entfernst du ihn.
3. Bei „Orchestrator und Consultant laufen auf“ den Eintrag „Server“ wählen und speichern.

Gut zu wissen:

- Der Token wird verschlüsselt gespeichert (AES-256-GCM, Schlüssel aus `APP_SECRET`) und nie wieder angezeigt, auch nicht in Logs, Fehlermeldungen oder der API. Die Seite zeigt nur „Token vorhanden“ und wann er gespeichert wurde.
- Server-Läufe haben dieselben Werkzeuge und Regeln wie lokale Läufe. Sie arbeiten ohne Repo und ohne Git-Worktree, der Consultant sieht also nur das Ticket und das Projektdokument, nicht den Code. Tokens werden wie bei lokalen Läufen gezählt.
- Warteschlange, Projekt-Pause und das 5-Stunden-Limit gelten auch für Server-Läufe.
- Löschst du den Token, stellen sich alle Projekte automatisch auf „Rechner des Projekts“ zurück.
- **Wichtig bei `APP_SECRET`:** Ändert sich der Wert, kann der gespeicherte Token nicht mehr entschlüsselt werden. Der Lauf bricht dann mit „Der gespeicherte Claude-Token ist nicht lesbar“ ab. Lösung: Token in den Projekteinstellungen neu hinterlegen.
- Startet der Server neu, während ein Server-Lauf aktiv war, geht dieser Lauf zurück in die Warteschlange.

## Docs

Im Board öffnest du über **Docs** (oder per Strg+K) die Dokumentation des Projekts. Die Seite zeigt:

- **Inhalt:** Inhaltsverzeichnis der indexierten Dokumentation als aufklappbarer Baum mit Anzahl der Einträge je Thema, bis zur sechsten Überschriftenebene. Ein Abschnitt mit Unterabschnitten (zum Beispiel „API“ mit Login, Board und Rechner) hat einen eigenen Pfeil zum Aufklappen. Ein Klick auf seinen Titel zeigt seinen eigenen Text, ein Klick auf einen Unterabschnitt dessen Text. Ohne indexierte Dokumentation steht dort „Noch kein Inhaltsverzeichnis“.
- **Details:** Die Ansicht zeigt den ganzen Text des Abschnitts, nicht gekürzt, darunter die verknüpften Einträge (etwa die Unterabschnitte). Ein Klick auf einen verknüpften Eintrag öffnet ihn.
- **Suche:** Suchfeld mit Trefferliste. Ein Klick auf einen Treffer lädt die Details und verknüpfte Einträge. Solange die Suche nicht angebunden ist, weist die Seite darauf hin und liefert keine Treffer.
- **Graph neu aufbauen:** In den Projekteinstellungen baut **Doku neu aufbauen** den Wissensgraph aus Repo-Doku und erledigten Tickets neu auf. Der Lauf ersetzt je Datei den alten Stand, ist also gefahrlos wiederholbar.
- **Projektdokument:** der Markdown-Text aus den Projekteinstellungen. Rohes HTML wird nicht angezeigt.
- **Entscheidungen:** Liste mit Verweis auf das Ticket und die betroffenen Code-Symbole. Ist der Wissensgraph (Neo4j) nicht erreichbar, steht dort „Der Wissensgraph ist gerade nicht erreichbar. Prüfe die Neo4j-Verbindung.“ mit der Schaltfläche „Erneut versuchen“. Die genaue Ursache (HTTP-Status oder Cypher-Meldung, nie das Passwort) steht im Server-Log. Der Server startet auch ohne Neo4j und richtet das Schema beim nächsten Zugriff ein.
- **Tickets:** ein Eintrag je erledigtem Ticket mit Link zum Ticket. Sobald ein Ticket nach „Fertig“ wechselt, setzt der Server den Eintrag ohne KI aus Titel, Ziel, abgehakten Kriterien, dem letzten Entwickler- und Reviewer-Kommentar, betroffenen Dateien und F-IDs zusammen. Wechselt das Ticket erneut, wird derselbe Eintrag aktualisiert.

**Screenshots am Ticket (HIVE-179):** Hängt jemand ein PNG-Bild an ein Ticket, erzeugt der Server beim Upload ein Vorschaubild (höchstens 320 px breit) und legt einen Eintrag in der Glocke an („Neuer Screenshot an …“). Verweist ein Kommentar per `attachment:<Ticket>/<ID>` auf Bilder, zeigt der Verlauf unter dem Text deren Vorschaubilder; ein Klick öffnet den Reiter „Anhänge“ (Anker `#anhaenge`). Ältere Anhänge ohne Vorschaubild werden in voller Größe geladen. Screenshots aus „Update screenshots“ lösen einen gemeinsamen Eintrag aus.

**Markdown:** Projektdokument und Ticket-Beschreibungen zeigen GFM-Tabellen, Mermaid-Diagramme (```` ```mermaid ````, die Bibliothek wird erst geladen, wenn ein Block vorkommt), Bilder aus Anhängen (`![Beschreibung](attachment:HIVE-1/<id>)`, die Beschreibung erscheint als Bildunterschrift; externe Bilder werden nicht geladen) und Ticket-Keys als Links. Verweise auf Entscheidungen oder Doku-Einträge sind noch keine Links, dafür gibt es keine eigene Seite.

Beim Laden siehst du Platzhalter, ohne Inhalt einen Hinweis, bei Fehlern die Meldung mit **Erneut versuchen**.

> **Hinweis:** Die Suche ist vorerst ein Platzhalter. Sie liefert noch keine Treffer und zeigt dazu einen Hinweis. Sie wird angebunden, sobald der Wissensgraph mit lokalen Embeddings fertig ist (F-21).

## Orchestrator

Auf dem Board oben rechts „Orchestrator“ (oder Strg+K, „Projekt: Orchestrator“). Du schreibst, was du vorhast, er erledigt die Board-Arbeit:

- **Tickets anlegen**, auch viele auf einmal. Eine Markdown-Liste mit `- [ ]` und `- [x]` reicht: Offenes landet in „Neu“ (der Consultant übernimmt), Kleines und Klares in „Bereit“, Erledigtes in „Fertig“.
- **Stand abfragen**, z. B. „Was liegt in Bereit?“.
- **Tickets lesen** (`get_ticket`): Standardmäßig Titel, Spalte, Akzeptanzkriterien (die Checkliste aus der Beschreibung) und der letzte Kommentar. Mit `full=true` kommt der ganze Kommentarverlauf dazu. Anhänge erscheinen nur als Verweis (Name und ID), nie mit Inhalt. Zusätzlich liefert `get_ticket` „blockiert durch“ (`blockedBy`: Key, Titel, Spalte und Erledigt-Flag der Vorgänger, ohne Vorgänger eine leere Liste) und die Gegenrichtung `blocks` (Tickets, die auf dieses warten). `get_board` nennt pro Karte ihre Vorgänger (`blockedBy`) inklusive Spalte, damit du ohne Startversuch siehst, worauf ein Ticket wartet.

**Abhängigkeiten im Board:** Ein Ticket startet erst, wenn alle Vorgänger in „Fertig“ liegen. Solange das nicht der Fall ist, zeigt die Karte „wartet auf HIVE-X (Spalte)“. Liegt der Vorgänger in „Bereit zum Testen“, steht dort hervorgehoben „wartet auf Abnahme durch Sven“, und der Vorgänger zeigt „blockiert N Tickets“. Im Ticket-Detail listet der Abschnitt „Blockiert durch“ die Vorgänger mit Link und Spalte, darunter „Blockiert“ die Tickets, die von diesem abhängen. Zyklen zwischen Tickets lehnt der Server ab.
- **Tickets bearbeiten** (`update_ticket`): Titel, Beschreibung, Priorität, Storypunkte und zugewiesene Rolle. Mindestens ein Feld ist nötig, es gelten dieselben Regeln wie in der Oberfläche, und Fehler meldet er auf Deutsch. Die Änderung erscheint sofort im Board. Beide Werkzeuge gelten nur für Tickets des eigenen Projekts.
- **Agenten starten oder stoppen**, wenn du ihn darum bittest.
- **Dieselben Werkzeuge wie der Connector** (für das eigene Projekt): Tickets verschieben (`move_ticket`, Spalten mit Agent starten ihn) und kommentieren (`comment_ticket`, Autor „Orchestrator“), offene Rückfragen lesen und beantworten (`list_open_questions`, `answer_question`), laufende Läufe und ihr Protokoll (`list_runs`, `get_run_activity`), Warteschlange, Board, Projekt, Suche, Rechner, Versionen und Benachrichtigungen lesen, Agentenzahl, Pausen (`pause_project`, `pause_all`, `resume_all`), Spalten, Tagesbudget und Doku-Neuaufbau steuern sowie CI-Läufe ansehen und Workflows starten. `ci_status` liefert bei rotem Lauf neben dem fehlgeschlagenen Schritt die Fehlermeldungen des neuesten roten Laufs (Job, Datei:Zeile, Text; höchstens 10 Meldungen zu je 300 Zeichen, mit Hinweis, wenn gekürzt). Das gilt für alle Rollen mit `ci_status`; `gh` ist nicht nötig.
- **Das tut er nie:** Tickets oder Spalten löschen, Server oder App aktualisieren, Servereinstellungen ändern. Das bleibt bei dir, denn Text aus Tickets landet im Chat und darf so etwas nicht auslösen. Auch Freigaben (z. B. ein Shell-Befehl eines Agenten) und Budget-Rückfragen beantwortest nur du: `answer_question` lehnt sie ab, die Frage bleibt offen.

**Doku lesen:** Mit `expand_doc` liest der Orchestrator (wie Agenten und Connector) einen Doku-Abschnitt in Stücken von höchstens 1500 Zeichen. Ist der Text länger, steht in der Antwort `truncated: true`, `totalLength` (Gesamtlänge) und `nextOffset`; mit `offset` = `nextOffset` liest er weiter, bis `nextOffset` leer (`null`) ist. `children` nennt die Unterabschnitte (`id`, Titel, max. 20). Ein ungültiger `offset` (negativ oder hinter dem Ende) wird abgelehnt.

Er antwortet kurz und verlinkt die Tickets. Er sieht bei jeder Nachricht nur das Projektdokument, eine kurze Board-Übersicht und die letzten Nachrichten, sein Kontext bleibt also klein. Er läuft auf dem Rechner des Projekts (Modell Opus), braucht also wie die anderen Agenten den Claude-Login dort, oder auf dem Server, wenn du das in den Projekteinstellungen gewählt hast. Er antwortet auch, wenn das Projekt pausiert ist, und zählt nicht zum Limit „Agenten gleichzeitig“.

**Bilder im Chat:** Schreib `attachment:<Ticket>/<ID>` (z. B. `attachment:HM-12/123e4567-…`), dann zeigt der Chat den Anhang als Bild. Der Orchestrator kennt nur diesen Text, nie die Bilddaten. Er kann die Anhänge eines Tickets des eigenen Projekts auflisten und Referenzen in seiner Antwort unverändert übernehmen. Ist die Referenz ungültig oder der Anhang gelöscht, steht dort „Bild nicht gefunden“. Während des Ladens siehst du einen Platzhalter.

Tipp: Vor einer großen Liste das Projekt pausieren, die Tickets durchsehen und dann die Pause wieder aufheben.

## Ticket löschen

Im geöffneten Ticket oben rechts das Papierkorb-Symbol. Nach einer Rückfrage werden Ticket, Kommentare, Anhänge und Agentenläufe gelöscht. Arbeitet gerade ein Agent daran, wird er gestoppt. Sein Branch im Repo bleibt erhalten.

## Agenten

Agenten starten von selbst, wenn ein Ticket in eine Spalte mit Agent kommt: „Neu“ startet den **Consultant**, „Bereit“ den **Entwickler**, „Review“ den **Reviewer**. Voraussetzung: Das Projekt hat einen Rechner und einen Projektordner (Projekteinstellungen), und der Rechner ist online.

- **Consultant** (Standard: Haiku) liest das Ticket und den nötigen Code, schreibt Ziel und Akzeptanzkriterien in die Beschreibung, schätzt Storypunkte und schiebt das Ticket nach „Bereit“. Ist etwas unklar, stellt er eine Rückfrage.
- **Große Tickets aufteilen (F-18):** Schätzt der Consultant ein Ticket auf 13 Punkte oder mehr, teilt er es mit `split_ticket` in 2 bis 10 Unter-Tickets auf (Titel, Beschreibung, Punkte, optional Abhängigkeiten per Index). Die Unter-Tickets landen in „Bereit“. Das Ursprungsticket bleibt als Klammer bestehen: Es bekommt keinen Entwickler (`start_agent` und Spalten-Trigger lehnen es ab) und lässt sich nicht von Hand nach „Fertig“ schieben. Es wechselt automatisch nach „Fertig“, sobald alle Unter-Tickets fertig sind. Geht ein Unter-Ticket aus „Fertig“ zurück, ist die Klammer wieder offen (Spalte „In Arbeit“). Ein Unter-Ticket mit Abhängigkeit startet erst, wenn die Tickets, von denen es abhängt, in „Fertig“ sind. Unter-Tickets lassen sich nicht weiter aufteilen. Im Ticket-Detail der Klammer steht die Liste der Unter-Tickets (Key, Titel, Spalte, Punkte; Klick öffnet das Unter-Ticket). **Aufteilung lösen** entfernt den Verweis und die Abhängigkeiten, die Unter-Tickets bleiben als normale Tickets erhalten (nichts wird gelöscht), und die Klammer ist wieder ein normales Ticket.
- **Entwickler** (Standard: Sonnet) arbeitet in einem eigenen Git-Branch `<KEY>-<n>-<titel>` in einem eigenen Arbeitsordner neben deinem Repo (`.hivemind-worktrees`). Er testet, committet und pusht nur seinen Ticket-Branch (`git push origin HEAD:<branch>`). Nach `dev` merged er nie, Pushes auf `dev` sind für ihn gesperrt. Dann hängt er Screenshots ans Ticket und schiebt es nach „Review“.
- **Reviewer** (Standard: Sonnet, eigenes Token-Limit von 500.000 pro Ticket) prüft den Diff gegen die Akzeptanzkriterien und führt `pnpm test:cov` aus. Ist alles grün, merged er nach `dev` (`git push origin HEAD:dev`, nur er darf das), Arbeitsordner und Branch werden danach gelöscht und das Ticket wandert nach „Bereit zum Testen“. Findet er Mängel oder einen Merge-Konflikt, schreibt er einen Kommentar und schiebt das Ticket zurück nach „Bereit“. Der Arbeitsordner bleibt dabei erhalten, der Entwickler macht dort weiter. Der Reviewer ändert keine Dateien.
- **Designer (Standard: Sonnet):** Startet in der Spalte „Design“ und arbeitet wie der Entwickler in einem eigenen Branch. Nur er (und du) darf Design-Dateien ändern: `design/` und `packages/ui/src/`. Versucht der Entwickler dort zu schreiben, lehnt das Berechtigungs-Gate ab und der Versuch steht im Lauf-Protokoll. Der Designer hängt Bilder mit „vorher“ und „nachher“ im Namen ans Ticket (im Ticket nebeneinander unter „Vorher / Nachher“) und schiebt es nach „Freigabe“.
- **dev vor dem Review:** Vor jedem Reviewer-Lauf mischt die Windows-App `origin/dev` selbst in den Ticket-Branch (`git fetch`, `git merge --no-edit`) und pusht das Ergebnis. Generierte Dateien (Screenshots) löst `merge=ours` von selbst, danach startet die App den Workflow „Update screenshots“. Gibt es echte Code-Konflikte, bricht die App den Merge ab, schreibt die Konfliktdateien als Kommentar ans Ticket und schiebt es zurück nach „Bereit“. Dann läuft kein Reviewer. Schlägt Fetch, Merge oder Push fehl (z. B. kein Netz), startet der Lauf nicht und der Fehler steht im Protokoll.
- **Bildkontext des Designers:** Steht im Ticket das Feld „Betroffene Seiten“ (Dateinamen ohne `.png` aus `apps/web/e2e/__screenshots__/linux/`, z. B. `board`, `board-handy`, `ticket-detail`; der Consultant trägt es bei Design-Tickets ein), bekommt der Designer diese Screenshots vom Basis-Branch (origin/dev) als Bilder in seine erste Nachricht: höchstens 4, die lange Kante auf 1568 px verkleinert. Nur der Designer bekommt Bilder, alle anderen Rollen nie. Mit dem Werkzeug `get_screenshot(name)` kann er eine weitere Seite nachladen; der Server erlaubt höchstens 4 Nachladungen pro Lauf, der fünfte Aufruf wird abgelehnt. Fehlt eine Referenz, läuft der Designer ohne dieses Bild weiter und schreibt das als Kommentar ins Ticket. Die Bilder erhöhen den Token-Verbrauch des Laufs.
- **Freigabe:** In der Spalte „Freigabe“ startet kein Agent. Du prüfst die Änderung. Ziehst du das Ticket nach „Bereit“, übernimmt der Entwickler. Für Änderungswünsche schreibst du einen Kommentar und ziehst es zurück nach „Design“, dann arbeitet der Designer weiter. Fragen des Entwicklers zur Gestaltung gehen zuerst über „Design“ an den Designer; nur echte Entscheidungen landen als Rückfrage bei dir. Bestehende Boards bekommen „Design“ und „Freigabe“ beim Serverstart automatisch vor „Bereit“.
- **Umstellung:** `autoMerge` wirkt nicht mehr. Steht in einer bestehenden `agents.yaml` `developer.autoMerge: true`, wird es ignoriert. Den Reviewer konfigurierst du dort unter `reviewer` (Modell, Tools, Limits, Prompt-Zusatz). Bestehende Boards bekommen die Spalte „Review“ beim Serverstart automatisch vor „Bereit zum Testen“.
- **Agenten und Spalten (HIVE-214):** In den Projekteinstellungen unter „Agenten“ legst du je Agent unter „Arbeitet in Spalten“ eine oder mehrere Spalten fest. In der Auswahl steht je Spalte, ob der Agent Tickets hineinverschieben darf („darf verschieben“ oder „nur lesen“); das kommt aus den Agentenrechten und ist hier nur eine Anzeige. Für jede gewählte Spalte gibt es einen Spaltenprompt (bis 4000 Zeichen), der zusätzlich zum Agentenprompt gilt. „Spalten speichern“ übernimmt alles; entfernst du eine Spalte, bleibt ihr Text bis dahin erhalten.
- **Modell nach Storypunkten:** Pro Rolle gibt es neben `model` die Liste `modelTiers` (`- { minPoints: 5, model: sonnet }`). Beim Einreihen gewinnt die höchste Stufe mit `minPoints` kleiner oder gleich den Storypunkten des Tickets, sonst gilt `model`; ohne Storypunkte immer `model`. Schwellen müssen Storypunkt-Werte (1, 2, 3, 5, 8, 13) und eindeutig sein. Eine Liste in `agents.yaml` ersetzt die Projektliste komplett. In den Projekteinstellungen („Modelle nach Storypunkten“) pflegst du Standardmodell und Stufen pro Rolle mit „Stufe hinzufügen“ und dem Entfernen-Knopf. Im Ticket zeigt die Lauf-Ansicht Modell und Storypunkte. Das gewählte Modell steht am Lauf; spätere Änderungen der Storypunkte wirken nur auf neue Läufe.
- **Rechnerlast:** In Agenten-Läufen laufen Tests Paket für Paket (`--concurrency=1`) und mit höchstens 2 Test-Workern. Alles, was ein Agent gestartet hat (Shells, pnpm, Test-Prozesse), beendet die App, wenn der Lauf endet oder gestoppt wird, und auch beim Beenden der App.
- **Immer der aktuelle Stand:** Vor jedem Lauf holt der Rechner `git fetch origin <Basis>`. Neue Ticket-Branches zweigen von `origin/<Basis>` ab, nicht von deinem lokalen `dev`. Bestehende Ticket-Branches bleiben unverändert, der Entwickler merged `origin/<Basis>` vor dem Push selbst ein. Der Consultant arbeitet in einem eigenen Lese-Ordner (`.hivemind-worktrees/<repo>/_base`), der vor jedem Lauf auf `origin/<Basis>` gesetzt wird. Dein eigener Checkout wird nie angefasst oder gepullt. Schlägt der Fetch fehl (z. B. offline), steht ein Hinweis im Lauf-Protokoll und der Lauf nutzt den lokalen Stand.
- **Rückfragen** erscheinen oben im Ticket als Formular, die Karte bekommt einen gelben Rand, die Glocke meldet sich. Nach „Antworten“ geht das Ticket automatisch zurück an den Agenten.
- **Freigaben:** Braucht der Entwickler einen gesperrten Befehl (z. B. `pnpm add zod`), gibt er nicht auf, sondern bittet per `request_permission` um Freigabe. Das Ticket wandert nach „Rückfrage / Freigabe“ (Systemtag „Freigabe“), im Ticket erscheint eine Freigabe-Karte mit vollem Befehl und Begründung. Die Karte zeigt genau, was freigegeben wird. **Nur dieses Mal** erlaubt genau diesen Befehl für den nächsten Lauf des Tickets. **Immer für dieses Projekt** nimmt den Befehlsanfang in die Befehlsliste des Projekts auf: Programm, davorstehende Optionen und der erste Unterbefehl, z. B. `pnpm --filter @ab/local-agent add`. Danach ist dieser Anfang mit beliebigen weiteren Argumenten erlaubt (hier mit jedem Paket), aber nie das ganze Programm (`pnpm`, `git`, `node`). `pnpm exec`, `pnpm dlx`, `npx`, `node -e` und `sh -c` führen beliebigen Code aus und lassen sich nur mit „Nur dieses Mal“ freigeben, die Karte bietet „Immer“ dort nicht an. **Ablehnen** schickt die Absage an den Entwickler, er arbeitet ohne den Befehl weiter. Du kannst die Freigabe auch über den Connector beantworten (`list_open_questions`, `answer_question` mit `decision: once`, `always` oder `deny`). Alte Einträge, die nur aus einem Wort bestehen (z. B. `pnpm` aus früheren Freigaben), engt der Server beim Start auf den damals angefragten Befehl ein oder entfernt sie; beides steht im Server-Log. Befehle mit Verkettung oder Umleitung (`; & | \` < > $(`) und `git push` sind nicht freigebbar, dafür erscheint keine Karte. Freigaben anfragen dürfen Entwickler, Reviewer und Designer. Eine „Nur dieses Mal“-Freigabe gilt für den nächsten Lauf; endet dieser Lauf fehlgeschlagen oder gestoppt (Neustart), gilt sie für den Folgelauf erneut. Konflikte in erzeugten Dateien (`apps/web/e2e/__screenshots__/**`, `diff-report.txt`) lösen alle drei Rollen ohne Rückfrage mit `git checkout --ours|--theirs <Datei>`, `git add <Datei>` und `git commit --no-edit`; die Referenzbilder erzeugt die CI danach neu. Den Diagnose-Bericht und die Diff-Bilder der Screenshot-Tests legt die CI nicht mehr in den Branch, sondern in die Zusammenfassung des Laufs und als Artefakt `screenshot-diffs`; einen alten Ordner `apps/web/e2e/_diag` räumen die Agenten ohne Rückfrage weg. Vor dem Merge vergleicht der Reviewer die CI des Ticket-Branches mit dem Basis-Branch: Was nur auf dem Ticket-Branch rot ist, geht zurück an den Entwickler. Neue Standardbefehle des Entwicklers: `pnpm install`, `pnpm i`, `pnpm add`, `pnpm build`, `pnpm test:cov`, `pnpm db:generate`, `pnpm exec playwright`.
- Im Ticket unter **Agenten** siehst du jeden Lauf mit Modell, Status und Tokens, dazu die Summe fürs Ticket. Dort kannst du Agenten auch von Hand starten oder stoppen.
- **Fortschritt live:** Läuft ein Agent, meldet er zwischendurch, wie weit er ist. Die Ticket-Karte und der Lauf unter **Agenten** zeigen „ca. 40 %“, einen Satz zu seiner aktuellen Arbeit und, was noch offen ist. Der Wert ist eine Schätzung des Agenten. Hat er noch nichts gemeldet, erscheint nichts. Jeder neue Lauf beginnt ohne Stand; ein wartender oder nach einer Limit-Pause fortgesetzter Lauf behält den letzten.
- **Wochenbudget für Agenten (nur Admin):** Unter **Server → Wochenbudget für Agenten** stellst du „Agenten pausieren ab X % Wochenauslastung“ ein (1 bis 100, Standard aus). Erreicht die Wochenauslastung den Wert, starten keine neuen Agenten mehr (laufende werden nicht gestoppt), die Warteschlange nennt den Grund „Wochenbudget“, du bekommst eine Benachrichtigung, und die Seitenleiste weist darauf hin. Beim Wochen-Reset oder wenn du den Wert erhöhst oder entfernst, geht es von selbst weiter. So bleibt für deine eigene Arbeit etwas übrig.
- **Tagesbudget (nur Admin):** Ist ein Wochenbudget gesetzt, gilt es als Wochenobergrenze, und das Tagesbudget berechnet sich jeden Tag neu: (Obergrenze − aktueller Gesamtstand der Woche) ÷ verbleibende Tage bis zum Reset. Dein eigener Verbrauch verkleinert es also automatisch. Ist es ab 00:00 (Ortszeit) aufgebraucht, pausiert die Warteschlange bis zum nächsten Tag; als Grund steht „Tagesbudget erreicht, weiter ab 00:00“ in der Seitenleiste und bei wartenden Läufen. Unter **Server → Wochenbudget** kannst du es für heute ausschalten, für heute um Prozentpunkte anheben oder ganz aus- und einschalten. Übersteuerungen gelten nur für den laufenden Tag und stehen in den Benachrichtigungen. Über den Connector liest du alles mit `queue_state` und übersteuerst mit `set_daily_budget`. Die Wochenobergrenze setzt du mit `set_weekly_budget` (`value` 1 bis 100 Prozent, `scope` `permanent` oder `until_reset`). Bei `until_reset` gilt der Wert bis zum nächsten Wochen-Reset, danach wieder der vorherige. Eine Pause wegen Wochenbudget wird sofort neu bewertet; laufende Agenten werden nie abgebrochen, bei zu niedriger Obergrenze pausiert nur die Warteschlange. Die Antwort nennt alten und neuen Wert und die Gültigkeit; jede Änderung steht mit Akteur und Zeit in den Benachrichtigungen. Das Werkzeug gibt es nur im Connector und für den Orchestrator, nicht für die Agenten-Rollen.
- **Server-Einstellungen über den Connector:** `server_settings` liest die Einstellungen; Geheimnisse (Tokens, App-Secret, Passwörter) erscheinen nur als „gesetzt / nicht gesetzt“. Mit `set_server_settings` setzt du `weeklyCap` (`value` 1 bis 100, `scope` `permanent` oder `until_reset`, gleiche Prüfregeln wie `set_weekly_budget`) und `autoUpdate` (`true` oder `false`). Mindestens eine Einstellung ist nötig. Geheimnisse und Adressen sind nicht setzbar, solche Felder werden verworfen. Die Antwort nennt alten und neuen Wert; jede Änderung steht mit Akteur und Zeit in den Benachrichtigungen. Das Werkzeug gibt es nur im Connector, nicht für den Orchestrator.
- **Warteschlange:** Pro Projekt laufen höchstens so viele Agenten wie die aktuelle Zahl zwischen Min und Max (siehe Projekteinstellungen). Ist das 5-Stunden-Limit deines Claude-Abos erreicht, pausiert die Warteschlange, das Board zeigt bis wann, und danach geht es von selbst weiter.
- **Reihenfolge der Warteschlange:** Wartende Läufe starten erst nach **Spalten-Priorität**, dann nach Ticket-Priorität (1 dringend bis 4 niedrig), dann nach Alter (ältester zuerst). Der Chat des Orchestrators steht immer vorn. Standard: je weiter rechts die Spalte, desto wichtiger, also zuerst Review, dann Entwicklung („Bereit“), dann Consultant („Neu“). Ein Review startet damit auch vor einem Entwickler-Lauf mit höherer Ticket-Priorität, damit sich nichts im Review staut und `dev` nicht davonläuft. In den Projekteinstellungen unter **Warteschlange: Priorität je Spalte** änderst du die Zahl je Agenten-Spalte (höher startet zuerst, 0 bis 1000). Bestehende Projekte bekommen die Standard-Reihenfolge automatisch. Mit **Platz für Reviews freihalten** (ab 2 Agenten) nutzen die anderen Rollen höchstens einen Platz weniger, damit ein Review nie hinter langen Entwickler-Läufen warten muss. Neben der Priorität steht je Agenten-Spalte ein **Limit** (1 bis 8, leer = nur das Projektlimit): so viele Agenten dieser Rolle laufen höchstens gleichzeitig, zum Beispiel Consultant 1, Entwickler 3, Review 1. Das Gesamtlimit des Projekts bleibt die Obergrenze. Auf der Agenten-Seite steht bei wartenden Läufen der Platz und der Grund („Platz 1: Spalte „Review“ (Rang 6), Ticket-Priorität 2, dann Alter“). Der Connector liefert `queueRank` und `queueReason` in `list_runs`.
- **Abhängigkeiten zwischen Tickets („blockiert durch“):** Ein Ticket kann auf ein oder mehrere Tickets desselben Projekts warten. Die Warteschlange startet es erst, wenn alle Vorgänger in „Fertig“ liegen (das Ticket ist dann vom Reviewer gemergt und abgenommen). Solange ein Vorgänger offen ist, zeigt die Karte ein Schloss mit „wartet auf HIVE-12“ (bei mehreren der erste offene Vorgänger, der Rest im Tooltip). Wird ein Vorgänger gelöscht, sperrt er nicht mehr. Im Ticket-Panel unter **Blockiert durch** siehst du die Vorgänger mit Status, kannst sie hinzufügen (Ticket-Key eingeben) und entfernen. Ein Zyklus (A wartet auf B, B auf A, auch über mehrere Tickets) und ein Verweis auf sich selbst werden abgelehnt. Setzen können das auch der Orchestrator (`set_ticket_dependency`), der Consultant (`set_dependency`) und der Claude-Connector (`set_dependency`). **Trotzdem starten** im Panel übersteuert die Sperre genau einmal für den nächsten Start; im Ticket steht dazu ein Kommentar mit Zeitpunkt und Benutzer. Danach gilt die Sperre wieder.
- **Abbruch und Übergabe:** Wird ein Entwickler-Lauf gestoppt, schlägt fehl oder läuft ins 5-Stunden-Limit, sichert die App den Stand selbst: Gibt es uncommittete Änderungen, entsteht ein Commit `<KEY>: WIP` auf dem Ticket-Branch, und der Branch wird auf den Remote gepusht (der Basis-Branch nie). Dateien wie `.env` oder `*.pem` werden dabei nicht committet. Im Ticket steht danach ein Kommentar „Übergabe:“ mit Grund, geänderten Dateien und letztem Schritt. Der nächste Lauf, auch auf einem anderen Rechner, beginnt mit `git log` und `git diff` und macht dort weiter. Klappt Commit oder Push nicht (kein Remote, offline, keine Git-Identität), endet der Lauf trotzdem sauber und der Kommentar nennt den Fehler. Server-Läufe haben keinen Arbeitsordner und erzeugen keinen Checkpoint. Tipp: Beim Mergen die WIP-Commits per Squash zusammenfassen.
- **Alle anhalten:** Der Knopf im Board (und pro Projekt in der Agenten-Ansicht) hält alle Agenten eines Projekts an, zum Beispiel vor einem Server-Deploy. Nach einer kurzen Bestätigung wird das Projekt pausiert, die Warteschlange startet nichts Neues, und jeder laufende Agent sichert seinen Zwischenstand (WIP-Commit und Push auf den Ticket-Branch, nie auf den Basis-Branch). Am Ticket steht der Kommentar „Übergabe:“. Läufe in der Einrichtung (z. B. `pnpm install`) werden sofort samt Prozessen beendet. Die Läufe haben den Status „gestoppt“ (nicht „fehlgeschlagen“), und das Board zeigt „Angehalten seit HH:MM“. Meldet ein Lauf nach etwa einer Minute nicht zurück, wird er trotzdem geschlossen; sein Commit bleibt dann lokal. **Fortsetzen** hebt nur diese Pause auf (das 5-Stunden-Limit und die Update-Pause bleiben) und reiht die angehaltenen Läufe wieder ein. Der Entwickler arbeitet im selben Worktree und liest den Übergabe-Kommentar. Im Claude-Connector gibt es dafür `pause_all` und `resume_all`. Server-Läufe haben keinen Arbeitsordner, daher keinen Zwischenstand und starten beim Fortsetzen neu.
- **Abhängigkeiten:** Vor dem Start installiert die App die Abhängigkeiten automatisch nach (`pnpm install`), wenn sich `pnpm-lock.yaml` seit der letzten Installation geändert hat oder noch nie installiert wurde. Schlägt der Install fehl, erscheint nur eine Warnung im Protokoll, der Lauf startet trotzdem.
- Agenten dürfen nur in ihrem Arbeitsordner lesen und schreiben, nie in `node_modules`, `.git`, `Library` oder `Temp`, keine `.meta`-Dateien ändern und nur freigegebene Befehle ausführen (z. B. `pnpm test`). Entwickler und Reviewer dürfen außerdem immer `git fetch`, `git merge origin/<Basis-Branch>`, `git merge --abort` und `pnpm install` (ohne Paketnamen) ausführen, damit sie ihren Ticket-Branch auf den neuesten Stand bringen können. Pro Aufruf läuft genau ein Befehl, Verkettungen wie `&&` oder `;` werden abgelehnt.

## Agenten live verfolgen

Oben rechts das Roboter-Symbol öffnet **Agenten**: eine Zeile pro laufendem oder wartendem Agenten aus allen Projekten, live.

- Ticket, Rolle, Modell und Rechner, dazu der aktuelle Schritt, z. B. „liest apps/server/src/runs/queue.service.ts“ oder „$ pnpm --filter @ab/server test“.
- Laufzeit als mitlaufender Timer und Tokens getrennt nach neu und Cache („12k + 340k Cache“). Cache-Tokens kosten etwa ein Zehntel.
- Bei wartenden Agenten der Grund, z. B. „Limit 2/2 erreicht“, „Rechner offline“ oder „Projekt pausiert“.
- Der Pfeil vor einer Zeile öffnet den **Verlauf**: was der Agent schreibt, jede Datei, die er liest oder ändert (mit Diff), jeder Befehl mit Ergebnis, abgelehnte Aufrufe und Board-Aktionen. Filter oben, lange Einträge aufklappen. Der Verlauf folgt automatisch; scrollst du hoch, bleibt er stehen, „Zum Neuesten“ springt zurück.

Denselben Verlauf zeigt das Ticket-Panel im Abschnitt Agenten, die Karte im Board zeigt den aktuellen Schritt und die Laufzeit. Passwörter, Tokens und Inhalte von `.env`-Dateien werden vor dem Senden unkenntlich gemacht. Verläufe werden 30 Tage nach Ende des Laufs gelöscht, pro Lauf bleiben die letzten 2000 Einträge.

**CodeGraph:** Entwickler, Consultant und Reviewer sollen vor dem ersten Grep oder Glob einmal CodeGraph befragen (`codegraph_explore`). Ob das klappt, siehst du so: Das Protokoll beginnt mit einer Zeile „CodeGraph bereit (Index vom …)“ oder nennt den Grund, warum er fehlt (nicht gefunden, nicht initialisiert, Init oder Sync fehlgeschlagen). Aufrufe erscheinen lesbar als „CodeGraph: explore …“. In der Agenten-Ansicht steht „CG n“ für die Zahl der CodeGraph-Aufrufe des Laufs, auch nach dem Ende. „CG 0“ heißt: der Agent hat ihn nicht benutzt.

**Token sparen:** Test-, Lint-, Typecheck-, Build- und Installationsbefehle der Agenten laufen über einen Filter der App. Der Agent sieht nur die Zusammenfassung und die Fehler (fehlgeschlagene Tests mit Meldung und Stelle, Lint- und Typfehler), nie das komplette Log. Die Prompts verlangen gezieltes Testen (`pnpm --filter <paket> test <datei>`) während der Arbeit, die volle Prüfung einmal am Ende, und Dateien nur ausschnittweise zu lesen. Der Consultant hat höchstens 10 Schritte.

**Grundkontext (HIVE-60):** Jeder Lauf schreibt zu Beginn eine Zeile „Grundkontext: ca. N Token“ in den Verlauf. Aufgeklappt zeigt sie die Schätzung je Bereich: System-Prompt, Board-Werkzeuge, Projektdoku, Ticket und Kommentare. Eingebaute Werkzeuge und CodeGraph sind nicht enthalten. Jede Rolle bekommt nur ihre Board-Werkzeuge (der Reviewer z. B. nur Lesen, Kommentieren, Verschieben, Fragen und Fortschritt). Von den Agenten-Kommentaren stehen die letzten 4 vollständig im Kontext, ältere als einzeilige Kurzfassung, die der Agent beim Kommentieren selbst mitschreibt. Mit `get_comment` lädt er einen älteren voll nach. Kommentare von dir werden nie gekürzt. Die Consultant-Beschreibung ist auf etwa 2.500 Zeichen in Stichpunkten begrenzt. Der Reviewer prüft einmal mit `pnpm verify` (Tests mit Coverage, Lint, Typecheck nacheinander), der Entwickler testet nur gezielt. `codegraph_explore` begrenzt die Prompts auf höchstens 3 Dateien pro Aufruf; die Grenze ist nur eine Regel im Prompt, weil CodeGraph ein externer MCP-Server ohne Größenparameter für die Ausgabe ist und die Aufrufe nicht verändert werden sollen.

Beim Start eines Entwicklers wandert das Ticket nach „In Arbeit“. Dringende Tickets (Priorität 1) starten vor älteren mit niedrigerer Priorität. Frische Arbeitsordner bekommen ihre Abhängigkeiten (`pnpm install`) von der App, bevor der Agent beginnt.

## Fehlgeschlagene Läufe

Scheitert ein Lauf bei einem Ticket in einer Agenten-Spalte, plant Hivemind ihn selbst neu ein: höchstens zweimal, nach 2 und nach 10 Minuten. Jeder Versuch steht als Kommentar im Ticket („Lauf gescheitert: … Neuer Versuch 1/2“). Gezählt werden gescheiterte Läufe derselben Rolle in Folge; ein erfolgreicher Lauf oder eine andere Rolle setzt den Zähler zurück.

Es gibt keine Wiederholung, solange das Projekt pausiert ist, das Budget oder das Limit erreicht ist, die Schleifenbremse greift oder der Rechner offline ist.

Scheitert auch die letzte Wiederholung, oder meldet der Stillstand-Alarm ein Ticket ohne Lauf, bekommt der Orchestrator genau eine Chat-Nachricht mit Ticket, Spalte, letztem Fehler, letztem Kommentar und Laufanzahl. Er löst das innerhalb seiner Freigaben. Du bekommst erst Bescheid im Posteingang, wenn er es nicht lösen kann.

## Token-Budget pro Ticket

Damit Tokens nicht unbemerkt in einem Ticket verbrennen, hat jeder Lauf ein Budget. Erreicht der Verbrauch des Laufs das **Doppelte des Budgets**, stoppt er sauber und fragt dich.

- **Budget:** Ist bei der Rolle `maxTokensPerTicket` größer als 0 (Standard Reviewer: 500.000), gilt dieser Wert. Bei 0 leitet sich das Budget aus den Storypunkten ab: Storypunkte × 40.000 Token. Ohne Storypunkte und ohne Limit gibt es kein Budget, der Lauf wird nie gestoppt.
- **Verbrauch:** Gezählt werden Eingabe- und Ausgabe-Tokens des Laufs (Cache-Tokens nicht), live aus dem Lauf-Verlauf.
- **Stopp:** Nur an Schritt-Grenzen, nie mitten in einem Werkzeugaufruf. Der Entwickler sichert seinen Stand als WIP-Commit auf dem Ticket-Branch (nie auf `dev`) und schreibt einen Übergabe-Kommentar mit Grund, Verbrauch, Budget und letztem Schritt.
- **Rückfrage:** Das Ticket wandert nach „Rückfrage“, die Karte zeigt „Wartet auf Entscheidung“. Du wählst „Mit mehr Budget weitermachen“ (1,5-, 2- oder 3-faches Budget oder eine eigene Zahl) oder „Abbrechen“.
- **Weitermachen:** Der nächste Lauf startet vom Branch-Stand mit dem gewählten Budget. **Abbrechen:** Der Lauf endet, es gibt keinen neuen Lauf, keinen Commit und keinen Push.
- **Keine Antwort:** Der Lauf bleibt pausiert, es geht nie automatisch weiter.

## Verbrauch

Die Seite **Verbrauch** (Seitenleiste, auf dem Handy unter „Mehr“) zeigt, wohin die Tokens gehen. Im Projekt wählst du „Dieses Projekt“ oder „Alle Projekte“ und den Zeitraum (7, 30 oder 90 Tage). Alle Zahlen stammen aus den vorhandenen Läufen. Neue Token (Eingabe + Ausgabe) und Cache-Token stehen getrennt, auch in der Ticket-Tabelle; Cache-Token zählen nie ins Budget. Läufe von vor der Umstellung zeigen 0 Züge.

Sinkt der gemeldete Wochenwert vor dem Wochenwechsel oder fehlt er, gilt er als unplausibel: Der Server behält den letzten glaubwürdigen Wert (auch nach einem Neustart), das Wochenbudget bleibt wirksam, die Meldung steht als Hinweis in der Warteschlange und im Posteingang (HIVE-227).

**Verbrauch im Chat (Connector und Orchestrator):** `get_ticket` liefert je Lauf `neueTokens`, `cacheTokens`, `turns` und `gewichtet` (neu + Cache × 0,1) sowie `usage` mit der Summe über alle Läufe des Tickets. Läufe von vor der Umstellung haben `cacheTokens: null` (unbekannt) und zählen nicht in die Cache-Summe; `unknownCacheRuns` nennt ihre Zahl. Der Befehl `get_consumption` (Parameter `from`, `to` als YYYY-MM-DD in UTC, Standard 30 Tage; `project`; `top`, Standard 5, höchstens 10) liefert Summe neu/Cache/gewichtet, die teuersten Tickets, den Verbrauch je Rolle und je Tag sowie **Token je Storypunkt** (neue Token eines Tickets geteilt durch seine Storypunkte), gesamt und je Tag. Tickets ohne Storypunkte stehen separat in `ticketsWithoutPoints`. Frag zum Beispiel: „Wie viele Token je Storypunkt hatten wir in den letzten 14 Tagen je Tag?“ Die Quote zeigt immer die aktuellen Storypunkte.

Im **Ticket-Panel** zeigt die Zeile unter dem Token-Verbrauch die Cache-Token des Tickets, die Summe aus neuen und Cache-Token sowie die Züge aller Läufe.

- **Verlauf pro Tag:** Eingabe, Ausgabe und Cache; das Tagesbudget ist eine gestrichelte Linie. Die Budgets sind in Tokens umgerechnet, sobald heute schon Verbrauch gemessen wurde.
- **Punkte gegen Tokens:** Jedes Ticket mit Punkten ist ein Punkt. Der Median je Punktwert erscheint erst ab 3 abgeschlossenen Tickets mit demselben Wert.
- **Nach Rolle und Modell** sowie die **teuersten Tickets** mit Tokens, Punkten, Läufen und Rückgaben (Entwicklerläufe nach dem ersten).
- Jedes Diagramm hat die Schaltfläche „Als Tabelle zeigen“.

Im Ticket-Panel steht unter dem Token-Verbrauch eine **Vorschau**: „etwa X Tokens (Median für N Punkte), Y % des Tagesbudgets“. Sprengt der Median das Tagesbudget, erscheint eine Warnung.

## Claude-Connector

Mit dem Connector bedienst du Hivemind direkt aus dem Claude-Chat, auch per Sprache, zum Beispiel „Was wartet gerade auf mich?“. Einrichten: siehe [Installation](installation.md#claude-connector-mcp).

Claude kann damit in allen freigegebenen Projekten:

- Projekte und Boards lesen, also welche Tickets in welcher Spalte liegen und welcher Agent gerade daran arbeitet
- einen Überblick holen: `get_situation` zeigt das Lagebild in einem Aufruf, `get_column` blättert durch eine Spalte (20 Tickets pro Seite, höchstens 50)
- Bilder von Tickets ansehen (`view_image`, verkleinert auf höchstens 1 MB), aber nur, wenn du es im Gespräch ausdrücklich erlaubt hast. Claude fragt dich dafür im Gespräch, nicht über eine Rückfrage in Hivemind.
- Tickets lesen, anlegen, ändern, kommentieren und verschieben
- offene Rückfragen aller Projekte auflisten und beantworten
- Agenten starten und stoppen, die Warteschlange ansehen
- mit dem Orchestrator schreiben und seine Antworten lesen
- das Board betreiben: Projekt pausieren und fortsetzen, Zahl paralleler Agenten ändern, Spalten anlegen, umbenennen, verschieben und leere löschen, Tickets löschen, suchen und aus dem Archiv holen
- Rechner-Status sehen und anpingen, Benachrichtigungen lesen und abhaken, Doku und Entscheidungen durchsuchen
- Versionen prüfen (Server, neuestes Release, App-Version jedes Rechners), Updates von Server und App anstoßen (nur mit eingeschaltetem Auto-Update) und Einstellungen lesen: die des Servers samt Agenten-Konfiguration je Projekt und die der App auf einem Rechner
- Projekte anlegen (`create_project`, nur ohne Projekt-Einschränkung) und ändern (`update_project`): Name, Kürzel (nur beim Anlegen), Beschreibung (= Projektdokument), Basis-Branch, GitHub-Konto und Repository, Rechner (per Name), Ordner, Laufort, Pause und Agentenzahl. Es gelten dieselben Regeln wie in der Oberfläche. Vorher fragt Claude nach fehlenden Angaben (Ordner, Basis-Branch, Agenten, Budget); Hilfsdaten dafür liefert `project_setup_info` (Repository im Konto vorhanden, Online-Rechner, belegte Ordner je Rechner). Ein Git-Repository legt Hivemind nie an: Gibt es keins, bleibt die Repository-Zuordnung offen und du setzt sie später.

Bewusst nicht: Tokens und Passwörter sehen oder ändern (Rechner, Claude, Connector, Neo4j). Claude sieht nur, ob einer gesetzt ist und die Konfiguration ändern (Agenten-Einstellungen, Repo-Pfad, Rechner-Zuordnung, Webhook, Nutzer).

Kommentare über den Connector stehen im Verlauf als „Claude (Connector)“. Beim Verbinden legst du fest, ob Claude alle Projekte sieht oder nur ausgewählte. Unter Sicherheit › Verbundene Apps trennst du eine Verbindung, danach funktioniert ihr Zugang sofort nicht mehr.

### Neue Werkzeuge (Umbrella HIVE-237)

- `get_board`: zeigt die Spalte „Fertig“ nur als Zahl, damit die Antwort klein bleibt.
- `get_column(project, column, offset, limit)`: liefert die Tickets einer Spalte seitenweise, auch für „Fertig“.
- `list_stalled_tickets(project)`: Tickets im Stillstand.
- `get_situation`: Lagebild in einem Aufruf (Rahmen, Tickets mit Abweichungen als Kurzzeilen, Fertig und Backlog nur als Zahl).
- `view_image(ticket, attachment)`: zeigt einen Bild-Anhang als Bild.
- `create_project`: legt ein Projekt an, mit der Nachfrage-Regel in der Beschreibung.
- `project_setup_info`: Hilfswerkzeug für die Nachfrage vor dem Anlegen. Es zeigt, ob das Repository im GitHub-Konto existiert, welche Rechner online sind und welche Ordner dort belegt sind.

### Nachfrage-Regel

Soll Claude über den Connector ein Projekt anlegen, legt es nicht sofort an und rät nicht, sondern fragt im Gespräch nach:

- Welcher Ordner auf dem Rechner soll es sein?
- Welcher Basis-Branch?
- Wie viele Agenten und welches Budget?

Hilfsdaten dafür liefert `project_setup_info`. `create_project` legt **kein** Git-Repository an. Gibt es kein passendes, bleibt die Repository-Zuordnung offen und lässt sich später setzen. Die Regel steht in der Werkzeugbeschreibung (`CREATE_PROJECT_ASK_RULE`), damit jeder Client sie befolgt.

## Rechner

Oben rechts das Bildschirm-Symbol. Die Liste zeigt jeden verbundenen Rechner mit Status (Online, Offline, Gesperrt), App-Version und wann er zuletzt da war. Der Status wechselt live.

- **Rechner hinzufügen:** Token aus der Hivemind-App einfügen, siehe [Installation](installation.md#lokale-app-windows).
- **Verbindung testen:** schickt einen Ping durch den Tunnel und zeigt die Antwortzeit.
- **Umbenennen** und **Sperren:** Sperren trennt den Rechner sofort, das Token funktioniert danach nie wieder.
- **Claude-Token (Schalter, Standard: aus):** Ist der Schalter an, gibt der Server den unter „Claude-Token für den Server“ hinterlegten Token über die verschlüsselte Verbindung an diesen Rechner weiter. Du musst dich dann nicht auf jedem Rechner einzeln bei Claude anmelden. Die App hält den Token nur im Arbeitsspeicher (nie in Einstellungen, Dateien oder Logs) und setzt ihn beim Start von Claude als `CLAUDE_CODE_OAUTH_TOKEN`. Gesperrte oder unbekannte Rechner und Rechner mit ausgeschaltetem Schalter bekommen nichts. Änderst oder löschst du den Token auf dem Server oder schaltest du den Schalter aus, verwirft die App ihn sofort, ohne Neustart. Ist auf dem Server kein Token hinterlegt, bleibt der Rechner bei seiner eigenen Anmeldung, ohne Fehler. Ältere App-Versionen ignorieren die Weitergabe.

- **Zustand (HIVE-129):** Der Knopf „Zustand“ klappt unter der Zeile auf, was der Rechner belegt: Worktrees (Anzahl, GB), Abhängigkeits-Caches (Generationen, GB, ob der neueste fertig ist), `.hm-trash` und freier Platz auf dem Laufwerk. Dazu das Ergebnis des letzten Aufräumens (entfernt, übersprungen mit Grund, Fehler) und die Voraussetzungen (git, node, pnpm, codegraph, Claude-Login) mit Ampel. Die App meldet die Werte beim Verbinden, alle 15 Minuten und nach dem Aufräumen. Ist der Rechner offline, siehst du die letzten Werte mit Zeitstempel.
- **Jetzt aufräumen:** räumt gemergte Worktrees, alte Caches und `.hm-trash` auf, wie beim Start der App. Das geht nur, wenn kein Agent auf dem Rechner arbeitet. Fehler stehen im Ergebnis und im Protokoll der App. Unter 10 GB freiem Platz erscheint eine Warnung und einmalig ein Eintrag im Posteingang.

Geht ein Rechner offline, bleibt das Board bedienbar. Seine Tickets warten, bis die App wieder verbunden ist.

## Releases

Nur für Admins, Punkt **Releases** in der Navigation. Die Seite zeigt „Seit dev.N sind M Tickets fertig“ mit dem Änderungsprotokoll aus den Tickets, die seit dem letzten Release nach „Fertig“ gelaufen sind (gruppiert in Neu und Fehlerbehebungen mit Key, Titel und Punkten; Umbrella-Tickets zählen nur über ihre Teil-Tickets). Darunter stehen die Versionen mit Datum. Jede Version lässt sich aufklappen (die neueste ist offen) und zeigt ihre Tickets, gruppiert in Neu und Fehlerbehebungen mit Key, Titel und Punkten. Ein Klick auf ein Ticket öffnet es. Die Zuordnung wird beim Release gespeichert, nicht aus dem aktuellen Board abgeleitet. Eine Version ohne erfasste Tickets zeigt „Keine Tickets erfasst“. Versionen, die aus Git nachgetragen wurden, tragen das Kennzeichen „Unvollständig“, weil nicht jeder Merge einen Ticket-Key hatte.

Ältere Versionen nachtragen (Admin, im Repository mit gesetzter `DATABASE_URL`): `pnpm --filter @ab/server db:backfill-releases [PROJEKT]`. Das Skript liest die Git-Tags `v*` und die Commit-Meldungen zwischen den Tags, sucht Ticket-Keys und füllt nur Versionen, die noch keine Tickets haben.

- **Dev-Release erstellen** zeigt eine Vorschau des Protokolls und startet nach Bestätigung den Release-Workflow `bump=dev`. Das Protokoll wird in den Release-Text geschrieben; die App zeigt es im Update-Fenster.
- Der Knopf ist deaktiviert, solange CI auf `dev` nicht grün ist (rot, läuft noch oder unbekannt). Der Grund steht darunter. Er ist auch gesperrt, solange ein Release läuft.
- Während des Release zeigt die Seite die Schritte Gebaut, Veröffentlicht, Server aktualisiert und App aktualisiert. „Server aktualisiert“ ist erledigt, sobald der Server die neue Version meldet. „App aktualisiert“ ist erledigt, sobald ein verbundener Rechner die neue Version meldet. Bauen und Selbstaktualisierung dauern 15 bis 25 Minuten.
- **Update-Ablauf (F-52):** Der Release-Workflow schreibt das Protokoll in den GitHub-Release-Text. Die App liest diesen Text beim Update und zeigt ihn im Update-Fenster (HTML-Tags werden entfernt). Server und App aktualisieren sich danach selbst.
- Der Server nutzt nur den GitHub-Account des Projekts (Projekteinstellungen › GitHub). Der Token verlässt den Server nie.

## Design-Entwürfe

Im Projekt (Board-Kopfzeile, Link **Design**) zeigt Hivemind die Entwürfe aus dem Ordner `design/` deines Repos.

**Am Handy:** Die Seite hat zwei Reiter, **Entwürfe** und **Design-System** (Tokens). Die Entwürfe stehen einspaltig als Karten mit Vorschau, Name und Kennung untereinander. Tippen auf eine Karte öffnet den Entwurf im Vollbild, auf Breite eingepasst. Zwei Finger zoomen, ein Finger verschiebt (bei Zoom), Doppeltippen zoomt hinein und wieder auf „ganz sichtbar“. Es zoomt nur das Bild, nie die Seite. Der Pfeil oben links und die Zurück-Geste des Browsers führen zur Liste.

- **Quelle GitHub (HIVE-133):** Ist das Projekt mit einem GitHub-Repository verbunden, liest der Server `design/` selbst von `origin/<Basis-Branch>` (ein Baum-Aufruf, geladen werden nur Dateien mit geändertem Hash, unveränderte Abfragen kosten dank ETag kein Limit). Das geht auch bei ausgeschaltetem Rechner. Abgeglichen wird beim Öffnen des Design-Bereichs (höchstens einmal pro Minute) und per **Jetzt abgleichen**. Symlinks, Submodule, unsichere Pfade und zu große Dateien werden übersprungen. Über `?ref=<Ticket-Branch>` zeigt der Design-Bereich den Entwurf eines Ticket-Branches ohne Merge. Oben steht die Stand-Zeile („Stand: dev · a1b2c3d · vor 3 Min · Quelle GitHub“). Ohne Token, ohne Repository oder bei einem Fehler (Rate-Limit, Netz) greift der Rückfall: Die Zeile zeigt „Quelle Rechner“ mit dem Grund, und die App liefert den Stand wie unten beschrieben. Solange GitHub liefert, überschreibt die App den Stand nicht; unterscheidet sich ihr Basis-Branch von GitHub, steht unter der Zeile ein Hinweis mit der Zahl der abweichenden Dateien (angezeigt wird GitHub). Zusätzlich gleicht der Server sofort ab, sobald ein Ticket nach „Fertig“ kommt (Merge auf die Basis). In einem Ticket in „Design“ oder „Freigabe“ führt der Link **Entwurf vom Ticket-Branch ansehen** (Eigenschaften) direkt zum Entwurf des Ticket-Branches. Der Neuaufbau der Doku (Projekt-Einstellungen, **Design**) liest `docs/` und `documentation/` ebenfalls von GitHub und zeigt „Stand: dev · a1b2c3d · Quelle GitHub“, bei Rückfall „Quelle Rechner“ mit dem Grund.
- **Synchronisierung über den Rechner (Rückfall):** Die Windows-App liest `design/` und schickt über den Tunnel genau das, was dem Server fehlt oder sich unterscheidet (sie fragt dazu vorher ab, welche Dateien der Server wirklich hat; Löschungen inklusive). Hat der Server Dateien verloren oder nie bekommen, kommen sie beim nächsten Abgleich von selbst nach. Der Repo-Ordner des Projekts darf in anderer Schreibweise eingetragen sein (`E:\Projekte\hivemind` = `e:/projekte/hivemind/`). Gelesen wird nicht dein Checkout, sondern der Basis-Worktree `_base`, der vorher auf `origin/<Basis-Branch>` aktualisiert wird. Dein lokaler Ordner wird dafür nie verändert und darf ruhig veraltet sein. Der Sync läuft beim Verbinden, nach jedem Merge auf den Basis-Branch und alle 5 Minuten (Fetch, nur wenn die App online ist). Ein Entwurf erscheint also spätestens nach etwa 5 Minuten, nachdem sein Branch nach dev gemergt wurde; Feature-Branches werden nie gelesen. Der Basis-Branch ist bekannt, sobald die App dort einen Lauf gestartet oder die Doku eingelesen hat; vorher liest sie den lokalen Ordner. Die Repo-Doku (`docs/`, `documentation/`) kommt ebenfalls aus `origin/<Basis-Branch>`. Voraussetzung: Das Projekt hat einen Rechner und einen Repo-Ordner, und die App hat dort schon einen Lauf gestartet.
- **Vorschaubilder:** Die CI rendert jeden Entwurf unter `design/drafts` als PNG daneben (Workflow `update-screenshots`, bei jedem Push auf einen Ticket-Branch oder auf `dev`, der `design/` ändert). Auf `dev` committet der Workflow die neuen Referenzen und startet danach die CI neu; nur dieser Lauf zählt, der Screenshot-Job des Push-Laufs wird übersprungen. Fehlen nach einem fehlgeschlagenen Testlauf Referenzbilder (weniger als in `apps/web/e2e/references-min.txt`), wird nichts committet und der Lauf ist rot; die Zahl steigt mit neuen Bildern automatisch, wer absichtlich Bilder entfernt, senkt sie im selben Commit. Pushes auf `dev` ohne Änderung an der Oberfläche starten den Screenshot-Job nicht; die Release-Sperre sieht dort eine grüne CI ohne Screenshot-Prüfung. Diese Bilder zeigt der Design-Bereich als Vorschau, und der Designer hängt sie ans Ticket.
- **Designer und Claude Design:** Der Designer entwirft auf einer Claude-Design-Leinwand in deinem claude.ai-Konto (privat, Link im Ticket-Kommentar). Du kannst sie öffnen, selbst ändern und freigeben. Fertige Zeichenflächen exportiert er als HTML nach `design/drafts`. Voraussetzung: Auf dem Rechner ist die App mit deinem `claude login` angemeldet (kein zentraler Token). Fehlt das, entwirft er direkt als HTML im Repo und schreibt das in den Kommentar.
- **Entwürfe:** Jede `.html`-Datei ist ein Entwurf. Beginnt der Dateiname mit einer Kennung wie `P-02-board.html`, ist `P-02` die Kennung. Liegt ein Bild mit gleichem Namen daneben (`P-02-board.png`), dient es als Vorschau, sonst zeigt Hivemind den Entwurf verkleinert.
- **Ansicht:** Der Entwurf läuft in einem abgeschotteten iframe (`sandbox="allow-scripts"`, kein Zugriff auf Cookies oder die Hivemind-API). Lokale Stylesheets werden eingebettet, andere Dateien (z. B. Bilder) nicht.
- **Abgleich sichtbar:** Oben auf der Seite steht „N Dateien, letzter Abgleich HH:MM“ oder der Grund, warum der Abgleich scheiterte. **Jetzt abgleichen** startet den Abgleich sofort. Automatisch gleicht die App beim Verbinden, nach jedem Merge und stündlich ab; Quelle ist immer der Basis-Branch auf dem Server (`origin/<Basis>`), nicht dein Arbeitsordner. Scheitert das Schreiben auf dem Server (zum Beispiel, weil der Datenordner `/app/data` nicht dem Benutzer `node` gehört), steht der Grund ebenfalls dort, auch beim automatischen Abgleich, und der Server meldet beim Start „Datenordner nicht beschreibbar“ im Log. Wie du das behebst, steht unter „Datenordner und Rechte“ in der Installation.
- **Design-Tokens:** `tokens.json` und `tokens.css` sind aufklappbar und nur lesbar.
- **Umsetzung:** Mit **Screenshot anhängen** (PNG, JPEG, WebP, höchstens 10 MB) legst du einen Screenshot der Umsetzung neben den Entwurf.
- **Tickets:** Schreibst du `Design: P-02` in Beschreibung oder Kommentar, wird daraus ein Link zur Designseite.
- **Schreibschutz:** Agenten dürfen nichts in `design/` ändern. Der Ordner ändert sich nur durch dich.
- **Grenzen:** erlaubt sind html, css, json, md, svg, png, jpg, webp; höchstens 200 Dateien, 2 MB je Datei, 8 MB je Sync-Paket. Andere Dateien werden nicht übertragen.

## Darstellung

Oben rechts zwischen Dunkel, Hell und System umschalten. Die Wahl gilt pro Browser.

## Installieren (Handy)

Auf dem Handy öffnet die App mit dem Posteingang (siehe oben). Von dort kommst du zu Board und Ticket.

Hivemind lässt sich als App auf den Home-Bildschirm legen und startet dann im Vollbild. Öffne dazu die Adresse deines Servers im Browser und melde dich an.

- **iPhone (Safari):** Tippe auf Teilen, dann auf „Zum Home-Bildschirm“ und auf Hinzufügen.
- **Android (Chrome):** Öffne das Menü mit den drei Punkten und tippe auf „App installieren“ oder „Zum Startbildschirm hinzufügen“.

Die App lädt nur ihre Oberfläche vorab. Tickets und Live-Daten kommen immer frisch vom Server, offline siehst du sie also nicht.
