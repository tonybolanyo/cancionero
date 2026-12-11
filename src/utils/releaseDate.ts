export interface MonthOption {
  value: number;
  label: string;
  shortLabel: string;
}

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
] as const;

export const MONTH_SHORT_NAMES_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic'
] as const;

export const MONTH_OPTIONS: MonthOption[] = MONTH_NAMES_ES.map((label, idx) => ({
  value: idx + 1,
  label,
  shortLabel: MONTH_SHORT_NAMES_ES[idx]
}));

const MONTH_NAME_LOOKUP: Record<string, number> = MONTH_NAMES_ES.reduce<Record<string, number>>(
  (acc, name, idx) => {
    const num = idx + 1;
    acc[name.toLowerCase()] = num;
    acc[MONTH_SHORT_NAMES_ES[idx].toLowerCase()] = num;
    return acc;
  },
  { set: 9, sept: 9 }
);

/**
 * Normalizes an optional month value to an integer in 1..12, or undefined.
 */
export function normalizeMonth(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    const truncated = Math.trunc(value);
    return truncated >= 1 && truncated <= 12 ? truncated : undefined;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;

    if (/^\d{1,2}$/.test(trimmed)) {
      const parsed = parseInt(trimmed, 10);
      return parsed >= 1 && parsed <= 12 ? parsed : undefined;
    }

    const normalizedName = trimmed
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\.$/, '');
    if (MONTH_NAME_LOOKUP[normalizedName]) {
      return MONTH_NAME_LOOKUP[normalizedName];
    }
  }

  return undefined;
}

/**
 * Formats an optional year + optional month for UI display.
 * - With both: "May 2026" (short) or "Mayo 2026" (long)
 * - Year only: "2026"
 * - Month only: "May" (short) or "Mayo" (long)
 */
export function formatYearMonth(
  year?: number,
  month?: number,
  style: 'short' | 'long' = 'short'
): string {
  const safeYear = typeof year === 'number' && Number.isFinite(year) ? Math.trunc(year) : undefined;
  const safeMonth = normalizeMonth(month);

  if (safeYear && safeMonth) {
    const monthLabel =
      style === 'long' ? MONTH_NAMES_ES[safeMonth - 1] : MONTH_SHORT_NAMES_ES[safeMonth - 1];
    return `${monthLabel} ${safeYear}`;
  }

  if (safeYear) {
    return String(safeYear);
  }

  if (safeMonth) {
    return style === 'long' ? MONTH_NAMES_ES[safeMonth - 1] : MONTH_SHORT_NAMES_ES[safeMonth - 1];
  }

  return '';
}

/**
 * Formats ISO date string for Schema.org metadata.
 */
export function formatReleaseIsoDate(year?: number, month?: number): string | undefined {
  const safeYear = typeof year === 'number' && Number.isFinite(year) ? Math.trunc(year) : undefined;
  if (!safeYear) return undefined;
  const safeMonth = normalizeMonth(month);
  if (safeMonth) {
    return `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
  }
  return `${safeYear}-01-01`;
}

/**
 * Ascending comparison helper by (year, month).
 * Entries without month get 0 so they order consistently within the year.
 */
export function compareYearMonth(
  a: { year?: number; month?: number },
  b: { year?: number; month?: number }
): number {
  const ay = typeof a.year === 'number' && Number.isFinite(a.year) ? Math.trunc(a.year) : 0;
  const by = typeof b.year === 'number' && Number.isFinite(b.year) ? Math.trunc(b.year) : 0;
  if (ay !== by) return ay - by;

  const am = normalizeMonth(a.month) ?? 0;
  const bm = normalizeMonth(b.month) ?? 0;
  return am - bm;
}

/**
 * Builds UTC timestamp fallback from year and optional month.
 */
export function getYearMonthTimestamp(year?: number, month?: number): number {
  if (typeof year !== 'number' || !Number.isFinite(year) || year <= 0) return 0;
  const safeMonth = normalizeMonth(month);
  return Date.UTC(Math.trunc(year), safeMonth ? safeMonth - 1 : 0, 1);
}

/**
 * Matches a normalized lowercase search query against year and optional month
 * (e.g. "2026", "mayo", "may", "mayo 2026", "05/2026", "2026-05").
 */
export function matchesYearMonthQuery(
  normalizedQuery: string,
  year?: number,
  month?: number
): boolean {
  if (!normalizedQuery) return false;
  const safeYear = typeof year === 'number' && Number.isFinite(year) ? Math.trunc(year) : undefined;
  const safeMonth = normalizeMonth(month);

  if (safeYear && String(safeYear).includes(normalizedQuery)) {
    return true;
  }

  if (safeMonth) {
    const longName = MONTH_NAMES_ES[safeMonth - 1].toLowerCase();
    const shortName = MONTH_SHORT_NAMES_ES[safeMonth - 1].toLowerCase();
    if (longName.includes(normalizedQuery) || shortName.includes(normalizedQuery)) {
      return true;
    }
    if (safeYear) {
      const mm = String(safeMonth).padStart(2, '0');
      const candidates = [
        `${longName} ${safeYear}`,
        `${shortName} ${safeYear}`,
        `${mm}/${safeYear}`,
        `${safeMonth}/${safeYear}`,
        `${safeYear}-${mm}`,
        `${safeYear}-${safeMonth}`
      ];
      if (candidates.some((c) => c.includes(normalizedQuery))) {
        return true;
      }
    }
  }

  return false;
}
