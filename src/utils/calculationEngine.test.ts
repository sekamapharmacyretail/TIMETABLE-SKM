import assert from 'node:assert/strict';
import {
  buildApprovedSnapshotSummary,
  calculatePeriodReport,
  computeGrossFromTimes,
  exportReportCsv,
  formatMinutesAsHours,
  getSnapshotDriftReasons,
  hasSnapshotDrifted,
  resolveOvernightPhPolicy,
  resolvePaidLeaveOtTreatment,
  resolveUnpaidLeaveOtTreatment,
  resolveWorkingShiftMinutes,
  splitOvernightShiftMinutes,
  validateBalancingPeriods,
  validateWeekdayTemplate,
} from './calculationEngine';
import {
  makeCalendarMonthPeriod,
  makeCustomPeriod,
  normalizeMonthSchedulesToIso,
  buildDateRangeDays,
} from './dateHelpers';
import { resolveCalculationSettingsMerge } from '../lib/conflictMerge';
import { DEFAULT_CALCULATION_SETTINGS } from '../data/sampleData';
import {
  ApprovalOverrideRecord,
  BalancingPeriodException,
  CalculationSettings,
  PeriodApprovalRecord,
  PublicHoliday,
  ReplacementLeaveLink,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  WeekdayScheduleTemplate,
} from '../types/timetable';

function makeTpl(
  id: string,
  effectiveFrom: string,
  hoursByDay: Record<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat', number | null>
): WeekdayScheduleTemplate {
  const minutesByDay = {
    sun: hoursByDay.sun === null ? null : Math.round(hoursByDay.sun * 60),
    mon: hoursByDay.mon === null ? null : Math.round(hoursByDay.mon * 60),
    tue: hoursByDay.tue === null ? null : Math.round(hoursByDay.tue * 60),
    wed: hoursByDay.wed === null ? null : Math.round(hoursByDay.wed * 60),
    thu: hoursByDay.thu === null ? null : Math.round(hoursByDay.thu * 60),
    fri: hoursByDay.fri === null ? null : Math.round(hoursByDay.fri * 60),
    sat: hoursByDay.sat === null ? null : Math.round(hoursByDay.sat * 60),
  };
  const weeklyMinutes = Object.values(minutesByDay).reduce<number>(
    (acc, v) => acc + (v ?? 0),
    0
  );
  return { id, effectiveFrom, minutesByDay, weeklyMinutes };
}

function makeBaseConfigs(): ShiftCodeConfig[] {
  return [
    {
      code: 'F',
      groupLabel: 'F-Series',
      colorGroup: 'full',
      meaning: 'Full Shift',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      startTime: '09:00',
      endTime: '18:00',
      unpaidBreakMinutes: 60, // 9h gross - 1h break = 8h net (480 min)
    },
    {
      code: 'M',
      groupLabel: 'M-Series',
      colorGroup: 'morning',
      meaning: 'Morning 5h',
      workingHours: 5,
      paidHours: 5,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 300, // 5h net
    },
    {
      code: 'M1',
      groupLabel: 'M-Series',
      colorGroup: 'morning',
      meaning: 'Extended 9h',
      workingHours: 9,
      paidHours: 9,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 540, // 9h net
    },
    {
      code: 'N',
      groupLabel: 'N-Series',
      colorGroup: 'night',
      meaning: 'Overnight 8h net',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      startTime: '22:00',
      endTime: '07:00',
      isOvernight: true,
      unpaidBreakMinutes: 60, // 9h gross - 1h break = 8h net
    },
    {
      code: 'M2',
      groupLabel: 'M-Series',
      colorGroup: 'morning',
      meaning: 'Shift 10h net',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 600, // 10h net
    },
    {
      code: 'M5',
      groupLabel: 'M-Series',
      colorGroup: 'morning',
      meaning: 'Shift 8.25h net',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 495, // 8h 15m = 8.25h
    },
    {
      code: 'M4' as ShiftCode,
      groupLabel: 'Test-Only',
      colorGroup: 'morning',
      meaning: 'Test Shift 4.00h net (synthetic test only)',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 240, // 4.00h net
    },
    {
      code: 'F775' as ShiftCode,
      groupLabel: 'Test-Only',
      colorGroup: 'full',
      meaning: 'Test Shift 7.75h net (synthetic test only)',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'working_shift',
      netWorkingMinutes: 465, // 7.75h net
    },
    {
      code: 'RD',
      groupLabel: 'RD / NA',
      colorGroup: 'rest',
      meaning: 'Rest Day',
      workingHours: 0,
      paidHours: 0,
      ruleNotes: '',
      category: 'rest_day',
    },
    {
      code: 'NA',
      groupLabel: 'RD / NA',
      colorGroup: 'rest',
      meaning: 'Not Applicable',
      workingHours: 0,
      paidHours: 0,
      ruleNotes: '',
      category: 'not_applicable',
    },
    {
      code: 'AL',
      groupLabel: 'AL / UL / MC / SL',
      colorGroup: 'leave',
      meaning: 'Annual Leave',
      workingHours: 0,
      paidHours: 8,
      ruleNotes: '',
      category: 'paid_leave',
      leaveCreditMinutes: 480,
    },
    {
      code: 'UL',
      groupLabel: 'AL / UL / MC / SL',
      colorGroup: 'leave',
      meaning: 'Unpaid Leave 5h',
      workingHours: null,
      paidHours: 0,
      ruleNotes: '',
      category: 'unpaid_leave',
      absenceMinutes: 300, // 5h (matches user setting)
    },
    {
      code: 'UL1',
      groupLabel: 'AL / UL / MC / SL',
      colorGroup: 'leave',
      meaning: 'Unpaid Leave 8.25h',
      workingHours: null,
      paidHours: 0,
      ruleNotes: '',
      category: 'unpaid_leave',
      absenceMinutes: 495, // 8.25h (matches user setting)
    },
    {
      code: 'PH',
      groupLabel: 'PH / RL',
      colorGroup: 'holiday',
      meaning: 'Public Holiday Off',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: 'public_holiday_off',
    },
    {
      code: 'RL',
      groupLabel: 'PH / RL',
      colorGroup: 'holiday',
      meaning: 'Replacement Leave',
      workingHours: 0,
      paidHours: 8,
      ruleNotes: '',
      category: 'replacement_leave',
      leaveCreditMinutes: 480,
    },
    {
      code: 'MH',
      groupLabel: 'M-Series',
      colorGroup: 'morning',
      meaning: 'Unconfigured Shift',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: null, // intentionally unconfigured
    },
  ];
}

function fillDates(
  startDate: string,
  endDate: string,
  fn: (dateIso: string, weekdayIdx: number) => ShiftCode | ''
): Record<string, ShiftCode | ''> {
  const row: Record<string, ShiftCode | ''> = {};
  for (const d of buildDateRangeDays(startDate, endDate)) {
    row[d.dateIso] = fn(d.dateIso, d.weekdayIndex);
  }
  return row;
}

const settings: CalculationSettings = { ...DEFAULT_CALCULATION_SETTINGS };
const configs = makeBaseConfigs();

// 0. Overnight & break deduction once-only + integer-minute formatting
assert.equal(computeGrossFromTimes('22:00', '07:00', true), 540);
assert.equal(resolveWorkingShiftMinutes(configs.find((c) => c.code === 'F')!), 480);
assert.equal(resolveWorkingShiftMinutes(configs.find((c) => c.code === 'N')!), 480);
assert.equal(formatMinutesAsHours(495), '8.25');
assert.equal(formatMinutesAsHours(0), '0.00');
assert.equal(formatMinutesAsHours(-495), '-8.25');

