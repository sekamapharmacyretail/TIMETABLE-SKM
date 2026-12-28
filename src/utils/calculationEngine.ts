import {
  ApprovalOverrideRecord,
  BalancingPeriodException,
  CalculationSettings,
  CompactSnapshotDay,
  DateScheduleOverride,
  OvernightBreakAllocationMethod,
  OvernightPhPolicy,
  PaidLeaveOtTreatment,
  PeriodReportSnapshotSummary,
  PublicHoliday,
  ReferenceHoursMethod,
  ReplacementLeaveLink,
  ReportingPeriod,
  ShiftCalculationCategory,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  UnpaidLeaveOtTreatment,
  WeekdayKey,
  WeekdayScheduleTemplate,
} from '../types/timetable';
import {
  addDaysIso,
  buildDateRangeDays,
  getSaturdayOfWeek,
  getSundayOfWeek,
  getWeekdayKey,
  isValidIsoDate,
  WEEKDAY_KEYS,
} from './dateHelpers';

export const MAX_BALANCING_PERIOD_DAYS = 42; // Up to 6 complete weeks

export function resolvePaidLeaveOtTreatment(
  settings: CalculationSettings
): PaidLeaveOtTreatment {
  return (
    settings.paidLeaveOtTreatment ??
    settings.leaveOtTreatment ??
    'reduces_requirement'
  );
}

export function resolveUnpaidLeaveOtTreatment(
  settings: CalculationSettings
): UnpaidLeaveOtTreatment {
  // Default NEVER silently reduces OT threshold when unpaid leave is taken
  return settings.unpaidLeaveOtTreatment ?? 'full_target_worked_only';
}

export function resolveOvernightPhPolicy(
  settings: CalculationSettings
): OvernightPhPolicy {
  return settings.overnightPhPolicy ?? 'start_date_basis';
}

export function resolveOvernightBreakAllocation(
  settings: CalculationSettings
): OvernightBreakAllocationMethod {
  return settings.overnightBreakAllocation ?? 'pre_midnight_first';
}

export function describeOvernightBreakAllocation(
  method: OvernightBreakAllocationMethod
): string {
  switch (method) {
    case 'post_midnight_first':
      return 'Post-midnight first';
    case 'proportional':
      return 'Proportional to gross minutes';
    case 'pre_midnight_first':
    default:
      return 'Pre-midnight first';
  }
}

export interface BalancingPeriodValidationResult {
  valid: boolean;
  errors: string[];
  errorsById: Record<string, string[]>;
}

/**
 * Validates balancing period exceptions for reversed dates, unsupported lengths,
 * empty staff assignments, negative references, and overlapping ranges for the same staff.
 */
