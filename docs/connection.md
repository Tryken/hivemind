# Verbindung Rechner ↔ Server (HIVE-223)

## Verhalten

- **Wiederverbinden (App, `apps/local-agent/src/tunnel.ts`)**: nach einem Abbruch sofort ein Versuch (0 s), danach 1 s, 2 s, 4 s, 8 s, 16 s, dann fest alle 30 s. Die App gibt nie auf. Ein abgelehntes Token wird alle 15 s erneut versucht.
- **Läufe während eines Abbruchs**: laufen lokal weiter. Anfragen an den Server (Fortschritt) schlagen währenddessen fehl und werden verworfen, der Lauf bleibt `running`.
- **Ergebnis nachmelden**: endet ein Lauf offline, sendet der RunManager `run.finished` alle 5 s erneut (bis ca. 30 min), bis der Server antwortet.
- **Server-Karenzzeit (`MACHINE_OFFLINE_GRACE_MS` = 10 min, `QueueService`)**: ein Rechner, der offline geht, behält seine laufenden Läufe 10 Minuten. Kommt er innerhalb dieser Zeit zurück, laufen sie weiter bzw. melden ihr Ergebnis nach. Erst danach gehen die Läufe zurück in die Queue (F-33). Das ist zugleich die Obergrenze für Läufe im Offline-Zustand.
- Nach dem Wiederverbinden gleicht die App per `runs.sync` ab; was der Server nicht mehr als laufend kennt, wird beendet (HIVE-64).

## Ursache der Abbrüche (17.12.2026, 15:39–15:48 UTC)

Beim Trennen des Tunnels setzte der Server (`machine.upserted` mit `online: false` → `RunsService.requeueMachine`) sofort alle laufenden Läufe des Rechners auf `queued`. Nach dem Wiederverbinden (15:47:53) meldete die App ihre noch laufenden Läufe per `runs.sync`; der Server kannte sie nicht mehr als laufend (`staleOn`), die App beendete sie mit Ergebnis `stopped` (je ca. 1720–1770 s Laufzeit, passend zum Beginn des Abbruchs um 15:39). Ein Abbruch löste also das Stoppen aus, nicht das Netz selbst.
Die lange Wiederverbindungszeit (bis 8 min) kam vom Backoff ohne sofortigen ersten Versuch; Zeitpunkte aus dem Server-Log für 16:05–16:48 Ortszeit werden von Sven zur Abnahme danebengelegt (offen: Messung, ob das Netz, der Tunnel oder der Ruhezustand den Abbruch auslöste).