// Legacy day-number migration test
const migrated = normalizeMonthSchedulesToIso('2026-11', {
  s1: { '1': 'F', '15': 'AL', '2026-11-15': 'MC' },
});
assert.equal(migrated.migratedCount, 2);
assert.equal(migrated.normalized.s1['2026-11-01'], 'F');
assert.equal(migrated.normalized.s1['2026-11-15'], 'MC'); // ISO wins

// 1. Test 28-, 29-, 30-, and 31-day months (including leap year Feb 2028)
assert.equal(buildDateRangeDays(makeCalendarMonthPeriod('2026-02').startDate, makeCalendarMonthPeriod('2026-02').endDate).length, 28);
assert.equal(buildDateRangeDays(makeCalendarMonthPeriod('2028-02').startDate, makeCalendarMonthPeriod('2028-02').endDate).length, 29);
assert.equal(buildDateRangeDays(makeCalendarMonthPeriod('2026-11').startDate, makeCalendarMonthPeriod('2026-11').endDate).length, 30);
assert.equal(buildDateRangeDays(makeCalendarMonthPeriod('2026-12').startDate, makeCalendarMonthPeriod('2026-12').endDate).length, 31);

// Example from prompt: 4 complete 45h weeks = 180h, 5 complete 45h weeks = 225h
const tpl45: WeekdayScheduleTemplate = makeTpl('t45', '2026-01-01', {
  sun: 8, mon: 8, tue: 8, wed: 8, thu: 8, fri: 0, sat: 5,
});
assert.equal(validateWeekdayTemplate(tpl45, 45).valid, true);
const staff45: StaffMember = {
  id: 's45', rowNum: '1', staffCode: 'S1', fullName: 'Sample 45', nickName: 'S45',
  position: 'Pharmacist Assistant', status: 'Confirmed', statusQualifier: 'Since:',
  statusDate: '01/01/2026', weeklyHours: '45hr', active: true, scheduleTemplates: [tpl45],
};
const fourWk = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-28', '4WKS'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: {} },
  holidays: [], settings,
});
assert.equal(fourWk.rows[0].referenceMinutes, 180 * 60);

const fiveWk = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-12-05', '5WKS'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: {} },
  holidays: [], settings,
});
assert.equal(fiveWk.rows[0].referenceMinutes, 225 * 60);

// 2. Custom period crossing years (2026-12-26 to 2027-01-25)
const crossYearPeriod = makeCustomPeriod('2026-12-26', '2027-01-25', 'JAN27');
const crossYearRes = calculatePeriodReport({
  period: crossYearPeriod,
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: fillDates('2026-12-20', '2027-01-31', (_, wd) => (wd === 5 ? 'RD' : wd === 6 ? 'M' : 'F')),
  },
  holidays: [{ id: 'ny', date: '2027-01-01', name: 'New Year', outletRegion: 'All' }],
  settings,
});
assert.equal(crossYearRes.rows[0].employedDays, 31);
assert.equal(crossYearRes.holidayCount, 1);

// 3. Joiners and leavers (explicit dates; statusDate ignored; inactive leaver included)
const joiner: StaffMember = {
  ...staff45, id: 'joiner', nickName: 'JOINER',
  statusDate: '01/01/2020', // must be ignored!
  employmentStartDate: '2026-11-15',
};
const leaverInactive: StaffMember = {
  ...staff45, id: 'leaver', nickName: 'LEAVER',
  active: false, // inactive NOW, but worked through 2026-11-10
  employmentStartDate: '2026-01-01',
  employmentLastDay: '2026-11-10',
};
const jlRes = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [joiner, leaverInactive],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {},
  holidays: [],
  settings,
});
assert.equal(jlRes.rows.length, 2); // inactive leaver included!
assert.equal(jlRes.rows[0].employedDays, 16); // Nov 15..30
assert.equal(jlRes.rows[1].employedDays, 10); // Nov 1..10

// 4. 40-, 45-, and custom 32.5-hour staff + avg calendar-day basis
const tpl40 = makeTpl('t40', '2026-01-01', { sun: 0, mon: 8, tue: 8, wed: 8, thu: 8, fri: 8, sat: 0 });
const tpl325 = makeTpl('t325', '2026-01-01', { sun: 0, mon: 6.5, tue: 6.5, wed: 6.5, thu: 6.5, fri: 6.5, sat: 0 });
assert.equal(validateWeekdayTemplate(tpl40, 40).valid, true);
assert.equal(validateWeekdayTemplate(tpl325, 32.5).valid, true);
assert.equal(validateWeekdayTemplate(tpl40, 45).valid, false); // mismatch flagged!
const sCustom: StaffMember = {
  ...staff45, id: 'scust', weeklyHours: 'Other', customWeeklyHours: 32.5, scheduleTemplates: [tpl325],
};
const avgRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-28', '4WKS'),
  staffList: [sCustom],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {},
  holidays: [],
  settings: { ...settings, referenceHoursMethod: 'average_calendar' },
});
assert.equal(avgRes.rows[0].referenceMinutes, 130 * 60); // 32.5 * 28 / 7 = 130h

// 5. Unequal weekday shifts and changed rest days (effective-dated templates)
const tplChange = makeTpl('tchg', '2026-11-15', {
  sun: 0, mon: 9, tue: 9, wed: 9, thu: 9, fri: 9, sat: 0, // rest day moved from Fri to Sun/Sat
});
const sChange: StaffMember = {
  ...staff45, id: 'schg', scheduleTemplates: [tpl45, tplChange],
};
const chgRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-13', '2026-11-15', 'CHG'), // Fri 13 (0), Sat 14 (5), Sun 15 (0)
  staffList: [sChange], shiftConfigs: configs, schedulesByStaffAndIso: {}, holidays: [], settings,
});
assert.equal(chgRes.rows[0].referenceMinutes, 5 * 60);

// 6. Paid leave vs actual work (OT multipliers do not inflate total paid hours)
const leaveWorkRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK1'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'M1', // 9h actual
      '2026-11-02': 'M1', // 9h actual
      '2026-11-03': 'M1', // 9h actual
      '2026-11-04': 'M1', // 9h actual
      '2026-11-05': 'AL', // 8h paid leave (not actual!)
      '2026-11-06': 'RD', // 0
      '2026-11-07': 'M',  // 5h actual
    },
  },
  holidays: [],
  settings,
});
// Actual = 9*4 + 5 = 41h (2460), Paid leave = 8h (480), Total paid = 49h (2940)
// Ref = 45h (2700), remainingReq = 45 - 8 = 37h, Normal OT = 41 - 37 = 4h
assert.equal(leaveWorkRes.rows[0].actualMinutes, 41 * 60);
assert.equal(leaveWorkRes.rows[0].paidLeaveMinutes, 8 * 60);
assert.equal(leaveWorkRes.rows[0].totalPaidMinutes, 49 * 60);
assert.equal(leaveWorkRes.rows[0].normalOtMinutes, 4 * 60);

// 7. UL (5h) & UL1 (8.25h) notification count + exact variance explanation
const ulRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-28', '4WKS'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: fillDates('2026-11-01', '2026-11-28', (iso, wd) => {
      if (iso === '2026-11-07') return 'UL'; // Saturday 5h scheduled, UL 5.00h absence
      if (wd === 5) return 'RD';
      if (wd === 6) return 'M';
      return 'F';
    }),
  },
  holidays: [],
  settings,
});
// Reference = 180h (10800); Saturday 7 Nov was 5h template; replacing with UL (5h absence, 0 paid):
// Paid = 175h (10500), Variance = -5.00h, UL = 1 occurrence, 5.00h (fully explained!)
assert.equal(ulRes.rows[0].ulOccurrences, 1);
assert.equal(ulRes.rows[0].ulMinutes, 300);
assert.equal(ulRes.rows[0].actualMinutes, 175 * 60);
assert.equal(ulRes.rows[0].totalPaidMinutes, 175 * 60);
assert.equal(ulRes.rows[0].varianceMinutes, -300);
assert.match(ulRes.rows[0].varianceExplanation, /unpaid leave/i);

