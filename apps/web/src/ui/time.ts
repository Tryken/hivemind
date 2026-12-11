/** "gerade eben", "vor 5 Min.", "vor 3 Std.", else the date. */
export const ago = (iso: string, now = Date.now()): string => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  return h < 24 ? `vor ${h} Std.` : new Date(iso).toLocaleDateString('de-DE');
};

/** "12 s", "4:05 min", "1:02:07 h" */
export const duration = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  if (h) return `${h}:${two(m)}:${two(sec)} h`;
  if (m) return `${m}:${two(sec)} min`;
  return `${sec} s`;
};
