/** Schutzabfrage für den Perf-Seed: nur lokale Dev/Test-Datenbanken, nur mit ausdrücklicher Bestätigung. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function checkSeedTarget(databaseUrl: string | undefined, confirm: string | undefined): string | null {
  if (!databaseUrl) return 'DATABASE_URL fehlt. Der Seed wurde abgebrochen.';
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return 'DATABASE_URL ist ungültig. Der Seed wurde abgebrochen.';
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!LOCAL_HOSTS.has(url.hostname) || !/(dev|test)/i.test(dbName)) {
    return 'Die Datenbank ist nicht eindeutig als lokale Dev- oder Test-Datenbank erkennbar (Host localhost/127.0.0.1 und Datenbankname mit "dev" oder "test"). Der Seed wurde abgebrochen.';
  }
  if (confirm !== '1') {
    return 'PERF_SEED_CONFIRM=1 fehlt. Setze die Variable, um das Perf-Projekt neu anzulegen. Der Seed wurde abgebrochen.';
  }
  return null;
}
