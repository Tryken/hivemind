# Bedienung

## Anmelden

Beim allerersten Aufruf legst du dein Konto an (Benutzername, Passwort mit mindestens 12 Zeichen). Danach führt Hivemind dich direkt zur Zwei-Faktor-Einrichtung: QR-Code mit einer Authenticator-App scannen (z. B. Google Authenticator, 1Password, Aegis) und den sechsstelligen Code eingeben. Ab dann fragt der Login nach Passwort und Code.

Nach fünf falschen Passwörtern oder Codes ist die Anmeldung für 15 Minuten gesperrt.

## Projekte

Auf der Startseite legst du Projekte an. Das **Kürzel** (z. B. `CBS`) wird aus dem Namen vorgeschlagen und taucht in jeder Ticket-ID auf (`CBS-12`). Jedes neue Projekt bekommt die Spalten:

| Spalte            | Bedeutung                                                   |
| ----------------- | ----------------------------------------------------------- |
| Neu               | Hier startet später der Consultant und verfeinert die Story |
| Rückfrage         | Ein Agent wartet auf deine Antwort                          |
| Bereit            | Hier startet später der Entwickler                          |
| In Arbeit         | Ein Agent arbeitet daran                                    |
| Bereit zum Testen | Fertig umgesetzt, Tests grün, du prüfst                     |
| Fertig            | Abgenommen                                                  |

## Board

- **Ticket anlegen:** Plus an einer Spalte, Titel tippen, Enter. Esc schließt das Feld.
- **Verschieben:** Karte ziehen und ablegen. Die Karte bewegt sich sofort, der Server bestätigt im Hintergrund. Klappt das nicht, springt sie zurück und eine Meldung erklärt warum.
- **Spalten:** Doppelklick auf den Spaltennamen zum Umbenennen. Leere Spalten lassen sich dabei auch löschen. „Spalte hinzufügen“ steht rechts neben der letzten Spalte.
- **Live:** Änderungen erscheinen ohne Neuladen in allen offenen Tabs und Geräten.

## Ticket-Panel

Ein Klick auf eine Karte öffnet das Ticket rechts neben dem Board. Bereits geöffnete Tickets erscheinen sofort, weil sie im Speicher bleiben. Schon beim Überfahren mit der Maus wird das Ticket vorgeladen.

- Titel direkt im Feld ändern, Enter speichert.
- Storypoints (1, 2, 3, 5, 8, 13) und Priorität (Dringend, Hoch, Mittel, Niedrig) wählen.
- **Beschreibung** ist Markdown, inklusive Checklisten (`- [ ]`), Code und Tabellen. „Bearbeiten“ öffnet den Editor.
- **Anhänge:** „Datei anhängen“ lädt eine Datei hoch (bis 20 MB). Bilder werden als Vorschau gezeigt.
- **Verlauf:** Kommentare von dir und später von den Agenten, ebenfalls Markdown.
- Esc oder das X schließt das Panel.

## Suchen und Tastenkürzel

| Kürzel              | Wirkung                                     |
| ------------------- | ------------------------------------------- |
| Strg+K (Mac: Cmd+K) | Befehlspalette: Projekte, Tickets, Aktionen |
| Pfeiltasten, Enter  | In der Befehlspalette auswählen und öffnen  |
| Esc                 | Palette, Panel oder Eingabe schließen       |

## Benachrichtigungen

Die Glocke oben rechts zeigt ungelesene Einträge, z. B. wenn ein Agent eine Frage hat oder ein Ticket bereit zum Testen ist. Ein Klick springt ins Ticket und markiert den Eintrag als gelesen.

## Projekteinstellungen

Auf dem Board oben rechts „Einstellungen“:

- **Agenten gleichzeitig:** wie viele Agenten in diesem Projekt parallel laufen dürfen (1 bis 8).
- **Rechner:** auf welchem verbundenen Rechner die Entwickler-Agenten dieses Projekts arbeiten.
- **Projektordner auf dem Rechner:** wo das Repo auf diesem Rechner liegt.
- **Projekt pausieren:** Agenten starten keine neuen Tickets.
- **Projektdokument:** Ziel, Architektur und wichtige Entscheidungen in Markdown. Jeder Agent bekommt es mit, also kurz halten (ein paar tausend Tokens).

## Rechner

Oben rechts das Bildschirm-Symbol. Die Liste zeigt jeden verbundenen Rechner mit Status (Online, Offline, Gesperrt), App-Version und wann er zuletzt da war. Der Status wechselt live.

- **Rechner hinzufügen:** Token aus der Hivemind-App einfügen, siehe [Installation](installation.md#lokale-app-windows).
- **Verbindung testen:** schickt einen Ping durch den Tunnel und zeigt die Antwortzeit.
- **Umbenennen** und **Sperren:** Sperren trennt den Rechner sofort, das Token funktioniert danach nie wieder.

Geht ein Rechner offline, bleibt das Board bedienbar. Seine Tickets warten, bis die App wieder verbunden ist.

## Design

Oben rechts zwischen Dunkel, Hell und System umschalten. Die Wahl gilt pro Browser.
