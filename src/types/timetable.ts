export type ShiftCode =
  | 'F'
  | 'F1'
  | 'F2'
  | 'M'
  | 'M5'
  | 'MH'
  | 'M1'
  | 'M2'
  | 'N'
  | 'N5'
  | 'NH'
  | 'N1'
  | 'N2'
  | 'RD'
  | 'AL'
  | 'AL1'
  | 'UL'
  | 'UL1'
  | 'MC'
  | 'MC1'
  | 'SL'
  | 'SL1'
  | 'PH'
  | 'PH1'
  | 'PH2'
  | 'RL'
  | 'RL1'
  | 'RL2'
  | 'NA';

export type CodeColorGroup =
  | 'full'
  | 'morning'
  | 'night'
  | 'rest'
  | 'leave'
  | 'holiday';

export type ShiftCalculationCategory =
  | 'working_shift'
  | 'paid_leave'
  | 'unpaid_leave'
  | 'rest_day'
  | 'public_holiday_off'
  | 'replacement_leave'
  | 'not_applicable';

export type LeaveCreditSource = 'code_hours' | 'scheduled_hours';

export interface ShiftCodeConfig {
  code: ShiftCode;
  groupLabel: string;
  colorGroup: CodeColorGroup; // Presentation colour ONLY, separate from category
  meaning: string;
  // Legacy decimal-hour fields preserved verbatim during migration
  workingHours: number | null;
  paidHours: number | null;
  ruleNotes: string;
  // Extended RMS calculation fields (integer minutes internally)
  category?: ShiftCalculationCategory | null;
  grossMinutes?: number | null;
  unpaidBreakMinutes?: number | null;
  unpaidBreakStartTime?: string; // Optional recorded break start HH:MM
  unpaidBreakEndTime?: string; // Optional recorded break end HH:MM
  netWorkingMinutes?: number | null;
  startTime?: string; // Optional HH:MM
  endTime?: string; // Optional HH:MM
  isOvernight?: boolean;
  leaveCreditMinutes?: number | null;
  absenceMinutes?: number | null; // For UL / UL1 duration tracking
  leaveCreditSource?: LeaveCreditSource | null; // Optional per-code override
}

export type WeekdayKey = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export interface WeekdayScheduleTemplate {
  id: string;
  effectiveFrom: string; // YYYY-MM-DD
  minutesByDay: Record<WeekdayKey, number | null>;
  weeklyMinutes: number;
  notes?: string;
}

export type StaffPosition =
  | 'PhDirector'
  | 'PhIC'
  | 'Pharmacist Assistant'
  | 'Health Advisor'
  | 'Customer Executive';

export type StaffStatus =
  | 'Confirmed'
  | 'Unconfirmed'
  | 'Newly Join'
  | 'Resign Notice';

export type StatusQualifier = 'Since:' | 'From:' | 'Last day:' | '';

export type WeeklyHoursOption = '40hr' | '45hr' | 'Other';

export interface StaffMember {
  id: string;
  rowNum: string;
  staffCode: string;
  fullName: string;
  nickName: string;
  position: StaffPosition;
  status: StaffStatus;
  statusQualifier: StatusQualifier;
  statusDate: string; // Display/status date ONLY — never used as joining date
  weeklyHours: WeeklyHoursOption;
  active: boolean;
  // Extended RMS fields
  customWeeklyHours?: number | null; // Numeric weekly hours (used for Other or explicit override)
  outletRegion?: string; // Matches holiday outlet/region or 'All'
  employmentStartDate?: string; // YYYY-MM-DD explicit joining date
  employmentLastDay?: string; // YYYY-MM-DD explicit inclusive last working day
  scheduleTemplates?: WeekdayScheduleTemplate[]; // Effective-dated Sun–Sat templates
  basicMonthlySalary?: number | null; // Strictly for optional monetary estimate only
}

export type ApprovalState = 'Pending' | 'Approved' | 'Needs Review';

export interface ReferenceHoursOverride {
  staffId: string;
  periodKey: string;
  overrideMinutes: number;
  calculatedMinutes: number;
  reason: string;
  approvedByEmail: string;
  approvedAt: string; // ISO timestamp
}

