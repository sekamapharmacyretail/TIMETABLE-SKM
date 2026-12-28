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

export interface ShiftCodeConfig {
  code: ShiftCode;
  groupLabel: string;
  colorGroup: CodeColorGroup;
  meaning: string;
  workingHours: number | null;
  paidHours: number | null;
  ruleNotes: string;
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
  statusDate: string;
  weeklyHours: WeeklyHoursOption;
  active: boolean;
}

export type ApprovalState = 'Pending' | 'Approved' | 'Needs Review';

export interface StaffMonthMeta {
  approval: ApprovalState;
  remarks: string;
}

export interface PublicHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  isSamplePlaceholder?: boolean;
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
}
