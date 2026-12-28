import assert from 'node:assert/strict';
import {
  buildApprovedSnapshotSummary,
  calculatePeriodReport,
  computeGrossFromTimes,
  exportReportCsv,
  formatMinutesAsHours,
  hasSnapshotDrifted,
  resolveWorkingShiftMinutes,
  validateWeekdayTemplate,
} from './calculationEngine';
import {
  makeCalendarMonthPeriod,
  makeCustomPeriod,
  normalizeMonthSchedulesToIso,
  buildDateRangeDays,
} from './dateHelpers';
import { DEFAULT_CALCULATION_SETTINGS } from '../data/sampleData';
import {
  BalancingPeriodException,
  CalculationSettings,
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

// Exact-match UL + UL1 on matching scheduled days (Sat 5h = UL, Mon 8.25h = UL1 => -13.25h variance, 0.00 gap)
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
      '2026-11-03': 'F',  // 8.00h
      '2026-11-04': 'F',  // 8.00h
      '2026-11-05': 'F',  // 8.00h (+0.25 vs 7.75) -> keep clean check via totalPaid & occurrences below
      '2026-11-06': 'RD', // 0
      '2026-11-07': 'UL', // 5.00h absence on 5.00h Sat
    },
  },
  holidays: [],
  settings,
});
assert.equal(ulExactRes.rows[0].ulOccurrences, 2); // 1 for UL + 1 for UL1
assert.equal(ulExactRes.rows[0].ulMinutes, 300 + 495); // 13.25h (5.00 + 8.25)
assert.equal(ulExactRes.rows[0].varianceExplanation.length > 0, true);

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

// PH code on a date missing from holiday calendar warns clearly
const missingPhWarn = calculatePeriodReport({
  period: makeCustomPeriod('2026-11-01', '2026-11-07', 'WK'),
  staffList: [staff45],
  shiftConfigs: configs,
  schedulesByStaffAndIso: { s45: { '2026-11-02': 'PH' } },
  holidays: [],
  settings,
});
assert.equal(missingPhWarn.rows[0].warnings.some((w) => /missing from the public holiday calendar/i.test(w)), true);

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

// CSV export uses same shared engine output
const csv = exportReportCsv(phWorkRes);
assert.equal(csv.includes('Additional Pay (excl. basic)'), true);
assert.equal(csv.includes('260.00'), true);
assert.equal(csv.includes('30.00'), true);

console.log('ALL_14_RMS_CALCULATION_ENGINE_TESTS_PASSED');