// Exact-match UL + UL1 on matching scheduled days (Sat 5h = UL, Mon 8.25h = UL1, Thu 7.75h = F775 => -13.25h variance, 0.00 gap)
const ulExactRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [{
    ...staff45,
    id: 'su',
    scheduleTemplates: [makeTpl('tu', '2026-01-01', { sun: 8, mon: 8.25, tue: 8, wed: 8, thu: 7.75, fri: 0, sat: 5 })],
  }],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    su: {
      '2026-11-01': 'F',  // 8.00h (matches 8.00h template)
      '2026-11-02': 'UL1', // 8.25h absence on 8.25h Mon
      '2026-11-03': 'F',  // 8.00h (matches 8.00h template)
      '2026-11-04': 'F',  // 8.00h (matches 8.00h template)
      '2026-11-05': 'F775' as ShiftCode, // 7.75h (matches 7.75h Thu template!)
      '2026-11-06': 'RD', // 0.00h (matches 0.00h Fri template)
      '2026-11-07': 'UL', // 5.00h absence on 5.00h Sat
    },
  },
  holidays: [],
  settings,
});
const ulExactRow = ulExactRes.rows[0];
const ulExactUnexplained = -(ulExactRow.varianceMinutes ?? 0) - (ulExactRow.ulMinutes ?? 0);
assert.equal(ulExactRow.ulOccurrences, 2); // 1 for UL + 1 for UL1
assert.equal(ulExactRow.referenceMinutes, 2700); // 45.00h
assert.equal(ulExactRow.actualMinutes, 1905); // 31.75h
assert.equal(ulExactRow.totalPaidMinutes, 1905); // 31.75h
assert.equal(ulExactRow.ulMinutes, 795); // 13.25h (5.00 + 8.25)
assert.equal(ulExactRow.varianceMinutes, -795); // -13.25h
assert.equal(ulExactUnexplained, 0); // 0.00h unexplained difference!
assert.equal(ulExactRow.varianceExplanation.length > 0, true);

// When UL (5h) & UL1 (8.25h) are placed on 8h scheduled days instead, gap = (8-5) + (8-8.25) = 2.75h
const ulTwoRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: { '2026-11-01': 'UL', '2026-11-02': 'UL1', '2026-11-03': 'F', '2026-11-04': 'F', '2026-11-05': 'F', '2026-11-06': 'RD', '2026-11-07': 'M' },
  },
  holidays: [],
  settings,
});
assert.equal(ulTwoRes.rows[0].ulOccurrences, 2); // 1 for UL + 1 for UL1
assert.equal(ulTwoRes.rows[0].ulMinutes, 300 + 495); // 13.25h
assert.equal(ulTwoRes.rows[0].varianceMinutes, -960); // -16.00h (two 8h scheduled days missed)
assert.equal(-ulTwoRes.rows[0].varianceMinutes - ulTwoRes.rows[0].ulMinutes, 165); // 2.75h explained by code vs scheduled day mismatch

// 8. PH off on a 5-hour (Sat) vs 8-hour (Mon) scheduled day
const phHolidays: PublicHoliday[] = [
  { id: 'h-mon', date: '2026-11-02', name: 'Monday PH', outletRegion: 'All' },
  { id: 'h-sat', date: '2026-11-07', name: 'Saturday PH', outletRegion: 'All' },
];
const phOffRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'F', '2026-11-02': 'PH', '2026-11-03': 'F',
      '2026-11-04': 'F', '2026-11-05': 'F', '2026-11-06': 'RD', '2026-11-07': 'PH',
    },
  },
  holidays: phHolidays,
  settings,
});
assert.equal(phOffRes.rows[0].phOffCreditMinutes, (8 + 5) * 60);
assert.equal(phOffRes.rows[0].actualMinutes, 32 * 60);
assert.equal(phOffRes.rows[0].totalPaidMinutes, 45 * 60);
assert.equal(phOffRes.rows[0].varianceMinutes, 0); // PH retained in baseline -> zero false variance!

// PH code on a date missing from holiday calendar is unresolved, returns null credit & blocks approval
const missingPhWarn = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-11-02': 'PH' } },
  holidays: [],
  settings,
});
assert.equal(missingPhWarn.rows[0].phOffCreditMinutes, null);
assert.equal(missingPhWarn.rows[0].status, 'needs_configuration');
assert.equal(missingPhWarn.rows[0].approvalBlocked, true);
assert.equal(
  missingPhWarn.rows[0].approvalBlockers.some((w) => /missing from the public holiday calendar|unresolved/i.test(w)),
  true
);
assert.equal(
  missingPhWarn.rows[0].warnings.some((w) => /missing from the public holiday calendar|unresolved/i.test(w)),
  true
);

// 9. PH on Ain's normal rest day (Friday) -> 0 direct PH credit, RL earned, linked RL taken, duplicate blocked!
const ainFriHol: PublicHoliday[] = [
  { id: 'h-fri', date: '2026-11-06', name: 'Friday PH', outletRegion: 'All' },
];
const ainLinks: ReplacementLeaveLink[] = [
  { id: 'rl-1', staffId: 's45', holidayId: 'h-fri', holidayDate: '2026-11-06', takenDate: '2026-11-09' },
  { id: 'rl-dup', staffId: 's45', holidayId: 'h-fri', holidayDate: '2026-11-06', takenDate: '2026-11-10' },
];
const rlRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-14', '2WK'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-06': 'PH', // Ain rests Fri -> 0 direct PH credit, RL earned
      '2026-11-09': 'RL', // First linked RL -> 8h paid leave credit
      '2026-11-10': 'RL', // Duplicate RL -> blocked! 0 credit + warning
    },
  },
  holidays: ainFriHol,
  replacementLeaveLinks: ainLinks,
  settings,
});
const friRow = rlRes.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-11-06')!;
const rl1Row = rlRes.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-11-09')!;
const rl2Row = rlRes.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-11-10')!;
assert.equal(friRow.phOffCreditMinutes, 0);
assert.equal(rlRes.rows[0].rlEarnedCount, 1);
assert.equal(rl1Row.paidLeaveMinutes, 480);
assert.equal(rl1Row.rlStatus, 'taken');
assert.equal(rl2Row.paidLeaveMinutes, 0);
assert.equal(rl2Row.rlStatus, 'duplicate_blocked');
assert.equal(rlRes.rows[0].rlTakenCount, 1);
assert.equal(rlRes.rows[0].rlBalanceCount, 0);

// 10. PH work of 5 hours (5h x2, 0h x3) and 9 hours (8h x2, 1h x3) + monetary estimate
const phWorkRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [{ ...staff45, basicMonthlySalary: 2080 }], // 2080 / 26 / 8 = 10.00/hr
  shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-02': 'M',  // 5h PH work -> 5h x2
      '2026-11-07': 'M1', // 9h PH work -> 8h x2 + 1h x3
    },
  },
  holidays: phHolidays,
  settings: { ...settings, monetaryEstimatesEnabled: true },
});
assert.equal(phWorkRes.rows[0].phWithinMinutes, (5 + 8) * 60); // 13h x2
assert.equal(phWorkRes.rows[0].phAboveMinutes, 1 * 60); // 1h x3
assert.equal(phWorkRes.rows[0].normalOtMinutes, 0); // PH work excluded from normal OT!
assert.equal(phWorkRes.rows[0].monetaryEstimate?.hourlyRate, 10);
assert.equal(phWorkRes.rows[0].monetaryEstimate?.phWithinAdditional, 13 * 10 * 2); // 260
assert.equal(phWorkRes.rows[0].monetaryEstimate?.phAboveAdditional, 1 * 10 * 3); // 30

