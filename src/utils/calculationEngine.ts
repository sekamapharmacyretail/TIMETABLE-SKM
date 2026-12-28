import {
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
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
  WeekdayKey,
  WeekdayScheduleTemplate,
} from '../types/timetable';
import {
  addDaysIso,
  buildDateRangeDays,
  getSaturdayOfWeek,
  getSundayOfWeek,
  getWeekdayKey,
  WEEKDAY_KEYS,
} from './dateHelpers';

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
  rlEarnedCount: number;
  rlTakenCount: number;
  rlBalanceCount: number;
  latenessMinutes: number;
  status: 'ok' | 'needs_configuration' | 'provisional';
  isProvisional: boolean;
  provisionalReasons: string[];
  warnings: string[];
  missingConfigReasons: string[];
  dailyBreakdown: DailyCalculationRow[];
  monetaryEstimate: StaffMonetaryEstimate | null;
}

export interface PeriodCalculationResult {
  period: ReportingPeriod;
  holidaysInPeriod: PublicHoliday[];
  holidayCount: number;
  rows: StaffPeriodReportRow[];
  totalUlOccurrences: number;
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
  phWorkWithin: number;
  phWorkAbove: number;
  ordinaryMinutes: number;
  normalOtMinutes: number;
  rlEarnedHolidayId?: string;
  rlTakenHolidayId?: string;
  rlStatus?: 'earned' | 'taken' | 'duplicate_blocked' | 'unlinked';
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

    const warnings = new Set<string>();
    const missingConfigReasons = new Set<string>();
    const provisionalReasons = new Set<string>();

    // Determine complete evaluation window: cover period + boundary Sun–Sat weeks + intersecting balancing periods
    let evalStart = getSundayOfWeek(period.startDate);
    let evalEnd = getSaturdayOfWeek(period.endDate);

    for (const bp of staffBalancing) {
      if (bp.endDate >= period.startDate && bp.startDate <= period.endDate) {
        if (bp.startDate < evalStart) evalStart = bp.startDate;
        if (bp.endDate > evalEnd) evalEnd = bp.endDate;
      }
    }

    const evalDays = buildDateRangeDays(evalStart, evalEnd);

    // Track earned rest-day PH entitlements (both inside eval window and historic referenced links)
    const earnedHolidayIds = new Set<string>();
    const earnedHolidayById = new Map<string, PublicHoliday>();
    const consumedHolidayIds = new Set<string>();
    let rlEarnedInPeriodCount = 0;
    let rlTakenInPeriodCount = 0;

    // Pre-mark prior earned rest-day holidays referenced by links (for cross-month RL taken)
    for (const link of staffLinks) {
      if (link.holidayId && link.holidayDate) {
        const hol = holidays.find((h) => h.id === link.holidayId);
        if (hol) {
          const sched = getScheduledMinutesForDate({
            staff,
            dateIso: hol.date,
            dateOverrides: dateScheduleOverrides,
          });
          if (sched.minutes === 0) {
            earnedHolidayIds.add(hol.id);
            earnedHolidayById.set(hol.id, hol);
          }
        }
      }
    }

    // Track prior consumptions OUTSIDE current eval window to prevent duplicate RL across months
    const sortedLinks = [...staffLinks]
      .filter((l) => l.takenDate)
      .sort((a, b) => (a.takenDate ?? '').localeCompare(b.takenDate ?? ''));

