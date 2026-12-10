export type ConnectionState = 'unconfigured' | 'connecting' | 'online' | 'offline' | 'unauthorized';

/** Tray tooltip and menu label per state. */
export function statusLabel(state: ConnectionState, runningAgents = 0): string {
  switch (state) {
    case 'unconfigured':
      return 'Nicht eingerichtet';
    case 'connecting':
      return 'Verbinde …';
    case 'online':
      return runningAgents > 0
        ? `Verbunden · ${runningAgents} Agent${runningAgents === 1 ? '' : 'en'} aktiv`
        : 'Verbunden';
    case 'offline':
      return 'Server nicht erreichbar';
    case 'unauthorized':
      return 'Token im Server noch nicht eingetragen';
  }
}