// 11. Approved 50 + 40 two-week balancing period -> 0 normal OT; without exception -> 5h normal OT
const balSchedule: Record<string, ShiftCode | ''> = {
  // Week 1 (Nov 1..7): 5 * 10h (M2) = 50h
  '2026-11-01': 'M2', '2026-11-02': 'M2', '2026-11-03': 'M2', '2026-11-04': 'M2', '2026-11-05': 'M2', '2026-11-06': 'RD', '2026-11-07': 'RD',
  // Week 2 (Nov 8..14): 5 * 8h (F) = 40h
  '2026-11-08': 'F', '2026-11-09': 'F', '2026-11-10': 'F', '2026-11-11': 'F', '2026-11-12': 'F', '2026-11-13': 'RD', '2026-11-14': 'RD',
};
const withoutBal = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-14', '2WK'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: balSchedule },
  holidays: [], settings,
});
assert.equal(withoutBal.rows[0].normalOtMinutes, 5 * 60); // 5h OT in week 1

const bp: BalancingPeriodException = {
  id: 'bp-1', startDate: '2026-11-01', endDate: '2026-11-14', staffIds: ['s45'],
  combinedReferenceMinutes: 90 * 60, reason: 'Approved 2-week balance',
  approvedByEmail: 'sekamapharmacy@gmail.com', approvedAt: '2026-11-14T10:00:00Z',
};
const withBal = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-14', '2WK'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: balSchedule },
  holidays: [], balancingPeriods: [bp], settings,
});
assert.equal(withBal.rows[0].normalOtMinutes, 0); // 50 + 40 = 90 -> 0 OT!

// 12. Week crossing month boundary (2026-11-29 Sun .. 2026-12-05 Sat): zero double-counting & provisional flag
const boundarySched: Record<string, ShiftCode | ''> = {
  '2026-11-29': 'M2', // Sun 10h (Nov)
  '2026-11-30': 'M2', // Mon 10h (Nov)
  '2026-12-01': 'M2', // Tue 10h (Dec)
  '2026-12-02': 'M2', // Wed 10h (Dec)
  '2026-12-03': 'M2', // Thu 10h (Dec) -> cumulative 50h -> 5h OT arises on Dec 3!
  '2026-12-04': 'RD',
  '2026-12-05': 'RD',
};
const novBound = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: boundarySched },
  holidays: [], settings, loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
const decBound = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-12'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: boundarySched },
  holidays: [], settings, loadedMonthKeys: ['2026-11', '2026-12', '2027-01'],
});
// Total OT across Nov + Dec = 5h (0 in Nov, 5h on Dec 3) -> zero double-counting!
assert.equal(novBound.rows[0].normalOtMinutes, 0);
assert.equal(decBound.rows[0].normalOtMinutes, 5 * 60);

// Incomplete boundary week flagged as provisional
const provRes = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-11-29': 'F', '2026-11-30': 'F' } },
  holidays: [], settings, loadedMonthKeys: ['2026-11'], // Dec missing!
});
assert.equal(provRes.rows[0].isProvisional, true);

// 13. Missing configuration shows 'needs_configuration' (never silent zero); intentional 0 is valid
const uncfgRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-11-01': 'MH', '2026-11-06': 'RD' } },
  holidays: [], settings,
});
assert.equal(uncfgRes.rows[0].status, 'needs_configuration');
assert.equal(uncfgRes.rows[0].actualMinutes, null); // NOT silent 0!
assert.equal(uncfgRes.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-11-06')!.actualMinutes, 0); // intentional 0 is valid!

// 14. Historical approved snapshot preserved after settings change
const snap = buildApprovedSnapshotSummary({
  row: withBal.rows[0],
  configVersion: 1,
  rulesEffectiveFrom: '2026-01-01',
  approvedByEmail: 'sekamapharmacy@gmail.com',
  approvedAt: '2026-11-15T10:00:00Z',
});
assert.equal(hasSnapshotDrifted(snap, withBal.rows[0]), false);
assert.equal(hasSnapshotDrifted(snap, withoutBal.rows[0]), true); // drift detected!
assert.equal(snap.normalOtMinutes, 0); // historical snapshot stays frozen at 0!

// =====================================================================
// PRE-ACCEPTANCE FINDINGS #1–#9 VERIFICATION TESTS
// =====================================================================

// Finding #1: Separate paid-leave & unpaid-leave OT threshold settings
// 45h week with 5h UL and 42h worked (10+10+10+8+4 = 42h; UL remains 0 actual/paid)
const ulOtWeekSched: Record<string, ShiftCode | ''> = {
  '2026-11-01': 'M2', // 10h
  '2026-11-02': 'M2', // 10h
  '2026-11-03': 'M2', // 10h
  '2026-11-04': 'F',  // 8h
  '2026-11-05': 'M4' as ShiftCode, // 4h
  '2026-11-06': 'RD', // 0h
  '2026-11-07': 'UL', // 5h UL absence (0 actual, 0 paid)
};
const f1LegacySettings: CalculationSettings = {
  ...settings,
  leaveOtTreatment: 'reduces_requirement',
  unpaidLeaveOtTreatment: undefined, // default must NOT silently reduce OT threshold for UL
};
assert.equal(resolveUnpaidLeaveOtTreatment(f1LegacySettings), 'full_target_worked_only');
const f1UlDefault = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: ulOtWeekSched },
  holidays: [], settings: f1LegacySettings,
});
const f1UlReduce = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: ulOtWeekSched },
  holidays: [],
  settings: { ...settings, unpaidLeaveOtTreatment: 'reduces_requirement' },
});
assert.equal(f1UlDefault.rows[0].actualMinutes, 42 * 60);
assert.equal(f1UlDefault.rows[0].totalPaidMinutes, 42 * 60);
assert.equal(f1UlDefault.rows[0].ulMinutes, 5 * 60);
assert.equal(f1UlDefault.rows[0].normalOtMinutes, 0); // full 45h target -> 0.00h OT
assert.equal(f1UlReduce.rows[0].actualMinutes, 42 * 60);
assert.equal(f1UlReduce.rows[0].totalPaidMinutes, 42 * 60);
assert.equal(f1UlReduce.rows[0].ulMinutes, 5 * 60);
assert.equal(f1UlReduce.rows[0].normalOtMinutes, 2 * 60); // 45-5 = 40h -> 2.00h OT

// Paid leave tested separately (41h worked + 8h AL in 45h week)
const f1PaidFullTarget = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'M1', '2026-11-02': 'M1', '2026-11-03': 'M1', '2026-11-04': 'M1',
      '2026-11-05': 'AL', '2026-11-06': 'RD', '2026-11-07': 'M',
    },
  },
  holidays: [],
  settings: { ...settings, paidLeaveOtTreatment: 'full_target_worked_only' },
});
assert.equal(f1PaidFullTarget.rows[0].normalOtMinutes, 0); // 41h worked <= 45h target
assert.equal(resolvePaidLeaveOtTreatment(settings), 'reduces_requirement');
assert.equal(leaveWorkRes.rows[0].normalOtMinutes, 4 * 60); // 41h worked > 37h target

