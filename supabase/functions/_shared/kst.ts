const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function kst(d: Date): Date {
  // Shift so that UTC getters on the result read KST wall-clock values.
  return new Date(d.getTime() + KST_OFFSET_MS);
}

/** 'YYYY-MM-DD' in Korea Standard Time. */
export function kstDay(d: Date): string {
  return kst(d).toISOString().slice(0, 10);
}

/** 'YYYY-MM' in Korea Standard Time. */
export function kstMonth(d: Date): string {
  return kst(d).toISOString().slice(0, 7);
}

/** True when KST hour is in [start, end). */
export function inHours(d: Date, h: { start: number; end: number }): boolean {
  const hour = kst(d).getUTCHours();
  return hour >= h.start && hour < h.end;
}
