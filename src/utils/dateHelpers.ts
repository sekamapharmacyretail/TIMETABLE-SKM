import { CodeColorGroup, ShiftCode, ShiftCodeConfig } from '../types/timetable';

export interface MonthDayInfo {
  day: number;
  dayStr: string;
  dateIso: string;
  weekdayShort: string;
  isWeekend: boolean;
}

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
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

export function getMonthDays(monthKey: string): MonthDayInfo[] {
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const result: MonthDayInfo[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, month - 1, d);
    const weekdayIndex = dateObj.getDay();
    const mm = String(month).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    result.push({
      day: d,
      dayStr: String(d),
      dateIso: `${year}-${mm}-${dd}`,
      weekdayShort: WEEKDAYS_SHORT[weekdayIndex],
      isWeekend: weekdayIndex === 0 || weekdayIndex === 6,
    });
  }

  return result;
}

export function formatSheetTabCode(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTHS_SHORT_UPPER[month - 1]}${String(year).slice(-2)}`;
}

export function formatMonthHeading(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTHS_FULL[month - 1]} ${year}`;
}

export function stepMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number);
  const d = new Date(year, month - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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
