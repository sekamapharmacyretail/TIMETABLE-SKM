import { ShiftCode, ShiftCodeConfig } from '../types/timetable';
import { SPREADSHEET_SHIFT_CODES } from '../data/sampleData';
import { MonthDayInfo } from './dateHelpers';

const VALID_CODE_MAP = new Map<string, ShiftCode>(
  SPREADSHEET_SHIFT_CODES.map((c) => [c.toUpperCase(), c])
);

export type ShiftMatrix = (ShiftCode | '')[][];

export function normalizeShiftToken(raw: string): {
  valid: boolean;
  code: ShiftCode | '';
} {
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === '' || trimmed === '—' || trimmed === '-') {
    return { valid: true, code: '' };
  }
  const match = VALID_CODE_MAP.get(trimmed);
  if (match) {
    return { valid: true, code: match };
  }
  return { valid: false, code: '' };
}

export function serializeMatrixToTsv(matrix: ShiftMatrix): string {
  return matrix.map((row) => row.join('\t')).join('\n');
}

export function parseClipboardTextToMatrix(text: string): {
  matrix: ShiftMatrix;
  invalidTokens: string[];
} {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Trim only trailing single newline added by Excel/Sheets copy
  const trimmedTrailing = normalized.endsWith('\n')
    ? normalized.slice(0, -1)
    : normalized;

  if (trimmedTrailing === '') {
    return { matrix: [], invalidTokens: [] };
  }

  const lines = trimmedTrailing.split('\n');
  const invalidTokens: string[] = [];
  const matrix: ShiftMatrix = lines.map((line) =>
    line.split('\t').map((cell) => {
      const parsed = normalizeShiftToken(cell);
      if (!parsed.valid) {
        invalidTokens.push(cell.trim());
      }
      return parsed.code;
    })
  );

  return { matrix, invalidTokens };
}

export interface DirectCodeHoursSummary {
  assignedDays: number;
  workingHoursSum: number;
  workingConfiguredDays: number;
  workingPendingDays: number;
  paidHoursSum: number;
  paidConfiguredDays: number;
  paidPendingDays: number;
}

/**
 * Computes direct sums strictly from values entered by a manager in Shift Codes (29).
 * Does NOT apply unverified spreadsheet rules (breaks, OT, PH pay, targets, or lateness).
 */
export function computeDirectCodeHours(
  staffRow: Record<string, ShiftCode | ''> | undefined,
  days: MonthDayInfo[],
  configMap: Record<ShiftCode, ShiftCodeConfig>
): DirectCodeHoursSummary {
  let assignedDays = 0;
  let workingHoursSum = 0;
  let workingConfiguredDays = 0;
  let workingPendingDays = 0;
  let paidHoursSum = 0;
  let paidConfiguredDays = 0;
  let paidPendingDays = 0;

  if (!staffRow) {
    return {
      assignedDays,
      workingHoursSum,
      workingConfiguredDays,
      workingPendingDays,
      paidHoursSum,
      paidConfiguredDays,
      paidPendingDays,
    };
  }

  for (const d of days) {
    const code = staffRow[d.dayStr] ?? '';
    if (!code) continue;
    assignedDays += 1;

    const cfg = configMap[code];
    if (cfg && typeof cfg.workingHours === 'number' && !Number.isNaN(cfg.workingHours)) {
      workingHoursSum += cfg.workingHours;
      workingConfiguredDays += 1;
    } else {
      workingPendingDays += 1;
    }

    if (cfg && typeof cfg.paidHours === 'number' && !Number.isNaN(cfg.paidHours)) {
      paidHoursSum += cfg.paidHours;
      paidConfiguredDays += 1;
    } else {
      paidPendingDays += 1;
    }
  }

  return {
    assignedDays,
    workingHoursSum,
    workingConfiguredDays,
    workingPendingDays,
    paidHoursSum,
    paidConfiguredDays,
    paidPendingDays,
  };
}

export function formatDirectHoursLabel(
  assignedDays: number,
  sum: number,
  configuredDays: number,
  pendingDays: number
): { text: string; state: 'pending' | 'partial' | 'configured' | 'empty' } {
  if (assignedDays === 0) {
    return { text: '0.00 hr', state: 'empty' };
  }
  if (configuredDays === 0) {
    return { text: 'Calculation rules pending', state: 'pending' };
  }
  const formatted = `${sum.toFixed(2)} hr`;
  if (pendingDays > 0) {
    return {
      text: `${formatted} (${pendingDays} pending)`,
      state: 'partial',
    };
  }
  return { text: `${formatted} (code sum)`, state: 'configured' };
}