export interface ApprovalOverrideRecord {
  reason: string;
  approvedByEmail: string;
  approvedAt: string; // ISO timestamp
  overriddenBlockers: string[];
}

export interface CompactSnapshotDay {
  d: string; // YYYY-MM-DD
  c: string; // ShiftCode | ''
  a: number | null; // actualMinutes
  l: number | null; // paidLeaveMinutes
  p: number | null; // phOffCreditMinutes
  u: number | null; // unpaidMinutes
  o: number; // ordinaryMinutes
  n: number; // normalOtMinutes
  w: number; // phWithinMinutes
  x: number; // phAboveMinutes
  r?: string; // rlStatus
}

export interface PeriodReportSnapshotSummary {
  periodKey: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  referenceMethod: ReferenceHoursMethod;
  referenceMinutes: number | null;
  calculatedReferenceMinutes: number | null;
  referenceOverridden: boolean;
  actualMinutes: number | null;
  paidLeaveMinutes: number | null;
  phOffCreditMinutes: number | null;
  totalPaidMinutes: number | null;
  varianceMinutes: number | null;
  varianceExplanation: string;
  ulOccurrences: number;
  ulMinutes: number | null;
  normalOtMinutes: number | null;
  phWithinMinutes: number | null;
  phAboveMinutes: number | null;
  rlOpeningCount?: number;
  rlEarnedCount: number;
  rlTakenCount: number;
  rlClosingCount?: number;
  rlBalanceCount: number;
  latenessMinutes: number;
  status: 'ok' | 'needs_configuration' | 'provisional';
  configVersion: number;
  rulesEffectiveFrom: string;
  approvedAt: string;
  approvedByEmail: string;
  // Strengthened snapshot fields for full drift detection & historical audit
  settingsSnapshot?: CalculationSettings;
  basicMonthlySalarySnapshot?: number | null;
  monetaryEstimateSnapshot?: {
    hourlyRate: number;
    basicMonthlySalary: number;
    divisorDays: number;
    divisorHours: number;
    normalOtAdditional: number;
    phWithinAdditional: number;
    phAboveAdditional: number;
    totalAdditionalPayment: number;
    label: 'Additional payment (excludes basic salary)';
  } | null;
  dailyBreakdownSnapshot?: CompactSnapshotDay[];
  approvalOverride?: ApprovalOverrideRecord | null;
}

export interface PeriodApprovalRecord {
  approval: ApprovalState;
  approvedSnapshot?: PeriodReportSnapshotSummary | null;
  needsReviewReason?: string;
  approvalOverride?: ApprovalOverrideRecord | null;
}

export interface StaffMonthMeta {
  approval: ApprovalState;
  remarks: string;
  latenessMinutes?: number; // Non-negative manual monthly minutes
  referenceOverride?: ReferenceHoursOverride | null;
  approvedSnapshot?: PeriodReportSnapshotSummary | null;
  needsReviewReason?: string;
  // Keyed by exact periodKey so custom reports never overwrite another period's approval
  periodApprovals?: Record<string, PeriodApprovalRecord>;
  approvalOverride?: ApprovalOverrideRecord | null;
}

export interface PublicHoliday {
  id: string;
  date: string; // YYYY-MM-DD (applicable / observed date)
  actualDate?: string; // YYYY-MM-DD (optional original date if observed differs)
  name: string;
  outletRegion?: string; // 'All' or specific outlet/region name
  isSamplePlaceholder?: boolean;
}

export type ReferenceHoursMethod = 'weekday_template' | 'average_calendar';

export type LeaveOtTreatment = 'reduces_requirement' | 'full_target_worked_only';
export type PaidLeaveOtTreatment = 'reduces_requirement' | 'full_target_worked_only';
export type UnpaidLeaveOtTreatment = 'full_target_worked_only' | 'reduces_requirement';
export type OvernightPhPolicy = 'start_date_basis' | 'split_by_actual_date';
export type OvernightBreakAllocationMethod =
  | 'pre_midnight_first'
  | 'post_midnight_first'
  | 'proportional';

