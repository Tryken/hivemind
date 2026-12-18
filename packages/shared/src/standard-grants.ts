/**
 * HIVE-229: fest mitgelieferte, harmlose Befehle, die Entwickler, Reviewer und Designer ohne Rückfrage ausführen.
 * Die Prüfung selbst steht in permissions.ts (isStandardGrantCommand); diese Liste dient der Anzeige in den
 * Server-Einstellungen und der Doku. Browser-sicher (keine Node-Importe).
 */
export interface StandardGrant {
  command: string;
  description: string;
}
export interface StandardGrantGroup {
  id: 'git-read' | 'ci-read' | 'conflicts';
  title: string;
  grants: StandardGrant[];
  note?: string;
}

export const STANDARD_GRANT_ROLES: readonly string[] = ['Entwickler', 'Reviewer', 'Designer'];

export const STANDARD_GRANT_GROUPS: readonly StandardGrantGroup[] = [
  {
    id: 'git-read',
    title: 'Git lesen',
    grants: [
      { command: 'git status', description: 'Stand der Arbeitskopie' },
      { command: 'git log', description: 'Verlauf' },
      { command: 'git show', description: 'Eine Version ansehen' },
      { command: 'git diff', description: 'Änderungen vergleichen' },
      { command: 'git ls-tree', description: 'Dateien einer Version auflisten' },
    ],
  },
  {
    id: 'ci-read',
    title: 'CI lesen',
    grants: [
      { command: 'gh run list', description: 'Läufe auflisten' },
      { command: 'gh run view <Lauf-ID> [--log-failed]', description: 'Lauf mit beliebiger ID, auch das Protokoll der fehlgeschlagenen Schritte' },
    ],
  },
  {
    id: 'conflicts',
    title: 'Konflikte in Bildern lösen',
    grants: [
      { command: 'git checkout --ours|--theirs <Pfad> …', description: 'Mehrere Pfade in einem Befehl' },
      { command: 'git add <Pfad> …', description: 'Mehrere Pfade in einem Befehl' },
    ],
    note: 'Nur wenn jeder Pfad unter apps/web/e2e/__screenshots__/ liegt. Pfade mit .. oder Sonderzeichen, Verkettung, Umleitung und Unterbefehle bleiben gesperrt.',
  },
];