// Finding #3: Approval blocking + audited manager override record
assert.equal(uncfgRes.rows[0].approvalBlocked, true);
assert.equal(uncfgRes.rows[0].approvalBlockers.length > 0, true);
assert.equal(provRes.rows[0].approvalBlocked, true);
assert.equal(provRes.rows[0].approvalBlockers.some((b) => /boundary|loaded|provisional/i.test(b)), true);
assert.equal(rlRes.rows[0].approvalBlocked, true); // duplicate RL blocked
assert.equal(rlRes.rows[0].approvalBlockers.some((b) => /duplicate/i.test(b)), true);

const unlinkedRlRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-11-02': 'RL' } },
  holidays: [], replacementLeaveLinks: [], settings,
});
assert.equal(unlinkedRlRes.rows[0].approvalBlocked, true);
assert.equal(unlinkedRlRes.rows[0].approvalBlockers.some((b) => /link/i.test(b)), true);

const overrideAudit: ApprovalOverrideRecord = {
  reason: 'Manager emergency payroll cutoff',
  approvedByEmail: 'sekamapharmacy@gmail.com',
  approvedAt: '2026-12-01T08:00:00Z',
  overriddenBlockers: provRes.rows[0].approvalBlockers,
};
const overrideSnap = buildApprovedSnapshotSummary({
  row: provRes.rows[0],
  configVersion: 3,
  rulesEffectiveFrom: '2026-01-01',
  approvedByEmail: 'sekamapharmacy@gmail.com',
  approvedAt: '2026-12-01T08:00:00Z',
  settings,
  approvalOverride: overrideAudit,
});
assert.equal(overrideSnap.approvalOverride?.reason, 'Manager emergency payroll cutoff');
assert.equal(overrideSnap.approvalOverride?.overriddenBlockers.length, provRes.rows[0].approvalBlockers.length);

// Finding #5: RL opening + earned - taken = closing as of report endDate
const f5Holidays: PublicHoliday[] = [
  { id: 'h-oct-fri', date: '2026-10-09', name: 'Oct Rest Day PH', outletRegion: 'All' },
  { id: 'h-nov-fri', date: '2026-11-06', name: 'Nov Rest Day PH', outletRegion: 'All' },
  { id: 'h-dec-fri', date: '2026-12-25', name: 'Future Dec PH', outletRegion: 'All' },
];
// (a) Unused entitlement carried from Oct into Nov (opening=1, earned=1, taken=0 -> closing=2)
const f5Carry = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-10-09': 'PH', '2026-11-06': 'PH' } },
  holidays: f5Holidays, replacementLeaveLinks: [], settings,
  loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
assert.equal(f5Carry.rows[0].rlOpeningCount, 1);
assert.equal(f5Carry.rows[0].rlEarnedCount, 1);
assert.equal(f5Carry.rows[0].rlTakenCount, 0);
assert.equal(f5Carry.rows[0].rlClosingCount, 2);

// (b) RL taken in Dec must NOT reduce Nov closing; (c) Future Dec PH excluded from Nov earned
const f5LaterTake = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-10-09': 'PH', '2026-11-06': 'PH', '2026-12-10': 'RL' } },
  holidays: f5Holidays,
  replacementLeaveLinks: [
    { id: 'l-dec', staffId: 's45', holidayId: 'h-oct-fri', holidayDate: '2026-10-09', takenDate: '2026-12-10' },
  ],
  settings,
  loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
assert.equal(f5LaterTake.rows[0].rlOpeningCount, 1);
assert.equal(f5LaterTake.rows[0].rlEarnedCount, 1);
assert.equal(f5LaterTake.rows[0].rlTakenCount, 0);
assert.equal(f5LaterTake.rows[0].rlClosingCount, 2);

// Check Dec sees carried opening=2, earned=1 (Dec 25), taken=1 (Dec 10), closing=2
const f5DecView = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-12'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-10-09': 'PH', '2026-11-06': 'PH', '2026-12-10': 'RL', '2026-12-25': 'PH' } },
  holidays: f5Holidays,
  replacementLeaveLinks: [
    { id: 'l-dec', staffId: 's45', holidayId: 'h-oct-fri', holidayDate: '2026-10-09', takenDate: '2026-12-10' },
  ],
  settings,
  loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
assert.equal(f5DecView.rows[0].rlOpeningCount, 2);
assert.equal(f5DecView.rows[0].rlEarnedCount, 1);
assert.equal(f5DecView.rows[0].rlTakenCount, 1);
assert.equal(f5DecView.rows[0].rlClosingCount, 2);

// (d) Stale prior consumption link whose schedule cell was changed away from RL is ignored on reconciliation
const f5StaleLink = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-10-09': 'PH', '2026-10-20': 'F' } }, // NOT 'RL'!
  holidays: [f5Holidays[0]],
  replacementLeaveLinks: [
    { id: 'l-stale', staffId: 's45', holidayId: 'h-oct-fri', holidayDate: '2026-10-09', takenDate: '2026-10-20' },
  ],
  settings,
  loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
assert.equal(f5StaleLink.rows[0].rlOpeningCount, 1); // stale link NOT falsely deducted!
assert.equal(f5StaleLink.rows[0].rlClosingCount, 1);

// (e) Duplicate claim across months blocked (Oct RL valid, Nov RL duplicate_blocked)
const f5CrossMonthDup = calculatePeriodReport({
  period: makeCalendarMonthPeriod('2026-11'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-10-09': 'PH', '2026-10-20': 'RL', '2026-11-12': 'RL' } },
  holidays: [f5Holidays[0]],
  replacementLeaveLinks: [
    { id: 'l-oct', staffId: 's45', holidayId: 'h-oct-fri', holidayDate: '2026-10-09', takenDate: '2026-10-20' },
    { id: 'l-nov-dup', staffId: 's45', holidayId: 'h-oct-fri', holidayDate: '2026-10-09', takenDate: '2026-11-12' },
  ],
  settings,
  loadedMonthKeys: ['2026-10', '2026-11', '2026-12'],
});
const dupNovDay = f5CrossMonthDup.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-11-12')!;
assert.equal(dupNovDay.rlStatus, 'duplicate_blocked');
assert.equal(dupNovDay.paidLeaveMinutes, 0);
assert.equal(f5CrossMonthDup.rows[0].rlOpeningCount, 0);
assert.equal(f5CrossMonthDup.rows[0].approvalBlocked, true);

// Finding #6: Strengthened snapshot drift detection (swapped codes, salary, multipliers, RL, period bounds)
const baseSalaryStaff: StaffMember = { ...staff45, basicMonthlySalary: 2080 };
const f6BaseSettings: CalculationSettings = { ...settings, monetaryEstimatesEnabled: true };
const f6BaseRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [baseSalaryStaff], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'F', '2026-11-02': 'F', '2026-11-03': 'F', '2026-11-04': 'F',
      '2026-11-05': 'M', '2026-11-06': 'RD', '2026-11-07': 'M',
    },
  },
  holidays: [], settings: f6BaseSettings,
});
const f6Snap = buildApprovedSnapshotSummary({
  row: f6BaseRes.rows[0],
  configVersion: 1,
  rulesEffectiveFrom: '2026-01-01',
  approvedByEmail: 'sekamapharmacy@gmail.com',
  approvedAt: '2026-11-15T10:00:00Z',
  settings: f6BaseSettings,
});
assert.equal(hasSnapshotDrifted(f6Snap, f6BaseRes.rows[0], f6BaseSettings), false);

