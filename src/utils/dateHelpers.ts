import {
  CodeColorGroup,
  ReportingPeriod,
  ShiftCode,
  ShiftCodeConfig,
  WeekdayKey,
} from '../types/timetable';

export interface MonthDayInfo {
  day: number;
  dayStr: string;
  dateIso: string;
  weekdayIndex: number; // 0=Sun..6=Sat
  weekdayKey: WeekdayKey;
  weekdayShort: string;
  isWeekend: boolean;
  monthKey: string;
}

export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_KEYS: WeekdayKey[] = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
];

const MONTHS_SHORT_UPPER = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];
const MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NUM_RE = /^\d{1,2}$/;

export function isValidIsoDate(val: string): boolean {
  if (!ISO_DATE_RE.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseIsoDateUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDateUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(dateIso: string, deltaDays: number): string {
  const dt = parseIsoDateUtc(dateIso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateUtc(dt);
}

export function compareIsoDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function getWeekdayIndex(dateIso: string): number {
  return parseIsoDateUtc(dateIso).getUTCDay();
}

export function getWeekdayKey(dateIso: string): WeekdayKey {
  return WEEKDAY_KEYS[getWeekdayIndex(dateIso)];
}

export function getSundayOfWeek(dateIso: string): string {
  const idx = getWeekdayIndex(dateIso);
  return addDaysIso(dateIso, -idx);
}

export function getSaturdayOfWeek(dateIso: string): string {
  const idx = getWeekdayIndex(dateIso);
  return addDaysIso(dateIso, 6 - idx);
}

export function getMonthKeyFromIso(dateIso: string): string {
  return dateIso.slice(0, 7);
}

export function buildDateRangeDays(
  startDate: string,
  endDate: string
): MonthDayInfo[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) return [];
  if (startDate > endDate) return [];

  const result: MonthDayInfo[] = [];
  let cursor = startDate;
  let safety = 0;

  while (cursor <= endDate && safety < 400) {
    const dt = parseIsoDateUtc(cursor);
    const weekdayIndex = dt.getUTCDay();
    const day = dt.getUTCDate();
    result.push({
      day,
      dayStr: String(day),
      dateIso: cursor,
      weekdayIndex,
      weekdayKey: WEEKDAY_KEYS[weekdayIndex],
      weekdayShort: WEEKDAYS_SHORT[weekdayIndex],
      isWeekend: weekdayIndex === 0 || weekdayIndex === 6,
      monthKey: cursor.slice(0, 7),
    });
    cursor = addDaysIso(cursor, 1);
    safety += 1;
  }

  return result;
}

export function getCalendarMonthRange(monthKey: string): {
  startDate: string;
  endDate: string;
} {
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`,
  };
}

export function makeCalendarMonthPeriod(monthKey: string): ReportingPeriod {
  const { startDate, endDate } = getCalendarMonthRange(monthKey);
  return {
    mode: 'calendar_month',
    label: formatSheetTabCode(monthKey),
    periodKey: monthKey,
    startDate,
    endDate,
  };
}

export function makeCustomPeriod(
  startDate: string,
  endDate: string,
  label?: string
): ReportingPeriod {
  const cleanLabel =
    label?.trim() || `${startDate} to ${endDate}`;
  return {
    mode: 'custom',
    label: cleanLabel,
    periodKey: `${startDate}_${endDate}`,
    startDate,
    endDate,
  };
}

/**
 * Returns every YYYY-MM month key needed to read schedules for a reporting period,
 * optionally including complete Sun–Sat boundary weeks for cross-month OT accuracy.
 */
export function getMonthKeysForRange(
  startDate: string,
  endDate: string,
  includeBoundaryWeeks = false
): string[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate) {
    return [];
  }
  const rangeStart = includeBoundaryWeeks ? getSundayOfWeek(startDate) : startDate;
  const rangeEnd = includeBoundaryWeeks ? getSaturdayOfWeek(endDate) : endDate;

  const keys: string[] = [];
  let current = `${rangeStart.slice(0, 7)}-01`;
  const endMonthStart = `${rangeEnd.slice(0, 7)}-01`;
  let safety = 0;

  while (current <= endMonthStart && safety < 24) {
    keys.push(current.slice(0, 7));
    current = `${stepMonthKey(current.slice(0, 7), 1)}-01`;
    safety += 1;
  }

  return keys;
}

export function getMonthDays(monthKey: string): MonthDayInfo[] {
  const { startDate, endDate } = getCalendarMonthRange(monthKey);
  return buildDateRangeDays(startDate, endDate);
}

/**
 * Normalizes a schedule map stored in months/{monthKey} so every key is a full ISO date (YYYY-MM-DD).
 * Preserves legacy numeric day keys ('1'..'31') seamlessly without losing any saved shift code.
 */
export function normalizeMonthSchedulesToIso(
  monthKey: string,
  rawSchedules: Record<string, Record<string, ShiftCode | ''>>
): {
  normalized: Record<string, Record<string, ShiftCode | ''>>;
  migratedCount: number;
} {
  const normalized: Record<string, Record<string, ShiftCode | ''>> = {};
  let migratedCount = 0;

  for (const [staffId, row] of Object.entries(rawSchedules ?? {})) {
    const outRow: Record<string, ShiftCode | ''> = {};
    // First apply legacy numeric keys
    for (const [k, v] of Object.entries(row ?? {})) {
      if (DAY_NUM_RE.test(k)) {
        const dayNum = Number(k);
        if (dayNum >= 1 && dayNum <= 31) {
          const iso = `${monthKey}-${String(dayNum).padStart(2, '0')}`;
          if (isValidIsoDate(iso)) {
            outRow[iso] = v;
            migratedCount += 1;
          }
        }
      }
    }
    // Then overlay full ISO keys so explicit ISO writes always win
    for (const [k, v] of Object.entries(row ?? {})) {
      if (ISO_DATE_RE.test(k)) {
        outRow[k] = v;
      }
    }
    normalized[staffId] = outRow;
  }

  return { normalized, migratedCount };
}

/**
 * Merges multiple loaded month documents into one lookup map:
 * schedulesByStaffAndIso[staffId][YYYY-MM-DD] = ShiftCode | ''
 */
export function mergeMonthSchedulesByIso(
  monthDocs: Record<string, Record<string, Record<string, ShiftCode | ''>>>
): Record<string, Record<string, ShiftCode | ''>> {
  const merged: Record<string, Record<string, ShiftCode | ''>> = {};

  for (const [monthKey, rawSchedules] of Object.entries(monthDocs)) {
    const { normalized } = normalizeMonthSchedulesToIso(monthKey, rawSchedules);
    for (const [staffId, row] of Object.entries(normalized)) {
      if (!merged[staffId]) merged[staffId] = {};
      Object.assign(merged[staffId], row);
    }
  }

  return merged;
}

/**
 * Reads a shift code for a staff member & ISO date from a month's schedule map,
 * supporting both ISO-date keys and legacy numeric day keys.
 */
export function readScheduleCell(
  monthRow: Record<string, ShiftCode | ''> | undefined,
  dateIso: string
): ShiftCode | '' {
  if (!monthRow) return '';
  if (Object.prototype.hasOwnProperty.call(monthRow, dateIso)) {
    return monthRow[dateIso] ?? '';
  }
  const dayStr = String(Number(dateIso.slice(8, 10)));
  if (Object.prototype.hasOwnProperty.call(monthRow, dayStr)) {
    return monthRow[dayStr] ?? '';
  }
  return '';
}

export function formatSheetTabCode(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTHS_SHORT_UPPER[month - 1]}${String(year).slice(-2)}`;
}

export function formatMonthHeading(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTHS_FULL[month - 1]} ${year}`;
}

export function formatPeriodDisplay(period: ReportingPeriod): string {
  if (period.mode === 'calendar_month') {
    return `${formatMonthHeading(period.periodKey)} (${period.startDate} to ${period.endDate})`;
  }
  return `${period.label} (${period.startDate} to ${period.endDate})`;
}

export function stepMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getCodeColors(colorGroup: CodeColorGroup): {
  bg: string;
  text: string;
  border: string;
  hoverBg: string;
} {
  switch (colorGroup) {
    case 'full':
      return {
        bg: 'bg-teal-50',
        text: 'text-teal-900',
        border: 'border-teal-200',
        hoverBg: 'hover:bg-teal-100',
      };
    case 'morning':
      return {
        bg: 'bg-sky-50',
        text: 'text-sky-900',
        border: 'border-sky-200',
        hoverBg: 'hover:bg-sky-100',
      };
    case 'night':
      return {
        bg: 'bg-indigo-50',
        text: 'text-indigo-900',
        border: 'border-indigo-200',
        hoverBg: 'hover:bg-indigo-100',
      };
    case 'rest':
      return {
        bg: 'bg-slate-100',
        text: 'text-slate-700',
        border: 'border-slate-300',
        hoverBg: 'hover:bg-slate-200',
      };
    case 'leave':
      return {
        bg: 'bg-amber-50',
        text: 'text-amber-900',
        border: 'border-amber-300',
        hoverBg: 'hover:bg-amber-100',
      };
    case 'holiday':
      return {
        bg: 'bg-rose-50',
        text: 'text-rose-900',
        border: 'border-rose-200',
        hoverBg: 'hover:bg-rose-100',
      };
  }
}

export function getConfigMap(
  configs: ShiftCodeConfig[]
): Record<ShiftCode, ShiftCodeConfig> {
  return configs.reduce(
    (acc, item) => {
      acc[item.code] = item;
      return acc;
    },
    {} as Record<ShiftCode, ShiftCodeConfig>
  );
}
