/** HIVE-111: Abschnitte der Projekteinstellungen, per URL `/p/:projectKey/settings/:abschnitt`. */
export const SETTINGS_SECTIONS = [
  { id: 'allgemein', label: 'Allgemein', hint: 'Name, Pausieren, Archiv, Projektdokument' },
  { id: 'ordner', label: 'Ordner', hint: 'Rechner, Projektordner, Orchestrator-Ort, Server-Token' },
  { id: 'github', label: 'GitHub', hint: 'Account, Repository, Basis-Branch' },
  { id: 'agenten', label: 'Agenten', hint: 'Anzahl, Rollen, Modelle' },
  { id: 'budget', label: 'Budget', hint: 'Tagesbudget, Reviews, Warteschlange' },
  { id: 'design', label: 'Design', hint: 'Doku abgleichen und neu aufbauen' },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

export const isSettingsSection = (v: string | undefined): v is SettingsSectionId =>
  SETTINGS_SECTIONS.some((s) => s.id === v);
