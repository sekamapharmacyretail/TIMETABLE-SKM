import {
  AppState,
  CalculationSettings,
  CodeColorGroup,
  PublicHoliday,
  ShiftCalculationCategory,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
} from '../types/timetable';

export const SPREADSHEET_SHIFT_CODES: ShiftCode[] = [
  'F',
  'F1',
  'F2',
  'M',
  'M5',
  'MH',
  'M1',
  'M2',
  'N',
  'N5',
  'NH',
  'N1',
  'N2',
  'RD',
  'AL',
  'AL1',
  'UL',
  'UL1',
  'MC',
  'MC1',
  'SL',
  'SL1',
  'PH',
  'PH1',
  'PH2',
  'RL',
  'RL1',
  'RL2',
  'NA',
];

export const DEFAULT_CALCULATION_SETTINGS: CalculationSettings = {
  effectiveFrom: '2026-01-01',
  referenceHoursMethod: 'weekday_template',
  leaveCreditSource: 'code_hours',
  normalOtMultiplier: 1.5,
  phWorkThresholdMinutes: 480, // 8 hours
  phMultiplierWithin: 2,
  phMultiplierAbove: 3,
  leaveOtTreatment: 'reduces_requirement',
  paidLeaveOtTreatment: 'reduces_requirement',
  unpaidLeaveOtTreatment: 'full_target_worked_only',
  overnightPhPolicy: 'start_date_basis',
  overnightBreakAllocation: 'pre_midnight_first',
  monetaryEstimatesEnabled: false,
  hourlyRateDivisorDays: 26,
  hourlyRateDivisorHours: 8,
  defaultOutletRegion: 'All',
  deductLatenessAutomatically: false,
};

export function suggestRmsCategoryForCode(
  code: ShiftCode
): ShiftCalculationCategory {
  if (
    code === 'F' ||
    code === 'F1' ||
    code === 'F2' ||
    code === 'M' ||
    code === 'M5' ||
    code === 'MH' ||
    code === 'M1' ||
    code === 'M2' ||
    code === 'N' ||
    code === 'N5' ||
    code === 'NH' ||
    code === 'N1' ||
    code === 'N2'
  ) {
    return 'working_shift';
  }
  if (code === 'RD') return 'rest_day';
  if (code === 'NA') return 'not_applicable';
  if (code === 'UL' || code === 'UL1') return 'unpaid_leave';
  if (
    code === 'AL' ||
    code === 'AL1' ||
    code === 'MC' ||
    code === 'MC1' ||
    code === 'SL' ||
    code === 'SL1'
  ) {
    return 'paid_leave';
  }
  if (code === 'PH' || code === 'PH1' || code === 'PH2') {
    return 'public_holiday_off';
  }
  return 'replacement_leave';
}

function inferGroupMeta(code: ShiftCode): {
  groupLabel: string;
  colorGroup: CodeColorGroup;
} {
  if (code.startsWith('F')) {
    return { groupLabel: 'F-Series', colorGroup: 'full' };
  }
  if (code.startsWith('M') && code !== 'MC' && code !== 'MC1') {
    return { groupLabel: 'M-Series', colorGroup: 'morning' };
  }
  if (code.startsWith('N') && code !== 'NA') {
    return { groupLabel: 'N-Series', colorGroup: 'night' };
  }
  if (code === 'RD' || code === 'NA') {
    return { groupLabel: 'RD / NA', colorGroup: 'rest' };
  }
  if (
    code.startsWith('AL') ||
    code.startsWith('UL') ||
    code.startsWith('MC') ||
    code.startsWith('SL')
  ) {
    return { groupLabel: 'AL / UL / MC / SL', colorGroup: 'leave' };
  }
  return { groupLabel: 'PH / RL', colorGroup: 'holiday' };
}

export const INITIAL_SHIFT_CONFIGS: ShiftCodeConfig[] =
  SPREADSHEET_SHIFT_CODES.map((code) => {
    const { groupLabel, colorGroup } = inferGroupMeta(code);
    return {
      code,
      groupLabel,
      colorGroup,
      meaning: '',
      workingHours: null,
      paidHours: null,
      ruleNotes: '',
      category: null,
      grossMinutes: null,
      unpaidBreakMinutes: null,
      netWorkingMinutes: null,
      leaveCreditMinutes: null,
      absenceMinutes: null,
      leaveCreditSource: null,
    };
  });