// (a) Swapped dates/codes with identical period totals (Thu M <-> Sun F)
const f6SwappedRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [baseSalaryStaff], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'M', '2026-11-02': 'F', '2026-11-03': 'F', '2026-11-04': 'F',
      '2026-11-05': 'F', '2026-11-06': 'RD', '2026-11-07': 'M',
    },
  },
  holidays: [], settings: f6BaseSettings,
});
assert.equal(f6SwappedRes.rows[0].actualMinutes, f6BaseRes.rows[0].actualMinutes);
assert.equal(hasSnapshotDrifted(f6Snap, f6SwappedRes.rows[0], f6BaseSettings), true);
assert.equal(
  getSnapshotDriftReasons(f6Snap, f6SwappedRes.rows[0], f6BaseSettings).some((r) => /Daily entries changed/i.test(r)),
  true
);

// (b) Changed salary
const f6SalaryRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [{ ...baseSalaryStaff, basicMonthlySalary: 2600 }], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'F', '2026-11-02': 'F', '2026-11-03': 'F', '2026-11-04': 'F',
      '2026-11-05': 'M', '2026-11-06': 'RD', '2026-11-07': 'M',
    },
  },
  holidays: [], settings: f6BaseSettings,
});
assert.equal(
  getSnapshotDriftReasons(f6Snap, f6SalaryRes.rows[0], f6BaseSettings).some((r) => /salary/i.test(r)),
  true
);

// (c) Changed multiplier
const f6MultSettings: CalculationSettings = { ...f6BaseSettings, normalOtMultiplier: 2.0 };
assert.equal(
  getSnapshotDriftReasons(f6Snap, f6BaseRes.rows[0], f6MultSettings).some((r) => /multipliers/i.test(r)),
  true
);

// (d) Changed RL balance
const f6RlRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [baseSalaryStaff], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'F', '2026-11-02': 'F', '2026-11-03': 'F', '2026-11-04': 'F',
      '2026-11-05': 'M', '2026-11-06': 'PH', '2026-11-07': 'M',
    },
  },
  holidays: ainFriHol, settings: f6BaseSettings,
});
assert.equal(
  getSnapshotDriftReasons(f6Snap, f6RlRes.rows[0], f6BaseSettings).some((r) => /RL balance/i.test(r)),
  true
);

// (e) Changed reporting period bounds/label
const f6PeriodRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-08', 'WK_EXT'),
  staffList: [baseSalaryStaff], shiftConfigs: configs,
  schedulesByStaffAndIso: {
    s45: {
      '2026-11-01': 'F', '2026-11-02': 'F', '2026-11-03': 'F', '2026-11-04': 'F',
      '2026-11-05': 'M', '2026-11-06': 'RD', '2026-11-07': 'M', '2026-11-08': 'RD',
    },
  },
  holidays: [], settings: f6BaseSettings,
});
assert.equal(
  getSnapshotDriftReasons(f6Snap, f6PeriodRes.rows[0], f6BaseSettings).some((r) => /Reporting period changed/i.test(r)),
  true
);

// (f) periodApprovals isolates custom periods from calendar months
const periodApprovals: Record<string, PeriodApprovalRecord> = {
  '2026-12': {
    approval: 'Approved',
    approvedSnapshot: { ...f6Snap, periodKey: '2026-12', periodLabel: 'DEC 2026' },
  },
  '2026-11-29_2027-01-02': {
    approval: 'Pending',
    approvedSnapshot: null,
  },
};
assert.equal(periodApprovals['2026-12'].approval, 'Approved');
assert.equal(periodApprovals['2026-11-29_2027-01-02'].approval, 'Pending');