export function validateBalancingPeriods(
  balancingPeriods: BalancingPeriodException[]
): BalancingPeriodValidationResult {
  const errors: string[] = [];
  const errorsById: Record<string, string[]> = {};

  const addErr = (id: string, msg: string) => {
    errors.push(msg);
    if (!errorsById[id]) errorsById[id] = [];
    errorsById[id].push(msg);
  };

  for (const bp of balancingPeriods) {
    if (!isValidIsoDate(bp.startDate) || !isValidIsoDate(bp.endDate)) {
      addErr(
        bp.id,
        `Balancing exception "${bp.reason || bp.id}" has invalid ISO date(s) (${bp.startDate} to ${bp.endDate}).`
      );
      continue;
    }
    if (bp.startDate > bp.endDate) {
      addErr(
        bp.id,
        `Balancing exception "${bp.reason || bp.id}" has reversed dates (${bp.startDate} is after ${bp.endDate}).`
      );
      continue;
    }
    const dayCount = buildDateRangeDays(bp.startDate, bp.endDate).length;
    if (dayCount === 0 || dayCount > MAX_BALANCING_PERIOD_DAYS) {
      addErr(
        bp.id,
        `Balancing exception "${bp.reason || bp.id}" length (${dayCount} day(s)) exceeds maximum supported ${MAX_BALANCING_PERIOD_DAYS} days.`
      );
    }
    if (!bp.staffIds || bp.staffIds.length === 0) {
      addErr(
        bp.id,
        `Balancing exception "${bp.reason || bp.id}" must assign at least one staff member.`
      );
    }
    if (
      typeof bp.combinedReferenceMinutes !== 'number' ||
      !Number.isFinite(bp.combinedReferenceMinutes) ||
      bp.combinedReferenceMinutes < 0
    ) {
      addErr(
        bp.id,
        `Balancing exception "${bp.reason || bp.id}" has invalid combined target hours.`
      );
    }
  }

  // Check overlapping valid ranges for the same staff member
  for (let i = 0; i < balancingPeriods.length; i++) {
    const a = balancingPeriods[i];
    if (!isValidIsoDate(a.startDate) || !isValidIsoDate(a.endDate) || a.startDate > a.endDate) {
      continue;
    }
    for (let j = i + 1; j < balancingPeriods.length; j++) {
      const b = balancingPeriods[j];
      if (!isValidIsoDate(b.startDate) || !isValidIsoDate(b.endDate) || b.startDate > b.endDate) {
        continue;
      }
      const datesOverlap = a.startDate <= b.endDate && b.startDate <= a.endDate;
      if (!datesOverlap) continue;
      const sharedStaff = a.staffIds.filter((id) => b.staffIds.includes(id));
      if (sharedStaff.length > 0) {
        const msg = `Overlapping balancing exceptions (${a.startDate}..${a.endDate} and ${b.startDate}..${b.endDate}) for staff ID(s): ${sharedStaff.join(', ')}.`;
        addErr(a.id, msg);
        addErr(b.id, msg);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    errorsById,
  };
}

export interface OvernightShiftSplit {
  crossesMidnight: boolean;
  startDateIso: string;
  nextDateIso: string;
  preGrossMinutes: number;
  postGrossMinutes: number;
  breakMinutesDeductedOnce: number;
  breakFromPreMinutes: number;
  breakFromPostMinutes: number;
  breakAllocationSource: 'recorded_timing' | 'configured_policy';
  breakAllocationLabel: string;
  preNetMinutes: number;
  postNetMinutes: number;
  totalNetMinutes: number;
}

/**
 * Splits an overnight shift across midnight while deducting unpaid break ONCE only.
 * Policy:
 * 1) If valid recorded break start/end times exist on the shift code, deduct the exact
 *    pre-midnight and post-midnight overlap with the shift window.
 * 2) Otherwise, apply the explicit configured fallback method:
 *    - 'pre_midnight_first' (default)
 *    - 'post_midnight_first'
 *    - 'proportional' (rounded to integer minutes, remainder kept on pre-midnight side)
 */
export function splitOvernightShiftMinutes(
  cfg: ShiftCodeConfig,
  startDateIso: string,
  allocationMethod: OvernightBreakAllocationMethod = 'pre_midnight_first'
): OvernightShiftSplit | null {
  const s = cfg.startTime ? parseTimeToMinutes(cfg.startTime) : null;
  const e = cfg.endTime ? parseTimeToMinutes(cfg.endTime) : null;
  if (s === null || e === null) return null;

  const crossesMidnight =
    e < s ||
    (e === s && Boolean(cfg.isOvernight)) ||
    Boolean(cfg.isOvernight && e <= s);
  if (!crossesMidnight) return null;

  const shiftStartAbs = s; // [s, 1440 + e]
  const shiftEndAbs = 1440 + e;
  const preGrossMinutes = 1440 - s;
  const postGrossMinutes = e;
  const grossTotal = preGrossMinutes + postGrossMinutes;

  const rawBreak =
    typeof cfg.unpaidBreakMinutes === 'number' &&
    Number.isFinite(cfg.unpaidBreakMinutes) &&
    cfg.unpaidBreakMinutes >= 0
      ? Math.round(cfg.unpaidBreakMinutes)
      : 0;

  // Check for valid recorded break window first
  const bs = cfg.unpaidBreakStartTime
    ? parseTimeToMinutes(cfg.unpaidBreakStartTime)
    : null;
  const be = cfg.unpaidBreakEndTime
    ? parseTimeToMinutes(cfg.unpaidBreakEndTime)
    : null;

  let recordedOverlapPre: number | null = null;
  let recordedOverlapPost: number | null = null;
  let recordedDuration: number | null = null;

  if (bs !== null && be !== null && bs !== be) {
    // Map break start onto the shift timeline [shiftStartAbs, shiftEndAbs]
    const bStartAbs = bs < shiftStartAbs ? bs + 1440 : bs;
    const rawBreakDur = be > bs ? be - bs : be + 1440 - bs;
    const bEndAbs = bStartAbs + rawBreakDur;
    const clampedStart = Math.max(shiftStartAbs, bStartAbs);
    const clampedEnd = Math.min(shiftEndAbs, bEndAbs);
    if (clampedEnd > clampedStart) {
      recordedOverlapPre = Math.max(0, Math.min(clampedEnd, 1440) - clampedStart);
      recordedOverlapPost = Math.max(0, clampedEnd - Math.max(clampedStart, 1440));
      recordedDuration = recordedOverlapPre + recordedOverlapPost;
    }
  }

  // If explicit netWorkingMinutes is configured and differs, respect it once;
  // otherwise use recorded break duration if valid, else rawBreak.
  const inferredBreak =
    typeof cfg.netWorkingMinutes === 'number' &&
    Number.isFinite(cfg.netWorkingMinutes) &&
    cfg.netWorkingMinutes >= 0
      ? Math.max(0, grossTotal - Math.round(cfg.netWorkingMinutes))
      : recordedDuration !== null
      ? recordedDuration
      : rawBreak;

  const breakMinutesDeductedOnce = Math.min(grossTotal, inferredBreak);

  let breakFromPreMinutes = 0;
  let breakFromPostMinutes = 0;
  let breakAllocationSource: 'recorded_timing' | 'configured_policy' = 'configured_policy';
  let breakAllocationLabel = describeOvernightBreakAllocation(allocationMethod);

  if (
    recordedOverlapPre !== null &&
    recordedOverlapPost !== null &&
    recordedDuration !== null &&
    recordedDuration === breakMinutesDeductedOnce
  ) {
    breakFromPreMinutes = recordedOverlapPre;
    breakFromPostMinutes = recordedOverlapPost;
    breakAllocationSource = 'recorded_timing';
    breakAllocationLabel = `Recorded break (${cfg.unpaidBreakStartTime}–${cfg.unpaidBreakEndTime})`;
  } else if (allocationMethod === 'post_midnight_first') {
    breakFromPostMinutes = Math.min(postGrossMinutes, breakMinutesDeductedOnce);
    breakFromPreMinutes = Math.max(0, breakMinutesDeductedOnce - breakFromPostMinutes);
  } else if (allocationMethod === 'proportional' && grossTotal > 0) {
    const rawPre = Math.round((breakMinutesDeductedOnce * preGrossMinutes) / grossTotal);
    breakFromPreMinutes = Math.min(preGrossMinutes, Math.max(0, rawPre));
    breakFromPostMinutes = Math.min(
      postGrossMinutes,
      Math.max(0, breakMinutesDeductedOnce - breakFromPreMinutes)
    );
    // If post capped out, shift remainder back to pre
    const remainder =
      breakMinutesDeductedOnce - (breakFromPreMinutes + breakFromPostMinutes);
    if (remainder > 0) {
      breakFromPreMinutes = Math.min(preGrossMinutes, breakFromPreMinutes + remainder);
    }
  } else {
    // pre_midnight_first (explicit default)
    breakFromPreMinutes = Math.min(preGrossMinutes, breakMinutesDeductedOnce);
    breakFromPostMinutes = Math.max(0, breakMinutesDeductedOnce - breakFromPreMinutes);
  }

  const preNetMinutes = Math.max(0, preGrossMinutes - breakFromPreMinutes);
  const postNetMinutes = Math.max(0, postGrossMinutes - breakFromPostMinutes);

  return {
    crossesMidnight: true,
    startDateIso,
    nextDateIso: addDaysIso(startDateIso, 1),
    preGrossMinutes,
    postGrossMinutes,
    breakMinutesDeductedOnce,
    breakFromPreMinutes,
    breakFromPostMinutes,
    breakAllocationSource,
    breakAllocationLabel,
    preNetMinutes,
    postNetMinutes,
    totalNetMinutes: preNetMinutes + postNetMinutes,
  };
}

// --- Integer-minute helpers (no floating-point accumulation drift) ---

export function hoursToMinutes(hours: number): number {
  return Math.round(hours * 60);
}

export function formatMinutesAsHours(minutes: number): string {
  const normalized = minutes === 0 ? 0 : minutes;
  const sign = normalized < 0 ? '-' : '';
  const abs = Math.abs(normalized);
  return `${sign}${(abs / 60).toFixed(2)}`;
}

export function formatHoursOrStatus(
  minutes: number | null,
  statusLabel = 'Needs configuration'
): string {
  if (minutes === null || Number.isNaN(minutes)) {
    return statusLabel;
  }
  return `${formatMinutesAsHours(minutes)} hr`;
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function computeGrossFromTimes(
  startTime: string | undefined,
  endTime: string | undefined,
  isOvernight?: boolean
): number | null {
  if (!startTime || !endTime) return null;
  const s = parseTimeToMinutes(startTime);
  const e = parseTimeToMinutes(endTime);
  if (s === null || e === null) return null;
  if (e > s) return e - s;
  if (e === s) return isOvernight ? 1440 : 0;
  // End < Start -> overnight wrap
  return 1440 - s + e;
}

export function resolveWorkingShiftMinutes(cfg: ShiftCodeConfig): number | null {
  // Explicit net working minutes wins (break is never double-deducted)
  if (
    typeof cfg.netWorkingMinutes === 'number' &&
    Number.isFinite(cfg.netWorkingMinutes) &&
    cfg.netWorkingMinutes >= 0
  ) {
    return Math.round(cfg.netWorkingMinutes);
  }

  const breakMins =
    typeof cfg.unpaidBreakMinutes === 'number' &&
    Number.isFinite(cfg.unpaidBreakMinutes) &&
    cfg.unpaidBreakMinutes >= 0
      ? Math.round(cfg.unpaidBreakMinutes)
      : 0;

  const grossFromTimes = computeGrossFromTimes(
    cfg.startTime,
    cfg.endTime,
    cfg.isOvernight
  );
  if (grossFromTimes !== null) {
    return Math.max(0, grossFromTimes - breakMins);
  }

  if (
    typeof cfg.grossMinutes === 'number' &&
    Number.isFinite(cfg.grossMinutes) &&
    cfg.grossMinutes >= 0
  ) {
    return Math.max(0, Math.round(cfg.grossMinutes) - breakMins);
  }

  // Legacy decimal workingHours preserved verbatim during migration
  if (
    typeof cfg.workingHours === 'number' &&
    Number.isFinite(cfg.workingHours) &&
    cfg.workingHours >= 0
  ) {
    return hoursToMinutes(cfg.workingHours);
  }

  return null;
}

export function getStaffNumericWeeklyHours(staff: StaffMember): number | null {
  if (
    typeof staff.customWeeklyHours === 'number' &&
    Number.isFinite(staff.customWeeklyHours) &&
    staff.customWeeklyHours > 0
  ) {
    return staff.customWeeklyHours;
  }
  if (staff.weeklyHours === '40hr') return 40;
  if (staff.weeklyHours === '45hr') return 45;
  return null;
}

export function validateWeekdayTemplate(
  template: WeekdayScheduleTemplate,
  numericWeeklyHours: number | null
): {
  valid: boolean;
  sumMinutes: number | null;
  expectedMinutes: number | null;
  reason?: string;
} {
  let sum = 0;
  for (const key of WEEKDAY_KEYS) {
    const val = template.minutesByDay[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      return {
        valid: false,
        sumMinutes: null,
        expectedMinutes:
          numericWeeklyHours !== null ? hoursToMinutes(numericWeeklyHours) : null,
        reason: `Missing scheduled hours for ${key.toUpperCase()}.`,
      };
    }
    sum += Math.round(val);
  }

  const expectedMinutes =
    numericWeeklyHours !== null ? hoursToMinutes(numericWeeklyHours) : template.weeklyMinutes;

  if (sum !== expectedMinutes) {
    return {
      valid: false,
      sumMinutes: sum,
      expectedMinutes,
      reason: `Sunday–Saturday sum (${formatMinutesAsHours(sum)} hr) does not match weekly hours (${formatMinutesAsHours(expectedMinutes)} hr).`,
    };
  }

  return { valid: true, sumMinutes: sum, expectedMinutes };
}

export function getEffectiveTemplateForDate(
  staff: StaffMember,
  dateIso: string
): WeekdayScheduleTemplate | null {
  const templates = staff.scheduleTemplates ?? [];
  if (templates.length === 0) return null;

  const eligible = templates
    .filter((t) => t.effectiveFrom && t.effectiveFrom <= dateIso)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

  if (eligible.length === 0) return null;
  return eligible[eligible.length - 1];
}

export function getScheduledMinutesForDate(params: {
  staff: StaffMember;
  dateIso: string;
  dateOverrides: DateScheduleOverride[];
}): {
  minutes: number | null;
  source: 'override' | 'template' | 'missing';
  overrideReason?: string;
} {
  const { staff, dateIso, dateOverrides } = params;
  const override = dateOverrides.find(
    (o) => o.staffId === staff.id && o.date === dateIso
  );
  if (override) {
    return {
      minutes: Math.max(0, Math.round(override.scheduledMinutes)),
      source: 'override',
      overrideReason: override.reason,
    };
  }

  const tpl = getEffectiveTemplateForDate(staff, dateIso);
  if (!tpl) {
    return { minutes: null, source: 'missing' };
  }

  const wkKey: WeekdayKey = getWeekdayKey(dateIso);
  const val = tpl.minutesByDay[wkKey];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
    return { minutes: null, source: 'missing' };
  }

  return { minutes: Math.round(val), source: 'template' };
}

export function isStaffEmployedOnDate(
  staff: StaffMember,
  dateIso: string
): boolean {
  // Strictly uses explicit employmentStartDate / employmentLastDay — never statusDate
  if (staff.employmentStartDate && dateIso < staff.employmentStartDate) {
    return false;
  }
  if (staff.employmentLastDay && dateIso > staff.employmentLastDay) {
    return false;
  }
  return true;
}

export function shouldIncludeStaffInPeriod(
  staff: StaffMember,
  period: ReportingPeriod
): boolean {
  if (staff.active) return true;
  // Include inactive staff if they had at least one employed date inside the reporting period
  const days = buildDateRangeDays(period.startDate, period.endDate);
  return days.some((d) => isStaffEmployedOnDate(staff, d.dateIso));
}

export function findApplicableHoliday(
  dateIso: string,
  holidays: PublicHoliday[],
  staffOutletRegion: string | undefined,
  defaultOutletRegion: string
): PublicHoliday | null {
  const staffRegion = (staffOutletRegion || defaultOutletRegion || 'All')
    .trim()
    .toLowerCase();

  for (const h of holidays) {
    if (h.date !== dateIso) continue;
    const hRegion = (h.outletRegion || 'All').trim().toLowerCase();
    if (hRegion === 'all' || staffRegion === 'all' || hRegion === staffRegion) {
      return h;
    }
  }
  return null;
}

export function getPeriodHolidays(
  period: ReportingPeriod,
  holidays: PublicHoliday[],
  outletRegion = 'All'
): PublicHoliday[] {
  const target = outletRegion.trim().toLowerCase();
  return holidays
    .filter((h) => {
      if (h.date < period.startDate || h.date > period.endDate) return false;
      const hr = (h.outletRegion || 'All').trim().toLowerCase();
      return hr === 'all' || target === 'all' || hr === target;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface DailyCalculationRow {
  dateIso: string;
  weekdayShort: string;
  employed: boolean;
  code: ShiftCode | '';
  category: ShiftCalculationCategory | null;
  holiday: PublicHoliday | null;
  scheduledMinutes: number | null;
  actualMinutes: number | null;
  paidLeaveMinutes: number | null;
  phOffCreditMinutes: number | null;
  unpaidMinutes: number | null;
  ordinaryMinutes: number;
  normalOtMinutes: number;
  phWithinMinutes: number;
  phAboveMinutes: number;
  otClassification:
    | 'ordinary'
    | 'normal_ot'
    | 'ph_work_x2'
    | 'ph_work_x3'
    | 'ph_work_split'
    | 'leave'
    | 'ph_off'
    | 'unpaid_leave'
    | 'rest_or_na'
    | 'unassigned'
    | 'needs_configuration';
  rlEarnedHolidayId?: string;
  rlTakenHolidayId?: string;
  rlStatus?: 'earned' | 'taken' | 'duplicate_blocked' | 'unlinked';
  overnightNote?: string;
  warnings: string[];
  missingConfigReasons: string[];
  inPeriod: boolean;
}

export interface StaffMonetaryEstimate {
  hourlyRate: number;
  basicMonthlySalary: number;
  divisorDays: number;
  divisorHours: number;
  normalOtAdditional: number;
  phWithinAdditional: number;
  phAboveAdditional: number;
  totalAdditionalPayment: number;
  label: 'Additional payment (excludes basic salary)';
}

export interface StaffPeriodReportRow {
  staff: StaffMember;
  period: ReportingPeriod;
  employedDays: number;
  assignedDays: number;
  codeCounts: Partial<Record<ShiftCode, number>>;
  referenceMethod: ReferenceHoursMethod;
  calculatedReferenceMinutes: number | null;
  referenceMinutes: number | null;
  referenceOverridden: boolean;
  overrideDetails: StaffMonthMeta['referenceOverride'] | null;
  actualMinutes: number | null;
  paidLeaveMinutes: number | null;
  phOffCreditMinutes: number | null;
  totalPaidMinutes: number | null;
  varianceMinutes: number | null;
  varianceExplanation: string;
  ulOccurrences: number;
  ulMinutes: number | null;
  ordinaryMinutes: number;
  normalOtMinutes: number | null;
  phWithinMinutes: number | null;
  phAboveMinutes: number | null;
  rlOpeningCount: number;
  rlEarnedCount: number;
  rlTakenCount: number;
  rlClosingCount: number;
  rlBalanceCount: number;
  latenessMinutes: number;
  status: 'ok' | 'needs_configuration' | 'provisional';
  isProvisional: boolean;
  provisionalReasons: string[];
  warnings: string[];
  missingConfigReasons: string[];
  approvalBlocked: boolean;
  approvalBlockers: string[];
  dailyBreakdown: DailyCalculationRow[];
  monetaryEstimate: StaffMonetaryEstimate | null;
}

export interface PeriodCalculationResult {
  period: ReportingPeriod;
  holidaysInPeriod: PublicHoliday[];
  holidayCount: number;
  rows: StaffPeriodReportRow[];
  totalUlOccurrences: number;
  balancingValidation: BalancingPeriodValidationResult;
}

interface InternalDayEval {
  dateIso: string;
  weekdayShort: string;
  employed: boolean;
  inPeriod: boolean;
  code: ShiftCode | '';
  category: ShiftCalculationCategory | null;
  holiday: PublicHoliday | null;
  scheduledMinutes: number | null;
  actualMinutes: number | null;
  paidLeaveMinutes: number | null;
  phOffCreditMinutes: number | null;
  unpaidMinutes: number | null;
  isPhWork: boolean;
  nonPhWorkedMinutes: number | null;
  phWorkSlotOffsetMinutes: number;
  phWorkWithin: number;
  phWorkAbove: number;
  ordinaryMinutes: number;
  normalOtMinutes: number;
  rlEarnedHolidayId?: string;
  rlTakenHolidayId?: string;
  rlStatus?: 'earned' | 'taken' | 'duplicate_blocked' | 'unlinked';
  overnightNote?: string;
  warnings: string[];
  missingConfigReasons: string[];
}

export function calculateEffectiveCodeMinutes(params: {
  cfg: ShiftCodeConfig;
  settings: CalculationSettings;
  scheduledMinutes: number | null;
}): {
  actualMinutes: number | null;
  paidLeaveMinutes: number | null;
  unpaidMinutes: number | null;
  missingReason?: string;
} {
  const { cfg, settings, scheduledMinutes } = params;
  const cat = cfg.category;

  if (!cat) {
    return {
      actualMinutes: null,
      paidLeaveMinutes: null,
      unpaidMinutes: null,
      missingReason: `Shift code ${cfg.code} needs a calculation category.`,
    };
  }

  if (cat === 'rest_day' || cat === 'not_applicable') {
    return { actualMinutes: 0, paidLeaveMinutes: 0, unpaidMinutes: 0 };
  }

  if (cat === 'working_shift') {
    const net = resolveWorkingShiftMinutes(cfg);
    if (net === null) {
      return {
        actualMinutes: null,
        paidLeaveMinutes: 0,
        unpaidMinutes: 0,
        missingReason: `Working shift ${cfg.code} needs net hours (or gross & break hours).`,
      };
    }
    return { actualMinutes: net, paidLeaveMinutes: 0, unpaidMinutes: 0 };
  }

  if (cat === 'paid_leave' || cat === 'replacement_leave') {
    const source = cfg.leaveCreditSource ?? settings.leaveCreditSource;
    if (source === 'scheduled_hours') {
      if (scheduledMinutes === null) {
        return {
          actualMinutes: 0,
          paidLeaveMinutes: null,
          unpaidMinutes: 0,
          missingReason: `Code ${cfg.code} uses scheduled hours, but weekday template is missing.`,
        };
      }
      return { actualMinutes: 0, paidLeaveMinutes: scheduledMinutes, unpaidMinutes: 0 };
    }
    // code_hours
    const explicitCredit =
      typeof cfg.leaveCreditMinutes === 'number' &&
      Number.isFinite(cfg.leaveCreditMinutes) &&
      cfg.leaveCreditMinutes >= 0
        ? Math.round(cfg.leaveCreditMinutes)
        : typeof cfg.paidHours === 'number' &&
          Number.isFinite(cfg.paidHours) &&
          cfg.paidHours >= 0
        ? hoursToMinutes(cfg.paidHours)
        : null;

    if (explicitCredit === null) {
      return {
        actualMinutes: 0,
        paidLeaveMinutes: null,
        unpaidMinutes: 0,
        missingReason: `Code ${cfg.code} needs configured leave credit hours.`,
      };
    }
    return { actualMinutes: 0, paidLeaveMinutes: explicitCredit, unpaidMinutes: 0 };
  }

  if (cat === 'unpaid_leave') {
    const absenceMins =
      typeof cfg.absenceMinutes === 'number' &&
      Number.isFinite(cfg.absenceMinutes) &&
      cfg.absenceMinutes >= 0
        ? Math.round(cfg.absenceMinutes)
        : typeof cfg.workingHours === 'number' &&
          Number.isFinite(cfg.workingHours) &&
          cfg.workingHours >= 0
        ? hoursToMinutes(cfg.workingHours)
        : scheduledMinutes;

    if (absenceMins === null) {
      return {
        actualMinutes: 0,
        paidLeaveMinutes: 0,
        unpaidMinutes: null,
        missingReason: `Unpaid leave code ${cfg.code} needs absence duration (or weekday template).`,
      };
    }
    // UL / UL1 ALWAYS have actual = 0 and paid = 0
    return { actualMinutes: 0, paidLeaveMinutes: 0, unpaidMinutes: absenceMins };
  }

  // public_holiday_off handled separately in evaluateDay
  return { actualMinutes: 0, paidLeaveMinutes: 0, unpaidMinutes: 0 };
}

function buildVarianceExplanation(
  varianceMinutes: number,
  unpaidMinutes: number
): string {
  if (varianceMinutes === 0) {
    return 'Matches reference hours';
  }
  if (varianceMinutes < 0) {
    if (unpaidMinutes > 0 && Math.abs(varianceMinutes) === unpaidMinutes) {
      return 'Explained by unpaid leave';
    }
    if (unpaidMinutes > 0) {
      return 'Includes unpaid leave; review remaining difference';
    }
    return 'Below reference hours — review schedule/leave';
  }
  return 'Above reference hours — review OT / PH balance';
}

export function calculatePeriodReport(params: {
  period: ReportingPeriod;
  staffList: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  // schedulesByStaffAndIso[staffId][YYYY-MM-DD] = ShiftCode | ''
  schedulesByStaffAndIso: Record<string, Record<string, ShiftCode | ''>>;
  holidays: PublicHoliday[];
  settings: CalculationSettings;
  balancingPeriods?: BalancingPeriodException[];
  replacementLeaveLinks?: ReplacementLeaveLink[];
  dateScheduleOverrides?: DateScheduleOverride[];
  staffMonthMeta?: Record<string, StaffMonthMeta>;
  loadedMonthKeys?: string[]; // Used to flag incomplete boundary weeks
}): PeriodCalculationResult {
  const {
    period,
    staffList,
    shiftConfigs,
    schedulesByStaffAndIso,
    holidays,
    settings,
    balancingPeriods = [],
    replacementLeaveLinks = [],
    dateScheduleOverrides = [],
    staffMonthMeta = {},
    loadedMonthKeys,
  } = params;

  const configMap = shiftConfigs.reduce(
    (acc, c) => {
      acc[c.code] = c;
      return acc;
    },
    {} as Record<ShiftCode, ShiftCodeConfig>
  );

  const periodDays = buildDateRangeDays(period.startDate, period.endDate);
  const holidaysInPeriod = getPeriodHolidays(
    period,
    holidays,
    settings.defaultOutletRegion
  );

  const balancingValidation = validateBalancingPeriods(balancingPeriods);
  const paidLeaveOtMode = resolvePaidLeaveOtTreatment(settings);
  const unpaidLeaveOtMode = resolveUnpaidLeaveOtTreatment(settings);
  const overnightPolicy = resolveOvernightPhPolicy(settings);
  const overnightBreakAllocation = resolveOvernightBreakAllocation(settings);

  const loadedMonthsSet = loadedMonthKeys ? new Set(loadedMonthKeys) : null;
  const includedStaff = staffList.filter((s) =>
    shouldIncludeStaffInPeriod(s, period)
  );

  const rows: StaffPeriodReportRow[] = includedStaff.map((staff) => {
    const staffRow = schedulesByStaffAndIso[staff.id] ?? {};
    const meta = staffMonthMeta[staff.id];
    const staffLinks = replacementLeaveLinks.filter((l) => l.staffId === staff.id);
    const staffBalancing = balancingPeriods.filter((bp) =>
      bp.staffIds.includes(staff.id)
    );
    const validStaffBalancing = staffBalancing.filter(
      (bp) => !(balancingValidation.errorsById[bp.id]?.length)
    );

    const warnings = new Set<string>();
    const missingConfigReasons = new Set<string>();
    const provisionalReasons = new Set<string>();
    const criticalBlockers = new Set<string>();

    // Record any invalid/overlapping balancing exceptions affecting this staff member
    for (const bp of staffBalancing) {
      const bpErrors = balancingValidation.errorsById[bp.id];
      if (bpErrors && bpErrors.length > 0) {
        bpErrors.forEach((err) => {
          warnings.add(err);
          criticalBlockers.add(err);
        });
      }
    }

    // Determine complete evaluation window: cover period + boundary Sun–Sat weeks + intersecting VALID balancing periods
    let evalStart = getSundayOfWeek(period.startDate);
    let evalEnd = getSaturdayOfWeek(period.endDate);

    for (const bp of validStaffBalancing) {
      if (bp.endDate >= period.startDate && bp.startDate <= period.endDate) {
        if (bp.startDate < evalStart) evalStart = bp.startDate;
        if (bp.endDate > evalEnd) evalEnd = bp.endDate;
      }
    }

    const evalDays = buildDateRangeDays(evalStart, evalEnd);

    // --- RL Balances strictly as of period.endDate (opening + earned - taken = closing) ---
    // Earned: all applicable rest-day public holidays on or before period.endDate where staff is employed
    const earnedHolidayIds = new Set<string>();
    const earnedHolidayById = new Map<string, PublicHoliday>();
    let rlOpeningEarnedCount = 0;
    let rlOpeningTakenCount = 0;
    let rlEarnedInPeriodCount = 0;
    let rlTakenInPeriodCount = 0;

    for (const hol of holidays) {
      if (!isValidIsoDate(hol.date)) continue;
      // Future entitlements strictly excluded as of period.endDate
      if (hol.date > period.endDate) continue;

      const matched = findApplicableHoliday(
        hol.date,
        [hol],
        staff.outletRegion,
        settings.defaultOutletRegion
      );
      if (!matched) continue;
      if (!isStaffEmployedOnDate(staff, hol.date)) continue;

      const sched = getScheduledMinutesForDate({
        staff,
        dateIso: hol.date,
        dateOverrides: dateScheduleOverrides,
      });
      if (sched.minutes === 0) {
        if (!earnedHolidayIds.has(hol.id)) {
          earnedHolidayIds.add(hol.id);
          earnedHolidayById.set(hol.id, hol);
          if (hol.date < period.startDate) {
            rlOpeningEarnedCount += 1;
          } else if (hol.date >= period.startDate && hol.date <= period.endDate) {
            rlEarnedInPeriodCount += 1;
          }
        }
      }
    }

    // Track confirmed RL consumptions strictly reconciled against saved RL entries
    const consumedHolidayIds = new Set<string>();
    const consumedHolidayDateById = new Map<string, string>();
    const sortedLinks = [...staffLinks]
      .filter((l) => Boolean(l.takenDate))
      .sort((a, b) => (a.takenDate ?? '').localeCompare(b.takenDate ?? ''));

    // Reconcile links prior to evalStart
    for (const link of sortedLinks) {
      if (!link.takenDate || link.takenDate >= evalStart) continue;
      const mKey = link.takenDate.slice(0, 7);
      const earnedHol = earnedHolidayById.get(link.holidayId);

      if (!earnedHol || earnedHol.date > period.endDate) {
        if (link.takenDate < period.startDate) {
          const msg = `Prior RL link on ${link.takenDate} references holiday ${link.holidayDate}, which is not an earned rest-day holiday as of ${period.endDate}.`;
          warnings.add(msg);
          criticalBlockers.add(msg);
        }
        continue;
      }

      if (loadedMonthsSet && !loadedMonthsSet.has(mKey)) {
        provisionalReasons.add(
          `Prior RL consumption on ${link.takenDate} cannot be reconciled because month ${mKey} is not loaded.`
        );
        continue;
      }

      const savedCode = staffRow[link.takenDate] ?? '';
      const savedCfg = savedCode ? configMap[savedCode] : undefined;
      if (!savedCode || savedCfg?.category !== 'replacement_leave') {
        warnings.add(
          `Stale prior RL link on ${link.takenDate} ignored: saved schedule cell is "${savedCode || 'empty'}", not an RL code.`
        );
        continue;
      }

      if (consumedHolidayIds.has(link.holidayId)) {
        const msg = `Duplicate prior RL claim on ${link.takenDate}: holiday ${link.holidayDate} was already claimed on ${consumedHolidayDateById.get(link.holidayId)}.`;
        warnings.add(msg);
        criticalBlockers.add(msg);
        continue;
      }

      consumedHolidayIds.add(link.holidayId);
      consumedHolidayDateById.set(link.holidayId, link.takenDate);
      if (link.takenDate < period.startDate) {
        rlOpeningTakenCount += 1;
      }
    }

    // Evaluate each day in evalDays
    const dayEvals = new Map<string, InternalDayEval>();

    for (const d of evalDays) {
      const inPeriod = d.dateIso >= period.startDate && d.dateIso <= period.endDate;
      const employed = isStaffEmployedOnDate(staff, d.dateIso);
      const code = staffRow[d.dateIso] ?? '';
      const cfg = code ? configMap[code] : undefined;
      const holiday = findApplicableHoliday(
        d.dateIso,
        holidays,
        staff.outletRegion,
        settings.defaultOutletRegion
      );

      const schedInfo = getScheduledMinutesForDate({
        staff,
        dateIso: d.dateIso,
        dateOverrides: dateScheduleOverrides,
      });

      const dayWarnings: string[] = [];
      const dayMissing: string[] = [];

      if (!employed) {
        dayEvals.set(d.dateIso, {
          dateIso: d.dateIso,
          weekdayShort: d.weekdayShort,
          employed: false,
          inPeriod,
          code,
          category: cfg?.category ?? null,
          holiday,
          scheduledMinutes: 0,
          actualMinutes: 0,
          paidLeaveMinutes: 0,
          phOffCreditMinutes: 0,
          unpaidMinutes: 0,
          isPhWork: false,
          nonPhWorkedMinutes: 0,
          phWorkSlotOffsetMinutes: 0,
          phWorkWithin: 0,
          phWorkAbove: 0,
          ordinaryMinutes: 0,
          normalOtMinutes: 0,
          warnings: dayWarnings,
          missingConfigReasons: dayMissing,
        });
        continue;
      }

      // Check incomplete boundary-week data
      if (!inPeriod) {
        const mKey = d.dateIso.slice(0, 7);
        if (loadedMonthsSet && !loadedMonthsSet.has(mKey)) {
          provisionalReasons.add(
            `Boundary-week month ${mKey} is not loaded (${d.dateIso}).`
          );
        } else if (!code) {
          provisionalReasons.add(
            `Boundary-week date ${d.dateIso} has no assigned shift code.`
          );
        }
      }

      let actualMinutes: number | null = 0;
      let paidLeaveMinutes: number | null = 0;
      let phOffCreditMinutes: number | null = 0;
      let unpaidMinutes: number | null = 0;
      let isPhWork = false;
      let nonPhWorkedMinutes: number | null = 0;
      let phWorkSlotOffsetMinutes = 0;
      let phWorkWithin = 0;
      let phWorkAbove = 0;
      let rlEarnedHolidayId: string | undefined;
      let rlTakenHolidayId: string | undefined;
      let rlStatus: InternalDayEval['rlStatus'];

      // Rest day falling on an applicable public holiday earns RL entitlement (already counted above)
      if (holiday && schedInfo.minutes === 0 && earnedHolidayIds.has(holiday.id)) {
        rlEarnedHolidayId = holiday.id;
        rlStatus = 'earned';
      }

      if (!code) {
        if (inPeriod && schedInfo.minutes === null) {
          dayMissing.push(`No weekday schedule template for ${d.dateIso}.`);
        }
      } else if (!cfg || !cfg.category) {
        actualMinutes = null;
        paidLeaveMinutes = null;
        phOffCreditMinutes = null;
        unpaidMinutes = null;
        nonPhWorkedMinutes = null;
        dayMissing.push(
          `Shift code "${code}" on ${d.dateIso} needs configuration (assign category & hours).`
        );
      } else if (cfg.category === 'public_holiday_off') {
        if (!holiday) {
          // Finding #2: NEVER silently grant PH-off credit for an unregistered holiday!
          phOffCreditMinutes = null;
          const unresolvedMsg = `Unresolved PH code "${code}" on ${d.dateIso}: date is missing from the public holiday calendar. Register the holiday or correct the code before approval.`;
          dayWarnings.push(unresolvedMsg);
          dayMissing.push(unresolvedMsg);
        } else if (schedInfo.minutes === null) {
          phOffCreditMinutes = null;
          dayMissing.push(
            `PH off "${code}" on ${d.dateIso} needs a weekday schedule template (or date override).`
          );
        } else if (schedInfo.minutes === 0) {
          // PH falls on normal rest day -> 0 direct paid hours; RL entitlement recorded above
          phOffCreditMinutes = 0;
          if (!rlEarnedHolidayId) {
            rlEarnedHolidayId = holiday.id;
            rlStatus = 'earned';
          }
        } else {
          phOffCreditMinutes = schedInfo.minutes;
        }
      } else if (cfg.category === 'replacement_leave') {
        const link = sortedLinks.find((l) => l.takenDate === d.dateIso);
        if (!link) {
          paidLeaveMinutes = null;
          rlStatus = 'unlinked';
          const msg = `RL "${code}" on ${d.dateIso} is not linked to an earned rest-day holiday.`;
          dayWarnings.push(msg);
          dayMissing.push(
            `RL on ${d.dateIso} needs to be linked to an original rest-day holiday.`
          );
          if (inPeriod) criticalBlockers.add(msg);
        } else if (!earnedHolidayIds.has(link.holidayId)) {
          paidLeaveMinutes = 0;
          rlStatus = 'unlinked';
          const msg = `RL link on ${d.dateIso} references holiday ${link.holidayDate}, which is not an earned rest-day holiday for ${staff.nickName} as of ${period.endDate}.`;
          dayWarnings.push(msg);
          if (inPeriod) criticalBlockers.add(msg);
        } else if (consumedHolidayIds.has(link.holidayId)) {
          paidLeaveMinutes = 0;
          rlStatus = 'duplicate_blocked';
          const prevDate = consumedHolidayDateById.get(link.holidayId) ?? 'earlier date';
          const msg = `Duplicate RL blocked on ${d.dateIso}: holiday ${link.holidayDate} was already claimed on ${prevDate}.`;
          dayWarnings.push(msg);
          if (inPeriod) criticalBlockers.add(msg);
        } else {
          const eff = calculateEffectiveCodeMinutes({
            cfg,
            settings,
            scheduledMinutes: schedInfo.minutes,
          });
          if (eff.missingReason) {
            paidLeaveMinutes = null;
            dayMissing.push(eff.missingReason);
          } else {
            paidLeaveMinutes = eff.paidLeaveMinutes;
            consumedHolidayIds.add(link.holidayId);
            consumedHolidayDateById.set(link.holidayId, d.dateIso);
            rlTakenHolidayId = link.holidayId;
            rlStatus = 'taken';
            if (d.dateIso < period.startDate) {
              rlOpeningTakenCount += 1;
            } else if (inPeriod) {
              rlTakenInPeriodCount += 1;
            }
          }
        }
      } else {
        const eff = calculateEffectiveCodeMinutes({
          cfg,
          settings,
          scheduledMinutes: schedInfo.minutes,
        });
        if (eff.missingReason) {
          dayMissing.push(eff.missingReason);
        }
        actualMinutes = eff.actualMinutes;
        paidLeaveMinutes = eff.paidLeaveMinutes;
        unpaidMinutes = eff.unpaidMinutes;
        nonPhWorkedMinutes = cfg.category === 'working_shift' ? eff.actualMinutes : 0;

        // Standard PH-work classification (overnight split_by_actual_date handled in post-pass below)
        if (cfg.category === 'working_shift' && actualMinutes !== null) {
          const overnightSplit =
            overnightPolicy === 'split_by_actual_date'
              ? splitOvernightShiftMinutes(cfg, d.dateIso)
              : null;
          if (!overnightSplit && holiday) {
            isPhWork = true;
            nonPhWorkedMinutes = 0;
            phWorkSlotOffsetMinutes = schedInfo.minutes ?? 0;
            phWorkWithin = Math.min(actualMinutes, settings.phWorkThresholdMinutes);
            phWorkAbove = Math.max(0, actualMinutes - settings.phWorkThresholdMinutes);
          }
        }
      }

      if (inPeriod) {
        dayWarnings.forEach((w) => warnings.add(w));
        dayMissing.forEach((m) => missingConfigReasons.add(m));
      }

      dayEvals.set(d.dateIso, {
        dateIso: d.dateIso,
        weekdayShort: d.weekdayShort,
        employed: true,
        inPeriod,
        code,
        category: cfg?.category ?? null,
        holiday,
        scheduledMinutes: schedInfo.minutes,
        actualMinutes,
        paidLeaveMinutes,
        phOffCreditMinutes,
        unpaidMinutes,
        isPhWork,
        nonPhWorkedMinutes,
        phWorkSlotOffsetMinutes,
        phWorkWithin,
        phWorkAbove,
        ordinaryMinutes: 0,
        normalOtMinutes: 0,
        rlEarnedHolidayId,
        rlTakenHolidayId,
        rlStatus,
        warnings: dayWarnings,
        missingConfigReasons: dayMissing,
      });
    }

    // --- Overnight PH-boundary post-pass (Finding #8) ---
    if (overnightPolicy === 'split_by_actual_date') {
      const phMinutesAccumByDate = new Map<string, number>();
      const overnightNoteByDate = new Map<string, string[]>();

      const pushOvernightNote = (iso: string, note: string) => {
        const arr = overnightNoteByDate.get(iso) ?? [];
        arr.push(note);
        overnightNoteByDate.set(iso, arr);
      };

      for (const d of evalDays) {
        const ev = dayEvals.get(d.dateIso);
        if (!ev || !ev.employed || ev.category !== 'working_shift' || !ev.code) continue;
        const cfg = configMap[ev.code];
        if (!cfg) continue;

        const split = splitOvernightShiftMinutes(
          cfg,
          d.dateIso,
          overnightBreakAllocation
        );
        if (!split) continue;

        const startHol = findApplicableHoliday(
          split.startDateIso,
          holidays,
          staff.outletRegion,
          settings.defaultOutletRegion
        );
        const nextHol = findApplicableHoliday(
          split.nextDateIso,
          holidays,
          staff.outletRegion,
          settings.defaultOutletRegion
        );

        let nonPhPortion = 0;
        let phPortionFromThisShift = 0;

        if (startHol && split.preNetMinutes > 0) {
          phMinutesAccumByDate.set(
            split.startDateIso,
            (phMinutesAccumByDate.get(split.startDateIso) ?? 0) + split.preNetMinutes
          );
          phPortionFromThisShift += split.preNetMinutes;
        } else {
          nonPhPortion += split.preNetMinutes;
        }

        if (nextHol && split.postNetMinutes > 0) {
          phMinutesAccumByDate.set(
            split.nextDateIso,
            (phMinutesAccumByDate.get(split.nextDateIso) ?? 0) + split.postNetMinutes
          );
          phPortionFromThisShift += split.postNetMinutes;
          pushOvernightNote(
            split.nextDateIso,
            `${formatMinutesAsHours(split.postNetMinutes)} hr PH work carried from overnight shift ${cfg.code} started ${split.startDateIso}.`
          );
        } else {
          nonPhPortion += split.postNetMinutes;
        }

        // Ensure break & net hours are counted ONCE only
        ev.actualMinutes = split.totalNetMinutes;
        ev.nonPhWorkedMinutes = nonPhPortion;
        ev.phWorkSlotOffsetMinutes = Math.min(
          ev.scheduledMinutes ?? 0,
          phPortionFromThisShift
        );
        ev.isPhWork = Boolean(startHol && split.preNetMinutes > 0 && nonPhPortion === 0);

        const note = `Overnight split: ${formatMinutesAsHours(split.preNetMinutes)} hr on ${split.startDateIso} (${startHol ? 'PH' : 'non-PH'}) + ${formatMinutesAsHours(split.postNetMinutes)} hr on ${split.nextDateIso} (${nextHol ? 'PH' : 'non-PH'}); break ${formatMinutesAsHours(split.breakMinutesDeductedOnce)} hr deducted once [${split.breakAllocationLabel}: ${split.breakFromPreMinutes}m pre / ${split.breakFromPostMinutes}m post].`;
        pushOvernightNote(split.startDateIso, note);
        if (split.nextDateIso > period.endDate && ev.inPeriod && nextHol) {
          const boundaryMsg = `Overnight shift ${cfg.code} on ${split.startDateIso} spills ${formatMinutesAsHours(split.postNetMinutes)} hr into holiday ${split.nextDateIso} outside this reporting period.`;
          ev.warnings.push(boundaryMsg);
          warnings.add(boundaryMsg);
        }
      }

      // Allocate PH threshold once per actual holiday date
      for (const [phDateIso, totalPhMins] of phMinutesAccumByDate.entries()) {
        const targetEv = dayEvals.get(phDateIso);
        if (targetEv) {
          targetEv.phWorkWithin = Math.min(totalPhMins, settings.phWorkThresholdMinutes);
          targetEv.phWorkAbove = Math.max(0, totalPhMins - settings.phWorkThresholdMinutes);
        }
      }

      for (const [iso, notes] of overnightNoteByDate.entries()) {
        const targetEv = dayEvals.get(iso);
        if (targetEv) {
          targetEv.overnightNote = notes.join(' ');
        }
      }
    }

    // --- Normal Weekly OT & Approved Balancing Periods ---
    const processedDates = new Set<string>();
    let otNeedsConfig = false;

    const allocateNormalOtForBucket = (
      bucketDates: string[],
      explicitCombinedRequirement: number | null,
      bucketLabel: string
    ) => {
      const bucketEvals = bucketDates
        .map((iso) => dayEvals.get(iso))
        .filter((e): e is InternalDayEval => Boolean(e && e.employed));

      if (bucketEvals.length === 0) return;

      let baseReqMinutes: number | null = explicitCombinedRequirement;
      if (baseReqMinutes === null) {
        let sumSched = 0;
        let missingTemplate = false;
        for (const ev of bucketEvals) {
          if (ev.scheduledMinutes === null) {
            missingTemplate = true;
          } else {
            sumSched += ev.scheduledMinutes;
          }
        }
        baseReqMinutes = missingTemplate ? null : sumSched;
      }

      if (baseReqMinutes === null) {
        if (bucketEvals.some((e) => e.inPeriod)) {
          otNeedsConfig = true;
          missingConfigReasons.add(
            `Normal OT (${bucketLabel}) needs weekday schedule templates for all employed days.`
          );
        }
        return;
      }

      let phOffset = 0;
      let leaveOffset = 0;
      let anyBucketMissingHours = false;

      for (const ev of bucketEvals) {
        if (
          ev.actualMinutes === null ||
          ev.paidLeaveMinutes === null ||
          ev.phOffCreditMinutes === null ||
          ev.unpaidMinutes === null
        ) {
          anyBucketMissingHours = true;
        }
        if (ev.phWorkSlotOffsetMinutes > 0) {
          phOffset += ev.phWorkSlotOffsetMinutes;
        } else if (ev.phOffCreditMinutes !== null && ev.phOffCreditMinutes > 0) {
          phOffset += ev.phOffCreditMinutes;
        }

        // Finding #1: Separate paid-leave and unpaid-leave OT threshold settings!
        if (paidLeaveOtMode === 'reduces_requirement') {
          leaveOffset += ev.paidLeaveMinutes ?? 0;
        }
        if (unpaidLeaveOtMode === 'reduces_requirement') {
          leaveOffset += ev.unpaidMinutes ?? 0;
        }
      }

      if (anyBucketMissingHours && bucketEvals.some((e) => e.inPeriod)) {
        otNeedsConfig = true;
      }

      const remainingReq = Math.max(0, baseReqMinutes - phOffset - leaveOffset);
      let cumulativeNonPhWorked = 0;

      for (const ev of bucketEvals) {
        const worked = ev.nonPhWorkedMinutes;
        if (worked === null || worked === 0) {
          continue;
        }
        const before = cumulativeNonPhWorked;
        cumulativeNonPhWorked += worked;

        if (cumulativeNonPhWorked <= remainingReq) {
          ev.ordinaryMinutes = worked;
          ev.normalOtMinutes = 0;
        } else if (before >= remainingReq) {
          ev.ordinaryMinutes = 0;
          ev.normalOtMinutes = worked;
        } else {
          const ordinaryPart = remainingReq - before;
          ev.ordinaryMinutes = ordinaryPart;
          ev.normalOtMinutes = worked - ordinaryPart;
        }
      }
    };

    // First process VALID approved balancing periods intersecting the reporting period (no silent truncation!)
    for (const bp of validStaffBalancing) {
      if (bp.endDate < period.startDate || bp.startDate > period.endDate) {
        continue;
      }
      const bpDays = buildDateRangeDays(bp.startDate, bp.endDate);
      const dates = bpDays.map((day) => {
        processedDates.add(day.dateIso);
        return day.dateIso;
      });
      allocateNormalOtForBucket(
        dates,
        Math.round(bp.combinedReferenceMinutes),
        `Balancing ${bp.startDate}..${bp.endDate}`
      );
    }

    // Then process remaining Sun–Sat partial/full weeks intersecting the reporting period
    const weekStarts = new Set<string>();
    for (const d of periodDays) {
      weekStarts.add(getSundayOfWeek(d.dateIso));
    }

    for (const wkStart of Array.from(weekStarts).sort()) {
      const wkDates: string[] = [];
      for (let i = 0; i < 7; i++) {
        const iso = addDaysIso(wkStart, i);
        if (!processedDates.has(iso)) {
          wkDates.push(iso);
          processedDates.add(iso);
        }
      }
      if (wkDates.length > 0) {
        allocateNormalOtForBucket(
          wkDates,
          null,
          `Week ${wkStart}..${addDaysIso(wkStart, 6)}`
        );
      }
    }

    // --- Reference Hours (period only) ---
    let employedDays = 0;
    let assignedDays = 0;
    const codeCounts: Partial<Record<ShiftCode, number>> = {};

    let templateRefSum = 0;
    let missingRefTemplate = false;
    const seenTemplateIds = new Set<string>();

    for (const d of periodDays) {
      const ev = dayEvals.get(d.dateIso);
      if (!ev || !ev.employed) continue;
      employedDays += 1;
      if (ev.code) {
        assignedDays += 1;
        codeCounts[ev.code] = (codeCounts[ev.code] ?? 0) + 1;
      }

      const tpl = getEffectiveTemplateForDate(staff, d.dateIso);
      if (tpl && !seenTemplateIds.has(tpl.id)) {
        seenTemplateIds.add(tpl.id);
        const numericWeekly = getStaffNumericWeeklyHours(staff);
        const validation = validateWeekdayTemplate(tpl, numericWeekly);
        if (!validation.valid && validation.reason) {
          const msg = `Template (${tpl.effectiveFrom}): ${validation.reason}`;
          warnings.add(msg);
          criticalBlockers.add(msg);
        }
      }

      if (ev.scheduledMinutes === null) {
        missingRefTemplate = true;
      } else {
        templateRefSum += ev.scheduledMinutes;
      }
    }

    let calculatedReferenceMinutes: number | null = null;
    if (settings.referenceHoursMethod === 'weekday_template') {
      if (employedDays === 0) {
        calculatedReferenceMinutes = 0;
      } else if (missingRefTemplate) {
        calculatedReferenceMinutes = null;
        missingConfigReasons.add(
          `Reference hours need a Sunday–Saturday schedule template effective for ${period.startDate}.`
        );
      } else {
        calculatedReferenceMinutes = templateRefSum;
      }
    } else {
      const weeklyHrs = getStaffNumericWeeklyHours(staff);
      if (employedDays === 0) {
        calculatedReferenceMinutes = 0;
      } else if (weeklyHrs === null) {
        calculatedReferenceMinutes = null;
        missingConfigReasons.add(
          `Reference hours (average calendar-day basis) need numeric weekly hours.`
        );
      } else {
        calculatedReferenceMinutes = Math.round(
          (hoursToMinutes(weeklyHrs) * employedDays) / 7
        );
      }
    }

    const activeOverride =
      meta?.referenceOverride &&
      meta.referenceOverride.periodKey === period.periodKey
        ? meta.referenceOverride
        : null;
    const effectiveReferenceMinutes = activeOverride
      ? Math.round(activeOverride.overrideMinutes)
      : calculatedReferenceMinutes;

    // --- Sum period daily totals ---
    let actualSum = 0;
    let actualMissing = false;
    let paidLeaveSum = 0;
    let paidLeaveMissing = false;
    let phOffSum = 0;
    let phOffMissing = false;
    let unpaidSum = 0;
    let unpaidMissing = false;
    let ulOccurrences = 0;
    let ordinarySum = 0;
    let normalOtSum = 0;
    let phWithinSum = 0;
    let phAboveSum = 0;

    const dailyBreakdown: DailyCalculationRow[] = [];

    for (const d of periodDays) {
      const ev = dayEvals.get(d.dateIso)!;
      if (ev.employed) {
        if (ev.actualMinutes === null) actualMissing = true;
        else actualSum += ev.actualMinutes;

        if (ev.paidLeaveMinutes === null) paidLeaveMissing = true;
        else paidLeaveSum += ev.paidLeaveMinutes;

        if (ev.phOffCreditMinutes === null) phOffMissing = true;
        else phOffSum += ev.phOffCreditMinutes;

        if (ev.unpaidMinutes === null) unpaidMissing = true;
        else unpaidSum += ev.unpaidMinutes;

        if (ev.category === 'unpaid_leave') {
          ulOccurrences += 1;
        }

        ordinarySum += ev.ordinaryMinutes;
        normalOtSum += ev.normalOtMinutes;
        phWithinSum += ev.phWorkWithin;
        phAboveSum += ev.phWorkAbove;
      }

      let otClassification: DailyCalculationRow['otClassification'] = 'unassigned';
      if (!ev.employed) otClassification = 'rest_or_na';
      else if (!ev.code) otClassification = 'unassigned';
      else if (
        ev.missingConfigReasons.length > 0 &&
        (ev.actualMinutes === null ||
          ev.paidLeaveMinutes === null ||
          ev.phOffCreditMinutes === null)
      ) {
        otClassification = 'needs_configuration';
      } else if (ev.phWorkWithin > 0 || ev.phWorkAbove > 0 || ev.isPhWork) {
        if (ev.phWorkAbove > 0 && ev.phWorkWithin > 0) otClassification = 'ph_work_split';
        else if (ev.phWorkAbove > 0) otClassification = 'ph_work_x3';
        else otClassification = 'ph_work_x2';
      } else if (ev.category === 'working_shift') {
        otClassification = ev.normalOtMinutes > 0 ? 'normal_ot' : 'ordinary';
      } else if (ev.category === 'paid_leave' || ev.category === 'replacement_leave') {
        otClassification = 'leave';
      } else if (ev.category === 'public_holiday_off') {
        otClassification = 'ph_off';
      } else if (ev.category === 'unpaid_leave') {
        otClassification = 'unpaid_leave';
      } else {
        otClassification = 'rest_or_na';
      }

      dailyBreakdown.push({
        dateIso: ev.dateIso,
        weekdayShort: ev.weekdayShort,
        employed: ev.employed,
        code: ev.code,
        category: ev.category,
        holiday: ev.holiday,
        scheduledMinutes: ev.scheduledMinutes,
        actualMinutes: ev.actualMinutes,
        paidLeaveMinutes: ev.paidLeaveMinutes,
        phOffCreditMinutes: ev.phOffCreditMinutes,
        unpaidMinutes: ev.unpaidMinutes,
        ordinaryMinutes: ev.ordinaryMinutes,
        normalOtMinutes: ev.normalOtMinutes,
        phWithinMinutes: ev.phWorkWithin,
        phAboveMinutes: ev.phWorkAbove,
        otClassification,
        rlEarnedHolidayId: ev.rlEarnedHolidayId,
        rlTakenHolidayId: ev.rlTakenHolidayId,
        rlStatus: ev.rlStatus,
        overnightNote: ev.overnightNote,
        warnings: ev.warnings,
        missingConfigReasons: ev.missingConfigReasons,
        inPeriod: true,
      });
    }

    const actualMinutes = actualMissing ? null : actualSum;
    const paidLeaveMinutes = paidLeaveMissing ? null : paidLeaveSum;
    const phOffCreditMinutes = phOffMissing ? null : phOffSum;
    const ulMinutes = unpaidMissing ? null : unpaidSum;

    // Total Paid Hours = Actual + Paid Leave + PH-off credit (OT multipliers NEVER inflate this!)
    const totalPaidMinutes =
      actualMinutes !== null &&
      paidLeaveMinutes !== null &&
      phOffCreditMinutes !== null
        ? actualMinutes + paidLeaveMinutes + phOffCreditMinutes
        : null;

    const varianceMinutes =
      totalPaidMinutes !== null && effectiveReferenceMinutes !== null
        ? totalPaidMinutes - effectiveReferenceMinutes
        : null;

    const varianceExplanation =
      varianceMinutes !== null
        ? buildVarianceExplanation(varianceMinutes, ulMinutes ?? 0)
        : 'Needs configuration';

    const normalOtMinutes = otNeedsConfig ? null : normalOtSum;
    const phWithinMinutes = actualMissing ? null : phWithinSum;
    const phAboveMinutes = actualMissing ? null : phAboveSum;

    const rlOpeningCount = rlOpeningEarnedCount - rlOpeningTakenCount;
    const rlClosingCount = rlOpeningCount + rlEarnedInPeriodCount - rlTakenInPeriodCount;
    const rlBalanceCount = rlClosingCount;

    const latenessMinutes =
      typeof meta?.latenessMinutes === 'number' && meta.latenessMinutes >= 0
        ? Math.round(meta.latenessMinutes)
        : 0;

    // Optional monetary estimates (strictly separate from hour calculations!)
    let monetaryEstimate: StaffMonetaryEstimate | null = null;
    if (
      settings.monetaryEstimatesEnabled &&
      typeof staff.basicMonthlySalary === 'number' &&
      staff.basicMonthlySalary > 0 &&
      settings.hourlyRateDivisorDays > 0 &&
      settings.hourlyRateDivisorHours > 0
    ) {
      const hourlyRate =
        staff.basicMonthlySalary /
        settings.hourlyRateDivisorDays /
        settings.hourlyRateDivisorHours;
      const normalOtAdditional =
        ((normalOtMinutes ?? 0) / 60) * hourlyRate * settings.normalOtMultiplier;
      const phWithinAdditional =
        ((phWithinMinutes ?? 0) / 60) * hourlyRate * settings.phMultiplierWithin;
      const phAboveAdditional =
        ((phAboveMinutes ?? 0) / 60) * hourlyRate * settings.phMultiplierAbove;

      monetaryEstimate = {
        hourlyRate,
        basicMonthlySalary: staff.basicMonthlySalary,
        divisorDays: settings.hourlyRateDivisorDays,
        divisorHours: settings.hourlyRateDivisorHours,
        normalOtAdditional,
        phWithinAdditional,
        phAboveAdditional,
        totalAdditionalPayment:
          normalOtAdditional + phWithinAdditional + phAboveAdditional,
        label: 'Additional payment (excludes basic salary)',
      };
    }

    const isProvisional = provisionalReasons.size > 0;
    const status: StaffPeriodReportRow['status'] =
      missingConfigReasons.size > 0
        ? 'needs_configuration'
        : isProvisional
        ? 'provisional'
        : 'ok';

    // Finding #3: Aggregate ALL blocking reasons preventing normal final approval
    const approvalBlockerSet = new Set<string>([
      ...missingConfigReasons,
      ...provisionalReasons,
      ...criticalBlockers,
    ]);
    const approvalBlockers = Array.from(approvalBlockerSet);
    const approvalBlocked = approvalBlockers.length > 0;

    return {
      staff,
      period,
      employedDays,
      assignedDays,
      codeCounts,
      referenceMethod: settings.referenceHoursMethod,
      calculatedReferenceMinutes,
      referenceMinutes: effectiveReferenceMinutes,
      referenceOverridden: Boolean(activeOverride),
      overrideDetails: activeOverride,
      actualMinutes,
      paidLeaveMinutes,
      phOffCreditMinutes,
      totalPaidMinutes,
      varianceMinutes,
      varianceExplanation,
      ulOccurrences,
      ulMinutes,
      ordinaryMinutes: ordinarySum,
      normalOtMinutes,
      phWithinMinutes,
      phAboveMinutes,
      rlOpeningCount,
      rlEarnedCount: rlEarnedInPeriodCount,
      rlTakenCount: rlTakenInPeriodCount,
      rlClosingCount,
      rlBalanceCount,
      latenessMinutes,
      status,
      isProvisional,
      provisionalReasons: Array.from(provisionalReasons),
      warnings: Array.from(warnings),
      missingConfigReasons: Array.from(missingConfigReasons),
      approvalBlocked,
      approvalBlockers,
      dailyBreakdown,
      monetaryEstimate,
    };
  });

  const totalUlOccurrences = rows.reduce((acc, r) => acc + r.ulOccurrences, 0);

  return {
    period,
    holidaysInPeriod,
    holidayCount: holidaysInPeriod.length,
    rows,
    totalUlOccurrences,
    balancingValidation,
  };
}

export function buildApprovedSnapshotSummary(params: {
  row: StaffPeriodReportRow;
  configVersion: number;
  rulesEffectiveFrom: string;
  approvedByEmail: string;
  approvedAt: string;
  settings?: CalculationSettings;
  approvalOverride?: ApprovalOverrideRecord | null;
}): PeriodReportSnapshotSummary {
  const {
    row,
    configVersion,
    rulesEffectiveFrom,
    approvedByEmail,
    approvedAt,
    settings,
    approvalOverride,
  } = params;

  const dailyBreakdownSnapshot: CompactSnapshotDay[] = row.dailyBreakdown.map(
    (d) => ({
      d: d.dateIso,
      c: d.code,
      a: d.actualMinutes,
      l: d.paidLeaveMinutes,
      p: d.phOffCreditMinutes,
      u: d.unpaidMinutes,
      o: d.ordinaryMinutes,
      n: d.normalOtMinutes,
      w: d.phWithinMinutes,
      x: d.phAboveMinutes,
      ...(d.rlStatus ? { r: d.rlStatus } : {}),
    })
  );

  return {
    periodKey: row.period.periodKey,
    periodLabel: row.period.label,
    startDate: row.period.startDate,
    endDate: row.period.endDate,
    referenceMethod: row.referenceMethod,
    referenceMinutes: row.referenceMinutes,
    calculatedReferenceMinutes: row.calculatedReferenceMinutes,
    referenceOverridden: row.referenceOverridden,
    actualMinutes: row.actualMinutes,
    paidLeaveMinutes: row.paidLeaveMinutes,
    phOffCreditMinutes: row.phOffCreditMinutes,
    totalPaidMinutes: row.totalPaidMinutes,
    varianceMinutes: row.varianceMinutes,
    varianceExplanation: row.varianceExplanation,
    ulOccurrences: row.ulOccurrences,
    ulMinutes: row.ulMinutes,
    normalOtMinutes: row.normalOtMinutes,
    phWithinMinutes: row.phWithinMinutes,
    phAboveMinutes: row.phAboveMinutes,
    rlOpeningCount: row.rlOpeningCount,
    rlEarnedCount: row.rlEarnedCount,
    rlTakenCount: row.rlTakenCount,
    rlClosingCount: row.rlClosingCount,
    rlBalanceCount: row.rlBalanceCount,
    latenessMinutes: row.latenessMinutes,
    status: row.status,
    configVersion,
    rulesEffectiveFrom,
    approvedAt,
    approvedByEmail,
    ...(settings ? { settingsSnapshot: { ...settings } } : {}),
    basicMonthlySalarySnapshot:
      typeof row.staff.basicMonthlySalary === 'number'
        ? row.staff.basicMonthlySalary
        : null,
    monetaryEstimateSnapshot: row.monetaryEstimate
      ? { ...row.monetaryEstimate }
      : null,
    dailyBreakdownSnapshot,
    ...(approvalOverride ? { approvalOverride: { ...approvalOverride } } : {}),
  };
}

/**
 * Returns exact human-readable reasons why a live row has drifted from its frozen approval snapshot.
 * Detects period changes, totals, RL balances, salary, multipliers/settings, monetary estimates,
 * AND individual date/code changes even when period totals stay identical!
 */
export function getSnapshotDriftReasons(
  snapshot: PeriodReportSnapshotSummary,
  currentRow: StaffPeriodReportRow,
  currentSettings?: CalculationSettings
): string[] {
  const reasons: string[] = [];

  if (
    snapshot.periodKey !== currentRow.period.periodKey ||
    snapshot.startDate !== currentRow.period.startDate ||
    snapshot.endDate !== currentRow.period.endDate ||
    snapshot.periodLabel !== currentRow.period.label
  ) {
    reasons.push(
      `Reporting period changed (${snapshot.startDate}..${snapshot.endDate} -> ${currentRow.period.startDate}..${currentRow.period.endDate}).`
    );
  }

  const checkMin = (label: string, a: number | null, b: number | null) => {
    if (a !== b) {
      reasons.push(
        `${label} changed (${formatHoursOrStatus(a)} -> ${formatHoursOrStatus(b)}).`
      );
    }
  };

  checkMin('Reference hours', snapshot.referenceMinutes, currentRow.referenceMinutes);
  checkMin('Actual hours', snapshot.actualMinutes, currentRow.actualMinutes);
  checkMin('Paid leave hours', snapshot.paidLeaveMinutes, currentRow.paidLeaveMinutes);
  checkMin('PH off credit', snapshot.phOffCreditMinutes, currentRow.phOffCreditMinutes);
  checkMin('Total paid hours', snapshot.totalPaidMinutes, currentRow.totalPaidMinutes);
  checkMin('Variance', snapshot.varianceMinutes, currentRow.varianceMinutes);
  checkMin('UL hours', snapshot.ulMinutes, currentRow.ulMinutes);
  checkMin('Normal OT', snapshot.normalOtMinutes, currentRow.normalOtMinutes);
  checkMin('PH x2 hours', snapshot.phWithinMinutes, currentRow.phWithinMinutes);
  checkMin('PH x3 hours', snapshot.phAboveMinutes, currentRow.phAboveMinutes);

  if (snapshot.ulOccurrences !== currentRow.ulOccurrences) {
    reasons.push(
      `UL occurrences changed (${snapshot.ulOccurrences} -> ${currentRow.ulOccurrences}).`
    );
  }
  if (snapshot.latenessMinutes !== currentRow.latenessMinutes) {
    reasons.push(
      `Lateness changed (${snapshot.latenessMinutes}m -> ${currentRow.latenessMinutes}m).`
    );
  }

  // RL balances
  if (
    (snapshot.rlOpeningCount !== undefined &&
      snapshot.rlOpeningCount !== currentRow.rlOpeningCount) ||
    snapshot.rlEarnedCount !== currentRow.rlEarnedCount ||
    snapshot.rlTakenCount !== currentRow.rlTakenCount ||
    (snapshot.rlClosingCount !== undefined &&
      snapshot.rlClosingCount !== currentRow.rlClosingCount) ||
    snapshot.rlBalanceCount !== currentRow.rlBalanceCount
  ) {
    reasons.push(
      `RL balance changed (Open/Earn/Take/Close: ${snapshot.rlOpeningCount ?? '?'}/${snapshot.rlEarnedCount}/${snapshot.rlTakenCount}/${snapshot.rlClosingCount ?? snapshot.rlBalanceCount} -> ${currentRow.rlOpeningCount}/${currentRow.rlEarnedCount}/${currentRow.rlTakenCount}/${currentRow.rlClosingCount}).`
    );
  }

  // Salary change
  const currentSalary =
    typeof currentRow.staff.basicMonthlySalary === 'number'
      ? currentRow.staff.basicMonthlySalary
      : null;
  if (
    snapshot.basicMonthlySalarySnapshot !== undefined &&
    snapshot.basicMonthlySalarySnapshot !== currentSalary
  ) {
    reasons.push(
      `Basic monthly salary changed (${snapshot.basicMonthlySalarySnapshot ?? 'unset'} -> ${currentSalary ?? 'unset'}).`
    );
  }

  // Settings / multipliers drift
  if (snapshot.settingsSnapshot && currentSettings) {
    const s = snapshot.settingsSnapshot;
    const c = currentSettings;
    if (
      s.normalOtMultiplier !== c.normalOtMultiplier ||
      s.phMultiplierWithin !== c.phMultiplierWithin ||
      s.phMultiplierAbove !== c.phMultiplierAbove ||
      s.phWorkThresholdMinutes !== c.phWorkThresholdMinutes
    ) {
      reasons.push('OT/PH multipliers or PH threshold changed.');
    }
    if (
      s.referenceHoursMethod !== c.referenceHoursMethod ||
      s.leaveCreditSource !== c.leaveCreditSource ||
      resolvePaidLeaveOtTreatment(s) !== resolvePaidLeaveOtTreatment(c) ||
      resolveUnpaidLeaveOtTreatment(s) !== resolveUnpaidLeaveOtTreatment(c) ||
      resolveOvernightPhPolicy(s) !== resolveOvernightPhPolicy(c) ||
      resolveOvernightBreakAllocation(s) !== resolveOvernightBreakAllocation(c) ||
      s.defaultOutletRegion !== c.defaultOutletRegion ||
      s.monetaryEstimatesEnabled !== c.monetaryEstimatesEnabled ||
      s.hourlyRateDivisorDays !== c.hourlyRateDivisorDays ||
      s.hourlyRateDivisorHours !== c.hourlyRateDivisorHours
    ) {
      reasons.push('Calculation settings changed since approval.');
    }
  }

  // Monetary estimate drift
  if (snapshot.monetaryEstimateSnapshot !== undefined) {
    const prevPay = snapshot.monetaryEstimateSnapshot?.totalAdditionalPayment ?? null;
    const currPay = currentRow.monetaryEstimate?.totalAdditionalPayment ?? null;
    if (
      prevPay === null && currPay !== null ||
      prevPay !== null && currPay === null ||
      (prevPay !== null && currPay !== null && Math.abs(prevPay - currPay) > 0.005)
    ) {
      reasons.push('Monetary estimate changed since approval.');
    }
  }

  // Daily breakdown comparison (detects swapped dates/codes even when totals stay identical!)
  if (snapshot.dailyBreakdownSnapshot) {
    const snapDays = snapshot.dailyBreakdownSnapshot;
    const currDays = currentRow.dailyBreakdown;
    if (snapDays.length !== currDays.length) {
      reasons.push(
        `Daily breakdown length changed (${snapDays.length} -> ${currDays.length} days).`
      );
    } else {
      const changedDates: string[] = [];
      for (let i = 0; i < snapDays.length; i++) {
        const sd = snapDays[i];
        const cd = currDays[i];
        if (
          sd.d !== cd.dateIso ||
          sd.c !== cd.code ||
          sd.a !== cd.actualMinutes ||
          sd.l !== cd.paidLeaveMinutes ||
          sd.p !== cd.phOffCreditMinutes ||
          sd.u !== cd.unpaidMinutes ||
          sd.o !== cd.ordinaryMinutes ||
          sd.n !== cd.normalOtMinutes ||
          sd.w !== cd.phWithinMinutes ||
          sd.x !== cd.phAboveMinutes ||
          (sd.r ?? '') !== (cd.rlStatus ?? '')
        ) {
          changedDates.push(cd.dateIso);
        }
      }
      if (changedDates.length > 0) {
        const preview = changedDates.slice(0, 4).join(', ');
        reasons.push(
          `Daily entries changed on ${changedDates.length} date(s): ${preview}${changedDates.length > 4 ? '…' : ''}.`
        );
      }
    }
  }

  return reasons;
}

export function hasSnapshotDrifted(
  snapshot: PeriodReportSnapshotSummary,
  currentRow: StaffPeriodReportRow,
  currentSettings?: CalculationSettings
): boolean {
  return getSnapshotDriftReasons(snapshot, currentRow, currentSettings).length > 0;
}

/**
 * Generates RFC-4180 CSV directly from the shared calculation engine output so
 * exports always match the timetable and monthly report.
 */
export function exportReportCsv(result: PeriodCalculationResult): string {
  const anyMonetary = result.rows.some((r) => r.monetaryEstimate !== null);
  const headers = [
    'Period',
    'Start Date',
    'End Date',
    'Reference Method',
    'Row',
    'Staff Code',
    'Nickname',
    'Position',
    'Outlet/Region',
    'Weekly Hr',
    'Employed Days',
    'Reference Hours',
    'Calculated Reference Hours',
    'Reference Overridden',
    'Actual Net Worked Hours',
    'Paid Leave Hours',
    'PH Off Credit Hours',
    'Total Paid Hours',
    'Variance Hours',
    'Variance Explanation',
    'UL Occurrences',
    'UL Hours',
    'Normal OT Hours',
    'PH x2 Hours',
    'PH x3 Hours',
    'RL Opening',
    'RL Earned',
    'RL Taken',
    'RL Closing',
    'Manual Lateness (mins)',
    'Status',
    'Approval Blocked',
    'Approval Blockers',
    ...(anyMonetary
      ? [
          'Hourly Rate (Basic/26/8)',
          'Normal OT Additional Pay',
          'PH x2 Additional Pay',
          'PH x3 Additional Pay',
          'Total Additional Pay (excl. basic)',
        ]
      : []),
  ];

  const fmt = (mins: number | null) =>
    mins === null ? 'Needs configuration' : formatMinutesAsHours(mins);

  const lines = result.rows.map((r) => {
    const base = [
      result.period.label,
      result.period.startDate,
      result.period.endDate,
      r.referenceMethod === 'weekday_template'
        ? 'Weekday template'
        : 'Average calendar-day basis',
      r.staff.rowNum,
      r.staff.staffCode,
      r.staff.nickName,
      r.staff.position,
      r.staff.outletRegion ?? 'All',
      String(getStaffNumericWeeklyHours(r.staff) ?? r.staff.weeklyHours),
      String(r.employedDays),
      fmt(r.referenceMinutes),
      fmt(r.calculatedReferenceMinutes),
      r.referenceOverridden ? 'Yes' : 'No',
      fmt(r.actualMinutes),
      fmt(r.paidLeaveMinutes),
      fmt(r.phOffCreditMinutes),
      fmt(r.totalPaidMinutes),
      fmt(r.varianceMinutes),
      r.varianceExplanation,
      String(r.ulOccurrences),
      fmt(r.ulMinutes),
      fmt(r.normalOtMinutes),
      fmt(r.phWithinMinutes),
      fmt(r.phAboveMinutes),
      String(r.rlOpeningCount),
      String(r.rlEarnedCount),
      String(r.rlTakenCount),
      String(r.rlClosingCount),
      String(r.latenessMinutes),
      r.status,
      r.approvalBlocked ? 'Yes' : 'No',
      r.approvalBlockers.join(' | '),
    ];

    if (anyMonetary) {
      if (r.monetaryEstimate) {
        base.push(
          r.monetaryEstimate.hourlyRate.toFixed(2),
          r.monetaryEstimate.normalOtAdditional.toFixed(2),
          r.monetaryEstimate.phWithinAdditional.toFixed(2),
          r.monetaryEstimate.phAboveAdditional.toFixed(2),
          r.monetaryEstimate.totalAdditionalPayment.toFixed(2)
        );
      } else {
        base.push('', '', '', '', '');
      }
    }

    return base;
  });

  const escapeCsv = (val: string) =>
    `"${String(val).replace(/"/g, '""')}"`;

  return [headers, ...lines]
    .map((row) => row.map(escapeCsv).join(','))
    .join('\n');
}