export interface CalculationSettings {
  effectiveFrom: string; // YYYY-MM-DD
  referenceHoursMethod: ReferenceHoursMethod;
  leaveCreditSource: LeaveCreditSource;
  normalOtMultiplier: number; // Default 1.5
  phWorkThresholdMinutes: number; // Default 480 (8 hours)
  phMultiplierWithin: number; // Default 2
  phMultiplierAbove: number; // Default 3
  // Legacy combined field preserved for backward compatibility with existing Firestore docs
  leaveOtTreatment: LeaveOtTreatment;
  // Explicit separate settings (take precedence over legacy leaveOtTreatment)
  paidLeaveOtTreatment?: PaidLeaveOtTreatment;
  unpaidLeaveOtTreatment?: UnpaidLeaveOtTreatment;
  overnightPhPolicy?: OvernightPhPolicy;
  overnightBreakAllocation?: OvernightBreakAllocationMethod;
  monetaryEstimatesEnabled: boolean;
  hourlyRateDivisorDays: number; // Default 26
  hourlyRateDivisorHours: number; // Default 8
  defaultOutletRegion: string; // Default 'All'
  deductLatenessAutomatically: boolean; // Default false
}

export interface BalancingPeriodException {
  id: string;
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  staffIds: string[]; // Affected staff IDs
  combinedReferenceMinutes: number;
  reason: string;
  approvedByEmail: string;
  approvedAt: string; // ISO timestamp
}

export interface ReplacementLeaveLink {
  id: string;
  staffId: string;
  holidayId: string;
  holidayDate: string; // YYYY-MM-DD (rest-day PH date where earned)
  takenDate?: string; // YYYY-MM-DD (date RL is taken)
  notes?: string;
}

export interface DateScheduleOverride {
  id: string;
  staffId: string;
  date: string; // YYYY-MM-DD
  scheduledMinutes: number;
  reason: string;
  approvedByEmail: string;
  approvedAt: string; // ISO timestamp
}

export interface ReportingPeriod {
  mode: 'calendar_month' | 'custom';
  label: string; // e.g. 'DEC26' or '2026-12'
  periodKey: string; // e.g. '2026-12' or '2026-11-26_2026-12-25'
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
}

export type ActiveTab =
  | 'timetable'
  | 'codes'
  | 'reports'
  | 'staff'
  | 'holidays'
  | 'access';

export type UserRole = 'manager' | 'staff';

export interface AuthorizedUserEntry {
  emailKey: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
}

export interface MonthDocData {
  monthKey: string;
  // Keys inside each staff row are ISO dates (YYYY-MM-DD). Legacy day numbers ('1'..'31') are auto-migrated on load.
  schedules: Record<string, Record<string, ShiftCode | ''>>;
  staffMonthMeta: Record<string, StaffMonthMeta>;
  monthRemarks: string;
  version: number;
  updatedByEmail: string;
  updatedByName: string;
}

export interface WorkspaceConfigData {
  staff: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  holidays: PublicHoliday[];
  calculationSettings?: CalculationSettings;
  calculationRuleHistory?: CalculationSettings[];
  balancingPeriods?: BalancingPeriodException[];
  replacementLeaveLinks?: ReplacementLeaveLink[];
  dateScheduleOverrides?: DateScheduleOverride[];
  version: number;
  updatedByEmail: string;
  updatedByName: string;
}

export interface ConflictDetail {
  kind: 'shift' | 'staffApproval' | 'staffRemarks' | 'monthRemarks' | 'config';
  monthKey: string;
  title: string;
  yourValue: string;
  serverValue: string;
  serverVersion: number;
  updatedByEmail: string;
  retryForce: () => Promise<void>;
}

export interface AppState {
  selectedMonth: string; // YYYY-MM
  staff: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  schedules: Record<string, Record<string, Record<string, ShiftCode | ''>>>;
  staffMonthMeta: Record<string, Record<string, StaffMonthMeta>>;
  monthRemarks: Record<string, string>;
  holidays: PublicHoliday[];
  calculationSettings: CalculationSettings;
}
