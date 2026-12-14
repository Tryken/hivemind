/** Readable reason for a failed write below the data folder; the usual cause is a root-owned Docker volume. */
export function writeFailure(e: unknown, dir: string): string {
  const code = (e as NodeJS.ErrnoException | null)?.code;
  if (code === 'EACCES' || code === 'EPERM')
    return `Der Server darf nicht in seinen Datenordner schreiben (${code}, ${dir}). Der Ordner muss dem Benutzer node gehören.`;
  return e instanceof Error ? e.message : String(e);
}