    for (const link of sortedLinks) {
      if (!link.takenDate) continue;
      if (link.takenDate < evalStart) {
        // Only mark prior consumption if it pointed to an earned holiday
        if (earnedHolidayIds.has(link.holidayId)) {
          consumedHolidayIds.add(link.holidayId);
        }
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
      let phWorkWithin = 0;
      let phWorkAbove = 0;
      let rlEarnedHolidayId: string | undefined;
      let rlTakenHolidayId: string | undefined;
      let rlStatus: InternalDayEval['rlStatus'];

      // Rest day falling on an applicable public holiday earns RL entitlement
      if (holiday && schedInfo.minutes === 0) {
        if (!earnedHolidayIds.has(holiday.id)) {
          earnedHolidayIds.add(holiday.id);
          earnedHolidayById.set(holiday.id, holiday);
        }
        rlEarnedHolidayId = holiday.id;
        rlStatus = 'earned';
        if (inPeriod) {
          rlEarnedInPeriodCount += 1;
        }
      }

      if (!code) {
        // Unassigned employed day (inside period flag as warning only)
        if (inPeriod && schedInfo.minutes === null) {
          dayMissing.push(`No weekday schedule template for ${d.dateIso}.`);
        }
      } else if (!cfg || !cfg.category) {
        actualMinutes = null;
        paidLeaveMinutes = null;
        phOffCreditMinutes = null;
        unpaidMinutes = null;
        dayMissing.push(
          `Shift code "${code}" on ${d.dateIso} needs configuration (assign category & hours).`
        );
      } else if (cfg.category === 'public_holiday_off') {
        if (!holiday) {
          dayWarnings.push(
            `PH code "${code}" on ${d.dateIso} is missing from the public holiday calendar.`
          );
        }
        if (schedInfo.minutes === null) {
          phOffCreditMinutes = null;
          dayMissing.push(
            `PH off "${code}" on ${d.dateIso} needs a weekday schedule template (or date override).`
          );
        } else if (schedInfo.minutes === 0) {
          // PH falls on normal rest day -> 0 direct paid hours; RL entitlement recorded above
          phOffCreditMinutes = 0;
          if (!rlEarnedHolidayId && holiday) {
            rlEarnedHolidayId = holiday.id;
            rlStatus = 'earned';
          }
        } else {
          phOffCreditMinutes = schedInfo.minutes;
        }
      } else if (cfg.category === 'replacement_leave') {
        // Must be linked to an earned rest-day PH holiday; prevent duplicate consumption
        const link = sortedLinks.find((l) => l.takenDate === d.dateIso);
        if (!link) {
          paidLeaveMinutes = null;
          rlStatus = 'unlinked';
          dayWarnings.push(
            `RL "${code}" on ${d.dateIso} is not linked to an earned rest-day holiday.`
          );
          dayMissing.push(
            `RL on ${d.dateIso} needs to be linked to an original rest-day holiday.`
          );
        } else if (!earnedHolidayIds.has(link.holidayId)) {
          paidLeaveMinutes = 0;
          rlStatus = 'unlinked';
          dayWarnings.push(
            `RL link on ${d.dateIso} references holiday ${link.holidayDate}, which is not an earned rest-day holiday for ${staff.nickName}.`
          );
        } else if (consumedHolidayIds.has(link.holidayId)) {
          paidLeaveMinutes = 0;
          rlStatus = 'duplicate_blocked';
          dayWarnings.push(
            `Duplicate RL blocked on ${d.dateIso}: holiday ${link.holidayDate} was already claimed.`
          );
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
            rlTakenHolidayId = link.holidayId;
            rlStatus = 'taken';
            if (inPeriod) {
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

        // Working shift on an applicable public holiday date = PH work (NOT normal OT!)
        if (cfg.category === 'working_shift' && holiday && actualMinutes !== null) {
          isPhWork = true;
          phWorkWithin = Math.min(actualMinutes, settings.phWorkThresholdMinutes);
          phWorkAbove = Math.max(0, actualMinutes - settings.phWorkThresholdMinutes);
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

    // --- Normal Weekly OT & Approved Balancing Periods ---
    // Partition evalDays into either approved balancing period buckets or standard Sun–Sat weeks.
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

      // Compute offsets so PH work never causes a false normal-work shortage
      // and leave itself is never counted as worked OT.
      let phOffset = 0;
      let leaveOffset = 0;
      let anyBucketMissingHours = false;

      for (const ev of bucketEvals) {
        if (ev.actualMinutes === null || ev.paidLeaveMinutes === null || ev.phOffCreditMinutes === null || ev.unpaidMinutes === null) {
          anyBucketMissingHours = true;
        }
        if (ev.isPhWork) {
          // Exclude PH scheduled slot from normal-work requirement
          phOffset += ev.scheduledMinutes ?? 0;
        } else if (ev.phOffCreditMinutes !== null && ev.phOffCreditMinutes > 0) {
          phOffset += ev.phOffCreditMinutes;
        }

        if (settings.leaveOtTreatment === 'reduces_requirement') {
          leaveOffset += (ev.paidLeaveMinutes ?? 0) + (ev.unpaidMinutes ?? 0);
        }
      }

      if (anyBucketMissingHours && bucketEvals.some((e) => e.inPeriod)) {
        otNeedsConfig = true;
      }

      const remainingReq = Math.max(0, baseReqMinutes - phOffset - leaveOffset);
      let cumulativeNonPhWorked = 0;

      for (const ev of bucketEvals) {
        if (ev.isPhWork || ev.actualMinutes === null || ev.actualMinutes === 0) {
          continue;
        }
        const before = cumulativeNonPhWorked;
        cumulativeNonPhWorked += ev.actualMinutes;

        if (cumulativeNonPhWorked <= remainingReq) {
          ev.ordinaryMinutes = ev.actualMinutes;
          ev.normalOtMinutes = 0;
        } else if (before >= remainingReq) {
          ev.ordinaryMinutes = 0;
          ev.normalOtMinutes = ev.actualMinutes;
        } else {
          const ordinaryPart = remainingReq - before;
          ev.ordinaryMinutes = ordinaryPart;
          ev.normalOtMinutes = ev.actualMinutes - ordinaryPart;
        }
      }
    };

    // First process any approved balancing periods intersecting the reporting period
    for (const bp of staffBalancing) {
      if (bp.endDate < period.startDate || bp.startDate > period.endDate) {
        continue;
      }
      const dates: string[] = [];
      let cursor = bp.startDate;
      let guard = 0;
      while (cursor <= bp.endDate && guard < 120) {
        dates.push(cursor);
        processedDates.add(cursor);
        cursor = addDaysIso(cursor, 1);
        guard += 1;
      }
      allocateNormalOtForBucket(
        dates,
        Math.round(bp.combinedReferenceMinutes),
        `Balancing ${bp.startDate}..${bp.endDate}`
      );
    }

    // Then process remaining Sun–Sat weeks intersecting the reporting period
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
          warnings.add(`Template (${tpl.effectiveFrom}): ${validation.reason}`);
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
      // Optional "Average calendar-day basis": weekly hours × eligible calendar days ÷ 7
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
      else if (ev.missingConfigReasons.length > 0 && (ev.actualMinutes === null || ev.paidLeaveMinutes === null || ev.phOffCreditMinutes === null)) {
        otClassification = 'needs_configuration';
      } else if (ev.isPhWork) {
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

    const rlBalanceCount = Math.max(0, earnedHolidayIds.size - consumedHolidayIds.size);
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
      rlEarnedCount: rlEarnedInPeriodCount,
      rlTakenCount: rlTakenInPeriodCount,
      rlBalanceCount,
      latenessMinutes,
      status,
      isProvisional,
      provisionalReasons: Array.from(provisionalReasons),
      warnings: Array.from(warnings),
      missingConfigReasons: Array.from(missingConfigReasons),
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
  };
}

export function buildApprovedSnapshotSummary(params: {
  row: StaffPeriodReportRow;
  configVersion: number;
  rulesEffectiveFrom: string;
  approvedByEmail: string;
  approvedAt: string;
}): PeriodReportSnapshotSummary {
  const { row, configVersion, rulesEffectiveFrom, approvedByEmail, approvedAt } =
    params;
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
    rlEarnedCount: row.rlEarnedCount,
    rlTakenCount: row.rlTakenCount,
    rlBalanceCount: row.rlBalanceCount,
    latenessMinutes: row.latenessMinutes,
    status: row.status,
    configVersion,
    rulesEffectiveFrom,
    approvedAt,
    approvedByEmail,
  };
}

export function hasSnapshotDrifted(
  snapshot: PeriodReportSnapshotSummary,
  currentRow: StaffPeriodReportRow
): boolean {
  return (
    snapshot.referenceMinutes !== currentRow.referenceMinutes ||
    snapshot.actualMinutes !== currentRow.actualMinutes ||
    snapshot.paidLeaveMinutes !== currentRow.paidLeaveMinutes ||
    snapshot.phOffCreditMinutes !== currentRow.phOffCreditMinutes ||
    snapshot.totalPaidMinutes !== currentRow.totalPaidMinutes ||
    snapshot.ulOccurrences !== currentRow.ulOccurrences ||
    snapshot.ulMinutes !== currentRow.ulMinutes ||
    snapshot.normalOtMinutes !== currentRow.normalOtMinutes ||
    snapshot.phWithinMinutes !== currentRow.phWithinMinutes ||
    snapshot.phAboveMinutes !== currentRow.phAboveMinutes ||
    snapshot.rlEarnedCount !== currentRow.rlEarnedCount ||
    snapshot.rlTakenCount !== currentRow.rlTakenCount ||
    snapshot.latenessMinutes !== currentRow.latenessMinutes
  );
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
    'RL Earned',
    'RL Taken',
    'RL Balance',
    'Manual Lateness (mins)',
    'Status',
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
      String(r.rlEarnedCount),
      String(r.rlTakenCount),
      String(r.rlBalanceCount),
      String(r.latenessMinutes),
      r.status,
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