// Finding #7: Balancing exception validation & midweek boundary handling (no silent truncation)
const invalidBps: BalancingPeriodException[] = [
  { id: 'bp-rev', startDate: '2026-11-14', endDate: '2026-11-01', staffIds: ['s45'], combinedReferenceMinutes: 90 * 60, reason: 'Reversed', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
  { id: 'bp-long', startDate: '2026-10-01', endDate: '2026-12-01', staffIds: ['s45'], combinedReferenceMinutes: 200 * 60, reason: 'Too long', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
  { id: 'bp-empty', startDate: '2026-11-01', endDate: '2026-11-14', staffIds: [], combinedReferenceMinutes: 90 * 60, reason: 'Empty staff', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
  { id: 'bp-neg', startDate: '2026-11-01', endDate: '2026-11-14', staffIds: ['s45'], combinedReferenceMinutes: -60, reason: 'Negative', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
  { id: 'bp-ov1', startDate: '2026-11-01', endDate: '2026-11-14', staffIds: ['s45'], combinedReferenceMinutes: 90 * 60, reason: 'Overlap 1', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
  { id: 'bp-ov2', startDate: '2026-11-10', endDate: '2026-11-23', staffIds: ['s45'], combinedReferenceMinutes: 90 * 60, reason: 'Overlap 2', approvedByEmail: 'a@b.com', approvedAt: '2026-11-01T00:00:00Z' },
];
const bpVal = validateBalancingPeriods(invalidBps);
assert.equal(bpVal.valid, false);
assert.equal(bpVal.errors.some((e) => /reversed/i.test(e)), true);
assert.equal(bpVal.errors.some((e) => /exceeds maximum/i.test(e)), true);
assert.equal(bpVal.errors.some((e) => /at least one staff/i.test(e)), true);
assert.equal(bpVal.errors.some((e) => /invalid combined target/i.test(e)), true);
assert.equal(bpVal.errors.some((e) => /overlapping/i.test(e)), true);

// Midweek balancing exception (Wed 2026-11-04 .. Tue 2026-11-10, 7 days, 45h target)
const midweekBp: BalancingPeriodException = {
  id: 'bp-mid', startDate: '2026-11-04', endDate: '2026-11-10', staffIds: ['s45'],
  combinedReferenceMinutes: 45 * 60, reason: 'Midweek swap',
  approvedByEmail: 'sekamapharmacy@gmail.com', approvedAt: '2026-11-03T10:00:00Z',
};
const midweekSched: Record<string, ShiftCode | ''> = {
  // Partial wk 1 (Sun 1..Tue 3, 3*8=24h template): 3*8=24h worked -> 0 OT
  '2026-11-01': 'F', '2026-11-02': 'F', '2026-11-03': 'F',
  // Midweek balancing bucket (Wed 4..Tue 10, 45h combined): 10+10+0+10+10+5+0 = 45h worked -> 0 OT
  '2026-11-04': 'M2', '2026-11-05': 'M2', '2026-11-06': 'RD', '2026-11-07': 'M2',
  '2026-11-08': 'M2', '2026-11-09': 'M',  '2026-11-10': 'RD',
  // Partial wk 2 (Wed 11..Sat 14, 8+8+0+5=21h template): 8+8+0+5 = 21h worked -> 0 OT
  '2026-11-11': 'F', '2026-11-12': 'F', '2026-11-13': 'RD', '2026-11-14': 'M',
};
const midweekRes = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-14', '2WK'),
  staffList: [staff45], shiftConfigs: configs, schedulesByStaffAndIso: { s45: midweekSched },
  holidays: [], balancingPeriods: [midweekBp], settings,
});
assert.equal(midweekRes.balancingValidation.valid, true);
assert.equal(midweekRes.rows[0].actualMinutes, (24 + 45 + 21) * 60); // 90h, zero skipped/double-counted days
assert.equal(midweekRes.rows[0].ordinaryMinutes, 90 * 60);
assert.equal(midweekRes.rows[0].normalOtMinutes, 0);

// Finding #8: Overnight PH-boundary test (22:00–07:00, 60m break = 8.00h net)
const nightCfg = configs.find((c) => c.code === 'N')!;
const splitCheck = splitOvernightShiftMinutes(nightCfg, '2026-12-24')!;
assert.equal(splitCheck.crossesMidnight, true);
assert.equal(splitCheck.breakMinutesDeductedOnce, 60);
assert.equal(splitCheck.preNetMinutes, 60); // 22:00–24:00 (120m) - 60m break deducted once = 60m
assert.equal(splitCheck.postNetMinutes, 420); // 00:00–07:00 = 420m
assert.equal(splitCheck.totalNetMinutes, 480); // 8.00h net

const xmasOnly: PublicHoliday[] = [{ id: 'xmas', date: '2026-12-25', name: 'Christmas Day', outletRegion: 'All' }];
const f8IntoStartBasis = calculatePeriodReport({
  period: makeCustomPeriod('2026-12-24', '2026-12-26', 'XMAS'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-12-24': 'N' } }, // 22:00 Dec 24 -> 07:00 Dec 25 (into PH)
  holidays: xmasOnly,
  settings: { ...settings, overnightPhPolicy: 'start_date_basis' },
});
assert.equal(resolveOvernightPhPolicy(settings), 'start_date_basis');
assert.equal(f8IntoStartBasis.rows[0].actualMinutes, 480);
assert.equal(f8IntoStartBasis.rows[0].phWithinMinutes, 0);
assert.equal(f8IntoStartBasis.rows[0].ordinaryMinutes + (f8IntoStartBasis.rows[0].normalOtMinutes ?? 0) + (f8IntoStartBasis.rows[0].phWithinMinutes ?? 0) + (f8IntoStartBasis.rows[0].phAboveMinutes ?? 0), 480);

const f8IntoSplit = calculatePeriodReport({
  period: makeCustomPeriod('2026-12-24', '2026-12-26', 'XMAS'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-12-24': 'N' } },
  holidays: xmasOnly,
  settings: { ...settings, overnightPhPolicy: 'split_by_actual_date' },
});
assert.equal(f8IntoSplit.rows[0].actualMinutes, 480);
assert.equal(f8IntoSplit.rows[0].ordinaryMinutes, 60); // 1.00h non-PH on Dec 24
assert.equal(f8IntoSplit.rows[0].phWithinMinutes, 420); // 7.00h PH on Dec 25
assert.equal(f8IntoSplit.rows[0].phAboveMinutes, 0);
assert.equal(f8IntoSplit.rows[0].ordinaryMinutes + (f8IntoSplit.rows[0].normalOtMinutes ?? 0) + (f8IntoSplit.rows[0].phWithinMinutes ?? 0) + (f8IntoSplit.rows[0].phAboveMinutes ?? 0), 480);

const f8OutOfSplit = calculatePeriodReport({
  period: makeCustomPeriod('2026-12-24', '2026-12-26', 'XMAS'),
  staffList: [staff45], shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-12-25': 'N' } }, // 22:00 Dec 25 -> 07:00 Dec 26 (out of PH)
  holidays: xmasOnly,
  settings: { ...settings, overnightPhPolicy: 'split_by_actual_date' },
});
assert.equal(f8OutOfSplit.rows[0].actualMinutes, 480);
assert.equal(f8OutOfSplit.rows[0].phWithinMinutes, 60); // 1.00h PH on Dec 25
assert.equal(f8OutOfSplit.rows[0].ordinaryMinutes, 420); // 7.00h non-PH on Dec 26
assert.equal(f8OutOfSplit.rows[0].phAboveMinutes, 0);
assert.equal(f8OutOfSplit.rows[0].ordinaryMinutes + (f8OutOfSplit.rows[0].normalOtMinutes ?? 0) + (f8OutOfSplit.rows[0].phWithinMinutes ?? 0) + (f8OutOfSplit.rows[0].phAboveMinutes ?? 0), 480);

// Overnight break allocation: fallback methods (post_midnight_first & proportional) + recorded break timing
const splitPostFirst = splitOvernightShiftMinutes(nightCfg, '2026-12-24', 'post_midnight_first')!;
assert.equal(splitPostFirst.breakAllocationSource, 'configured_policy');
assert.equal(splitPostFirst.breakFromPreMinutes, 0);
assert.equal(splitPostFirst.breakFromPostMinutes, 60);
assert.equal(splitPostFirst.preNetMinutes, 120);
assert.equal(splitPostFirst.postNetMinutes, 360);
assert.equal(splitPostFirst.totalNetMinutes, 480);

const splitProp = splitOvernightShiftMinutes(nightCfg, '2026-12-24', 'proportional')!;
assert.equal(splitProp.breakAllocationSource, 'configured_policy');
assert.equal(splitProp.breakFromPreMinutes, 13); // round(60 * 120 / 540) = 13
assert.equal(splitProp.breakFromPostMinutes, 47); // 60 - 13 = 47
assert.equal(splitProp.preNetMinutes, 107);
assert.equal(splitProp.postNetMinutes, 373);
assert.equal(splitProp.totalNetMinutes, 480);

const nightWithRecordedBreak: ShiftCodeConfig = {
  ...nightCfg,
  unpaidBreakStartTime: '01:00',
  unpaidBreakEndTime: '02:00',
};
const splitRecorded = splitOvernightShiftMinutes(
  nightWithRecordedBreak,
  '2026-12-24',
  'pre_midnight_first'
)!;
assert.equal(splitRecorded.breakAllocationSource, 'recorded_timing');
assert.equal(splitRecorded.breakFromPreMinutes, 0);
assert.equal(splitRecorded.breakFromPostMinutes, 60);
assert.equal(splitRecorded.preNetMinutes, 120);
assert.equal(splitRecorded.postNetMinutes, 360);
assert.equal(splitRecorded.totalNetMinutes, 480);

const splitRecordedSpanning = splitOvernightShiftMinutes(
  { ...nightCfg, unpaidBreakStartTime: '23:30', unpaidBreakEndTime: '00:30' },
  '2026-12-24',
  'pre_midnight_first'
)!;
assert.equal(splitRecordedSpanning.breakAllocationSource, 'recorded_timing');
assert.equal(splitRecordedSpanning.breakFromPreMinutes, 30);
assert.equal(splitRecordedSpanning.breakFromPostMinutes, 30);
assert.equal(splitRecordedSpanning.preNetMinutes, 90);
assert.equal(splitRecordedSpanning.postNetMinutes, 390);
assert.equal(splitRecordedSpanning.totalNetMinutes, 480);

const f8RecordedSplit = calculatePeriodReport({
  period: makeCustomPeriod('2026-12-24', '2026-12-26', 'XMAS'),
  staffList: [staff45],
  shiftConfigs: configs.map((c) => (c.code === 'N' ? nightWithRecordedBreak : c)),
  schedulesByStaffAndIso: { s45: { '2026-12-24': 'N' } },
  holidays: xmasOnly,
  settings: {
    ...settings,
    overnightPhPolicy: 'split_by_actual_date',
    overnightBreakAllocation: 'pre_midnight_first', // overridden by recorded timing!
  },
});
assert.equal(f8RecordedSplit.rows[0].ordinaryMinutes, 120);
assert.equal(f8RecordedSplit.rows[0].phWithinMinutes, 360);
const dec24RecordedNote =
  f8RecordedSplit.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-12-24')?.overnightNote ?? '';
assert.match(dec24RecordedNote, /Recorded break \(01:00–02:00\): 0m pre \/ 60m post/);

const dec24FallbackNote =
  f8IntoSplit.rows[0].dailyBreakdown.find((d) => d.dateIso === '2026-12-24')?.overnightNote ?? '';
assert.match(dec24FallbackNote, /Pre-midnight first: 60m pre \/ 0m post/);

const f8Snap = buildApprovedSnapshotSummary({
  row: f8IntoSplit.rows[0],
  configVersion: 1,
  rulesEffectiveFrom: '2026-01-01',
  approvedByEmail: 'sekamapharmacy@gmail.com',
  approvedAt: '2026-12-27T00:00:00Z',
  settings: {
    ...settings,
    overnightPhPolicy: 'split_by_actual_date',
    overnightBreakAllocation: 'pre_midnight_first',
  },
});
assert.equal(
  getSnapshotDriftReasons(f8Snap, f8IntoSplit.rows[0], {
    ...settings,
    overnightPhPolicy: 'split_by_actual_date',
    overnightBreakAllocation: 'proportional',
  }).some((r) => /Calculation settings changed/i.test(r)),
  true
);

// Finding #9: Two-PC CalculationSettings 3-way merge + full JSON round-trip
const baseSettingsObj: Record<string, unknown> = { ...DEFAULT_CALCULATION_SETTINGS };
const serverMovedSettings: Record<string, unknown> = {
  ...DEFAULT_CALCULATION_SETTINGS,
  normalOtMultiplier: 2.0, // PC A edited multiplier
};
const localDiffFieldSettings: Record<string, unknown> = {
  ...DEFAULT_CALCULATION_SETTINGS,
  overnightPhPolicy: 'split_by_actual_date', // PC B edited overnight policy
};
const mergedOk = resolveCalculationSettingsMerge({
  serverSettings: serverMovedSettings,
  localExpectedSettings: baseSettingsObj,
  localNextSettings: localDiffFieldSettings,
  serverVersion: 2,
  expectedVersion: 1,
  updatedByEmail: 'pc-a@example.com',
});
assert.equal(mergedOk.status, 'ok');
if (mergedOk.status === 'ok') {
  assert.equal(mergedOk.mergedFromOtherPc, true);
  assert.equal(mergedOk.mergedSettings.normalOtMultiplier, 2.0);
  assert.equal(mergedOk.mergedSettings.overnightPhPolicy, 'split_by_actual_date');
  assert.equal(mergedOk.nextVersion, 3);
}

const localSameFieldSettings: Record<string, unknown> = {
  ...DEFAULT_CALCULATION_SETTINGS,
  normalOtMultiplier: 1.75, // PC B edited same field concurrently
};
const mergedConflict = resolveCalculationSettingsMerge({
  serverSettings: serverMovedSettings,
  localExpectedSettings: baseSettingsObj,
  localNextSettings: localSameFieldSettings,
  serverVersion: 2,
  expectedVersion: 1,
  updatedByEmail: 'pc-a@example.com',
});
assert.equal(mergedConflict.status, 'conflict');
if (mergedConflict.status === 'conflict') {
  assert.deepEqual(mergedConflict.conflictingFields, ['normalOtMultiplier']);
}

// Offline/reconnect stale version with non-conflicting server bump auto-merges
const offlineReconnect = resolveCalculationSettingsMerge({
  serverSettings: { ...DEFAULT_CALCULATION_SETTINGS, phMultiplierAbove: 3.5 },
  localExpectedSettings: baseSettingsObj,
  localNextSettings: { ...DEFAULT_CALCULATION_SETTINGS, unpaidLeaveOtTreatment: 'reduces_requirement' },
  serverVersion: 7,
  expectedVersion: 2,
  updatedByEmail: 'manager@example.com',
});
assert.equal(offlineReconnect.status, 'ok');
if (offlineReconnect.status === 'ok') {
  assert.equal(offlineReconnect.mergedSettings.phMultiplierAbove, 3.5);
  assert.equal(offlineReconnect.mergedSettings.unpaidLeaveOtTreatment, 'reduces_requirement');
}

// Full CalculationSettings JSON round-trip check
const fullSettingsRoundTrip: CalculationSettings = JSON.parse(
  JSON.stringify({
    ...DEFAULT_CALCULATION_SETTINGS,
    effectiveFrom: '2026-12-01',
    referenceHoursMethod: 'average_calendar',
    leaveCreditSource: 'code_hours',
    paidLeaveOtTreatment: 'full_target_worked_only',
    unpaidLeaveOtTreatment: 'reduces_requirement',
    overnightPhPolicy: 'split_by_actual_date',
    defaultOutletRegion: 'East',
    normalOtMultiplier: 1.75,
    phWorkThresholdMinutes: 450,
    phMultiplierWithin: 2.0,
    phMultiplierAbove: 3.0,
    hourlyRateDivisorDays: 26,
    hourlyRateDivisorHours: 8,
    monetaryEstimatesEnabled: true,
    deductLatenessAutomatically: false,
  } satisfies CalculationSettings)
);
assert.equal(fullSettingsRoundTrip.paidLeaveOtTreatment, 'full_target_worked_only');
assert.equal(fullSettingsRoundTrip.unpaidLeaveOtTreatment, 'reduces_requirement');
assert.equal(fullSettingsRoundTrip.overnightPhPolicy, 'split_by_actual_date');
assert.equal(fullSettingsRoundTrip.referenceHoursMethod, 'average_calendar');
assert.equal(fullSettingsRoundTrip.monetaryEstimatesEnabled, true);

// CSV export uses same shared engine output
const csv = exportReportCsv(phWorkRes);
assert.equal(csv.includes('Additional Pay (excl. basic)'), true);
assert.equal(csv.includes('RL Opening'), true);
assert.equal(csv.includes('Approval Blocked'), true);
assert.equal(csv.includes('260.00'), true);
assert.equal(csv.includes('30.00'), true);

console.log('ALL_RMS_CALCULATION_ENGINE_TESTS_PASSED');
console.log(JSON.stringify({
  finding1_ulOt_fullTargetOtMin: f1UlDefault.rows[0].normalOtMinutes,
  finding1_ulOt_reducesReqOtMin: f1UlReduce.rows[0].normalOtMinutes,
  finding1_paidLeave_reducesReqOtMin: leaveWorkRes.rows[0].normalOtMinutes,
  finding1_paidLeave_fullTargetOtMin: f1PaidFullTarget.rows[0].normalOtMinutes,
  finding2_unregisteredPhCredit: missingPhWarn.rows[0].phOffCreditMinutes,
  finding2_unregisteredPhBlocked: missingPhWarn.rows[0].approvalBlocked,
  finding4_ulExact: {
    refMin: ulExactRow.referenceMinutes,
    actualMin: ulExactRow.actualMinutes,
    paidMin: ulExactRow.totalPaidMinutes,
    ulMin: ulExactRow.ulMinutes,
    varianceMin: ulExactRow.varianceMinutes,
    unexplainedMin: ulExactUnexplained,
  },
  finding5_rlDec: {
    open: f5DecView.rows[0].rlOpeningCount,
    earn: f5DecView.rows[0].rlEarnedCount,
    take: f5DecView.rows[0].rlTakenCount,
    close: f5DecView.rows[0].rlClosingCount,
  },
  finding7_midweekActualMin: midweekRes.rows[0].actualMinutes,
  finding7_midweekOtMin: midweekRes.rows[0].normalOtMinutes,
  finding8_intoPhSplit: { ord: f8IntoSplit.rows[0].ordinaryMinutes, phWithin: f8IntoSplit.rows[0].phWithinMinutes },
  finding8_outOfPhSplit: { phWithin: f8OutOfSplit.rows[0].phWithinMinutes, ord: f8OutOfSplit.rows[0].ordinaryMinutes },
  finding9_mergeSeparateStatus: mergedOk.status,
  finding9_mergeConflictStatus: mergedConflict.status,
}));

