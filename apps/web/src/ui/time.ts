/** "gerade eben", "vor 5 Min.", "vor 3 Std.", else the date. */
export const ago = (iso: string, now = Date.now()): string => {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  return h < 24 ? `vor ${h} Std.` : new Date(iso).toLocaleDateString('de-DE');
};

/** HIVE-264: ausgeschrieben, z. B. "vor 352 Tagen", "vor 1 Stunde". */
export const agoLong = (iso: string, now = Date.now()): string => {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'gerade eben';
  const unit = (n: number, one: string, many: string) => `vor ${n} ${n === 1 ? one : many}`;
  if (min < 60) return unit(min, 'Minute', 'Minuten');
  const h = Math.round(min / 60);
  if (min < 1440) return unit(h, 'Stunde', 'Stunden');
  return unit(Math.round(min / 1440), 'Tag', 'Tagen');
};

/** "12 s","4:05 min", "1:02:07 h" */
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
