/** "gerade eben", "vor 5 Min.", "vor 3 Std.", else the date. */
export const ago = (iso: string, now = Date.now()): string => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  return h < 24 ? `vor ${h} Std.` : new Date(iso).toLocaleDateString('de-DE');
};