// Strictly fictional sample staff — no real personal data from the spreadsheet.
// Note: statusDate is display-only and NEVER used as employmentStartDate.
export const INITIAL_FICTIONAL_STAFF: StaffMember[] = [
  {
    id: 'staff-1',
    rowNum: '1',
    staffCode: 'SP-01',
    fullName: 'Mei Ling Tan (Sample)',
    nickName: 'MEI LING',
    position: 'PhIC',
    status: 'Confirmed',
    statusQualifier: 'Since:',
    statusDate: '01/03/2023',
    weeklyHours: '40hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-2',
    rowNum: '2',
    staffCode: 'SP-02',
    fullName: 'Aiman Hakim Bin Razak (Sample)',
    nickName: 'AIMAN',
    position: 'Pharmacist Assistant',
    status: 'Confirmed',
    statusQualifier: 'Since:',
    statusDate: '15/06/2022',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-3',
    rowNum: '3',
    staffCode: 'SP-03',
    fullName: 'Dayang Nurul Afiqah (Sample)',
    nickName: 'NURUL',
    position: 'Pharmacist Assistant',
    status: 'Confirmed',
    statusQualifier: 'Since:',
    statusDate: '01/09/2024',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-4',
    rowNum: '4',
    staffCode: 'SP-04',
    fullName: 'Kelvin Wong Kah Wai (Sample)',
    nickName: 'KELVIN',
    position: 'Health Advisor',
    status: 'Unconfirmed',
    statusQualifier: 'From:',
    statusDate: '01/10/2026',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-5',
    rowNum: '5',
    staffCode: 'SP-05',
    fullName: 'Priya Nair A/P Suresh (Sample)',
    nickName: 'PRIYA',
    position: 'Pharmacist Assistant',
    status: 'Newly Join',
    statusQualifier: 'From:',
    statusDate: '12/10/2026',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-6',
    rowNum: '6',
    staffCode: 'SP-06',
    fullName: 'Jason Anak Banting (Sample)',
    nickName: 'JASON',
    position: 'Customer Executive',
    status: 'Confirmed',
    statusQualifier: 'Since:',
    statusDate: '01/02/2024',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-7',
    rowNum: '7',
    staffCode: 'SP-07',
    fullName: 'Faridah Binti Roslan (Sample)',
    nickName: 'FARIDAH',
    position: 'Health Advisor',
    status: 'Resign Notice',
    statusQualifier: 'Last day:',
    statusDate: '27/11/2026',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
  {
    id: 'staff-8',
    rowNum: 'A',
    staffCode: 'SP-A',
    fullName: 'Daniel Lau Chi Hao (Sample HQ)',
    nickName: 'DANIEL (HQ)',
    position: 'PhDirector',
    status: 'Confirmed',
    statusQualifier: 'Since:',
    statusDate: '01/01/2021',
    weeklyHours: '45hr',
    active: true,
    outletRegion: 'All',
  },
];

export const INITIAL_SAMPLE_HOLIDAYS: PublicHoliday[] = [
  {
    id: 'ph-oct-1',
    date: '2026-10-10',
    name: 'Sample Holiday A (Edit via Date Data)',
    outletRegion: 'All',
    isSamplePlaceholder: true,
  },
  {
    id: 'ph-nov-1',
    date: '2026-11-08',
    name: 'Sample Holiday B (Edit via Date Data)',
    outletRegion: 'All',
    isSamplePlaceholder: true,
  },
  {
    id: 'ph-dec-1',
    date: '2026-12-25',
    name: 'Christmas Day (Sample — Verify in Public Holidays)',
    outletRegion: 'All',
    isSamplePlaceholder: true,
  },
  {
    id: 'ph-jan-1',
    date: '2027-01-01',
    name: 'New Year’s Day (Sample — Verify in Public Holidays)',
    outletRegion: 'All',
    isSamplePlaceholder: true,
  },
];

function buildSampleMonthSchedule(
  year: number,
  monthZeroIndexed: number,
  staffList: StaffMember[],
  holidays: PublicHoliday[]
): Record<string, Record<string, ShiftCode | ''>> {
  const daysInMonth = new Date(Date.UTC(year, monthZeroIndexed + 1, 0)).getUTCDate();
  const mm = String(monthZeroIndexed + 1).padStart(2, '0');
  const holidayDays = new Set(
    holidays
      .filter((h) => {
        const [hy, hm] = h.date.split('-').map(Number);
        return hy === year && hm === monthZeroIndexed + 1;
      })
      .map((h) => Number(h.date.split('-')[2]))
  );

  const patterns: ShiftCode[][] = [
    ['M', 'M', 'F', 'M', 'M', 'RD', 'M1', 'F', 'M', 'M', 'RD', 'M', 'M5', 'F', 'M', 'RD', 'M', 'M', 'M', 'F', 'RD', 'M1', 'M', 'M', 'F', 'RD', 'M', 'M', 'MH', 'F', 'M'],
    ['F', 'N', 'RD', 'M', 'F', 'N', 'F', 'RD', 'M', 'N', 'N1', 'F', 'RD', 'M', 'N', 'F', 'F1', 'RD', 'N', 'M', 'F', 'RD', 'N', 'N', 'F', 'M', 'RD', 'N', 'F', 'M', 'RD'],
    ['N', 'N', 'M', 'RD', 'F', 'N', 'N', 'M', 'RD', 'N5', 'N', 'M', 'F', 'RD', 'N', 'N', 'M', 'F', 'RD', 'N', 'N2', 'M', 'F', 'RD', 'N', 'M', 'F', 'RD', 'N', 'N', 'M'],
    ['M1', 'F', 'M', 'N', 'RD', 'M', 'F', 'M', 'N', 'RD', 'M', 'F2', 'M', 'N', 'RD', 'M', 'F', 'M', 'N', 'RD', 'M', 'F', 'M', 'RD', 'N', 'M', 'F', 'M', 'RD', 'N', 'M'],
    ['F', 'M', 'N', 'RD', 'M', 'F', 'N', 'RD', 'M', 'F', 'M', 'N', 'RD', 'F', 'M', 'N', 'RD', 'M', 'F', 'N', 'RD', 'M', 'F', 'M', 'RD', 'N', 'F', 'M', 'RD', 'F', 'N'],
    ['M', 'RD', 'F', 'N', 'M', 'F', 'RD', 'N', 'M', 'F', 'RD', 'M', 'N', 'F', 'RD', 'M', 'N', 'F', 'RD', 'M', 'N', 'F', 'RD', 'M', 'N', 'F', 'RD', 'M', 'N', 'F', 'RD'],
    ['M', 'M', 'RD', 'F', 'M', 'M', 'RD', 'F', 'M', 'RD', 'M', 'F', 'M', 'RD', 'M', 'F', 'M', 'RD', 'M', 'M', 'RD', 'F', 'M', 'M', 'RD', 'F', 'NA', 'NA', 'NA', 'NA', 'NA'],
    ['F', 'F', 'M', 'M', 'RD', 'F', 'F', 'M', 'RD', 'F', 'F', 'M', 'M', 'RD', 'F', 'M', 'F', 'RD', 'F', 'F', 'M', 'RD', 'F', 'M', 'F', 'RD', 'F', 'M', 'F', 'RD', 'F'],
  ];

  const monthSchedule: Record<string, Record<string, ShiftCode | ''>> = {};

  staffList.forEach((member, idx) => {
    const row: Record<string, ShiftCode | ''> = {};
    const pattern = patterns[idx % patterns.length];

    for (let day = 1; day <= daysInMonth; day++) {
      let code: ShiftCode | '' = pattern[(day - 1) % pattern.length];

      if (holidayDays.has(day)) {
        code = idx % 3 === 0 ? 'PH' : idx % 3 === 1 ? 'PH1' : 'RL';
      } else if (idx === 1 && day === 14) {
        code = 'AL';
      } else if (idx === 2 && day === 18) {
        code = 'MC';
      } else if (idx === 3 && day === 22) {
        code = 'AL1';
      } else if (idx === 4 && day === 11) {
        code = 'SL';
      } else if (idx === 5 && day === 19) {
        code = 'UL';
      } else if (idx === 6 && monthZeroIndexed === 10 && day >= 28) {
        code = 'NA';
      }

      const iso = `${year}-${mm}-${String(day).padStart(2, '0')}`;
      row[iso] = code;
    }

    monthSchedule[member.id] = row;
  });

  return monthSchedule;
}

function buildInitialMonthMeta(
  staffList: StaffMember[]
): Record<string, StaffMonthMeta> {
  const meta: Record<string, StaffMonthMeta> = {};
  staffList.forEach((s, idx) => {
    meta[s.id] = {
      approval: idx === 0 || idx === 7 ? 'Approved' : 'Pending',
      remarks:
        s.status === 'Resign Notice'
          ? 'Sample note: Last day 27/11/2026'
          : '',
      latenessMinutes: 0,
    };
  });
  return meta;
}

export function createInitialAppState(): AppState {
  const staff = INITIAL_FICTIONAL_STAFF;
  const holidays = INITIAL_SAMPLE_HOLIDAYS;

  return {
    selectedMonth: '2026-11',
    staff,
    shiftConfigs: INITIAL_SHIFT_CONFIGS,
    schedules: {
      '2026-10': buildSampleMonthSchedule(2026, 9, staff, holidays),
      '2026-11': buildSampleMonthSchedule(2026, 10, staff, holidays),
      '2026-12': buildSampleMonthSchedule(2026, 11, staff, holidays),
    },
    staffMonthMeta: {
      '2026-10': buildInitialMonthMeta(staff),
      '2026-11': buildInitialMonthMeta(staff),
      '2026-12': buildInitialMonthMeta(staff),
    },
    monthRemarks: {
      '2026-10': 'Sample OCT26 timetable — configure shift categories and weekday templates to activate full RMS calculations.',
      '2026-11': 'Sample NOV26 timetable — click to highlight, Ctrl+C / Ctrl+V to copy & paste.',
      '2026-12': 'Sample DEC26 timetable — configure shift categories and weekday templates to activate full RMS calculations.',
    },
    holidays,
    calculationSettings: DEFAULT_CALCULATION_SETTINGS,
  };
}
