# Agenten-Konfiguration (Server)

Seit HIVE-211 gibt es keine `agents.yaml` mehr. Die Konfiguration liegt nur auf dem Server (Agenten-Bibliothek und Projekteinstellungen). Reihenfolge je Wert: Standard < Projekteinstellungen (`mergeAgentConfig`, `resolveAgentConfig` in `packages/shared/src/agents.ts`). Nutzer-Doku: `documentation/agenten-konfiguration.md`.

## Berechtigungsstufen

Rechte je Agent sind Daten (`packages/shared/src/grants.ts`, HIVE-208): Bereiche board, code, ci, commands und agents mit je 3 bis 4 Stufen, Einzelrechte unter „Erweitert“, erlaubte Zielspalten. `tools.service` und der Connector prüfen nur den Grant, keine Rollennamen. Unbekannte Rolle oder Tool = verboten. Befehle laufen zusätzlich durch die Befehlsprüfung (keine Verkettung, kein `git push`).

## Vorlagen

Die vier Standard-Agenten (Consultant, Designer, Entwickler, Reviewer) kommen als Vorlagen mit Stufen, Werkzeugen, Befehlen, Limits und Prompt aus dem Code (`apps/server/src/db/agent-library.ts`, `applyAgentLibrary`, HIVE-206). Der Schritt läuft beim Serverstart, ist idempotent und lässt vorhandene Agenten unberührt. Prompt-Änderungen erzeugen Versionen (`agent_prompt_versions`).

## Slots

Je Agent `slotReserve` (freigehaltene Plätze) und `slotMax` (Obergrenze gleichzeitiger Läufe, `null` = unbegrenzt). Dazu die Zahl paralleler Agenten je Projekt; die Warteschlange (`queue.service`, `agentLimit`) wertet beides aus.

## Migration

Von `agents.yaml` zur Serverkonfiguration:

1. HIVE-206 übernimmt beim Serverstart `projects.agent_config` in die Agenten-Bibliothek (Agenten, Projekt-Verknüpfung, Spaltenprompts, Orchestrator in `app_settings`). Wiederholbar.
2. Werte, die nur in einer `agents.yaml` standen, wurden nie auf dem Server gespeichert: einmal von Hand in Projekteinstellungen bzw. am Agenten eintragen. Ohne diesen Schritt gelten die Standardwerte.
3. In den Projekteinstellungen prüfen (Badge „Projekteinstellungen“), einen Lauf starten und Modell und Befehle im Protokoll prüfen.
4. `agents.yaml` aus dem Repo löschen.
5. Offen (eigene Tickets): Paket `yaml` in `apps/local-agent` entfernen, Spalte `projects.agents_file` droppen (seit HIVE-211 ungenutzt).
