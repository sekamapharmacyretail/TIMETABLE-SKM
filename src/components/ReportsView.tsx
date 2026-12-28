import { useMemo } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  ApprovalState,
  PublicHoliday,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  UserRole,
} from '../types/timetable';
import {
  formatMonthHeading,
  formatSheetTabCode,
  getConfigMap,
  getMonthDays,
  stepMonthKey,
} from '../utils/dateHelpers';
import {
  computeDirectCodeHours,
  formatDirectHoursLabel,
} from '../utils/shiftClipboard';

interface ReportsViewProps {
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
  staff: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  monthSchedule: Record<string, Record<string, ShiftCode | ''>>;
  staffMonthMeta: Record<string, StaffMonthMeta>;
  holidays: PublicHoliday[];
  role: UserRole;
  onUpdateStaffMeta: (
    staffId: string,
    patch: Partial<StaffMonthMeta>
  ) => void;
}

export function ReportsView({
  selectedMonth,
  onSelectMonth,
  staff,
  shiftConfigs,
  monthSchedule,
  staffMonthMeta,
  holidays,
  role,
  onUpdateStaffMeta,
}: ReportsViewProps) {
  const isManager = role === 'manager';
  const days = useMemo(() => getMonthDays(selectedMonth), [selectedMonth]);
  const configMap = useMemo(() => getConfigMap(shiftConfigs), [shiftConfigs]);
  const configuredCodeCount = useMemo(
    () =>
      shiftConfigs.filter(
        (c) => c.workingHours !== null || c.paidHours !== null
      ).length,
    [shiftConfigs]
  );

  const holidaysInMonth = useMemo(() => {
    return holidays.filter((h) => h.date.startsWith(selectedMonth));
  }, [holidays, selectedMonth]);

  const activeStaff = useMemo(() => staff.filter((s) => s.active), [staff]);

  const rows = useMemo(() => {
    return activeStaff.map((member) => {
      const row = monthSchedule[member.id] ?? {};
      let assignedDays = 0;
      const codeSummary: Record<string, number> = {};

      days.forEach((d) => {
        const code = row[d.dayStr] ?? '';
        if (code) {
          assignedDays += 1;
          codeSummary[code] = (codeSummary[code] ?? 0) + 1;
        }
      });

      const summaryText = Object.entries(codeSummary)
        .map(([c, n]) => `${c}:${n}`)
        .join(' · ');

      const hourSummary = computeDirectCodeHours(row, days, configMap);

      return {
        member,
        assignedDays,
        summaryText,
        hourSummary,
        meta: staffMonthMeta[member.id] ?? {
          approval: 'Pending' as ApprovalState,
          remarks: '',
        },
      };
    });
  }, [activeStaff, monthSchedule, days, staffMonthMeta, configMap]);

  return (
    <div className="space-y-6">
      {/* Header & Month Selector */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Monthly Report — {formatMonthHeading(selectedMonth)} (
            <span className="font-mono text-teal-700">
              {formatSheetTabCode(selectedMonth)}
            </span>
            )
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Direct timetable cell counts and staff weekly arrangements are shown below. All hour, overtime, leave, lateness, and public-holiday pay calculations remain marked <strong className="text-amber-800">Calculation rules pending</strong> until the spreadsheet formulas are provided.
          </p>
        </div>

        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-1 shrink-0 self-start">
          <button
            type="button"
            onClick={() => onSelectMonth(stepMonthKey(selectedMonth, -1))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="px-3 font-mono text-xs font-semibold text-slate-900 tabular-nums">
            {formatSheetTabCode(selectedMonth)}
          </span>
          <button
            type="button"
            onClick={() => onSelectMonth(stepMonthKey(selectedMonth, 1))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Summary Metrics Strip (Non-invented facts only) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Active Sample Staff</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {activeStaff.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Approved: {rows.filter((r) => r.meta.approval === 'Approved').length}{' '}
            <span aria-hidden="true">·</span> Pending:{' '}
            {rows.filter((r) => r.meta.approval !== 'Approved').length}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Calendar Days in View</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {days.length} days
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Holidays marked: {holidaysInMonth.length}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Working & Paid Hours</div>
          <div className="mt-1 text-sm font-mono font-semibold text-slate-900 tabular-nums">
            {configuredCodeCount} / {shiftConfigs.length} codes set
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {configuredCodeCount > 0
              ? 'Direct code sums active (spreadsheet rules pending)'
              : 'Enter hours in Shift Codes (29) to sum'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            Ref Hrs, OT, Leave & PH Pay
          </div>
          <div className="mt-1 text-sm font-mono font-semibold text-amber-800">
            Calculation rules pending
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Awaiting Date Data & report formulas
          </div>
        </div>
      </div>

      {/* Main Monthly Report Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 sticky left-0 bg-slate-50 border-r border-slate-200 min-w-[170px]">
                  Staff
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 text-center whitespace-nowrap">
                  Weekly Hr
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 text-center whitespace-nowrap">
                  Assigned Cells
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 min-w-[200px]">
                  Exact Code Counts
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Reference Hrs
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Actual Hrs
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Paid Hrs
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Variance
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Overtime
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  PH Overtime
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Paid Leave / PH Pay
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap">
                  Lateness
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap min-w-[125px]">
                  Approval
                </th>
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 min-w-[160px]">
                  Remarks
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map(({ member, assignedDays, summaryText, hourSummary, meta }) => {
                const workLabel = formatDirectHoursLabel(
                  hourSummary.assignedDays,
                  hourSummary.workingHoursSum,
                  hourSummary.workingConfiguredDays,
                  hourSummary.workingPendingDays
                );
                const paidLabel = formatDirectHoursLabel(
                  hourSummary.assignedDays,
                  hourSummary.paidHoursSum,
                  hourSummary.paidConfiguredDays,
                  hourSummary.paidPendingDays
                );

                return (
                <tr key={member.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 sticky left-0 bg-white border-r border-slate-200">
                    <div className="text-xs font-semibold text-slate-900">
                      {member.rowNum}. {member.nickName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {member.position}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center font-mono text-xs text-slate-700 tabular-nums">
                    {member.weeklyHours}
                  </td>
                  <td className="px-3 py-3 text-center font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {assignedDays}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-slate-700">
                    {summaryText || 'No codes assigned'}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-amber-800 whitespace-nowrap">
                    Calculation rules pending
                  </td>
                  <td
                    title="Direct sum of Working Hours configured in Shift Codes (29); excludes unverified break/payroll rules."
                    className={`px-3 py-3 font-mono text-[11px] whitespace-nowrap tabular-nums ${
                      workLabel.state === 'configured'
                        ? 'font-semibold text-slate-900'
                        : workLabel.state === 'partial'
                        ? 'font-medium text-teal-800'
                        : 'text-amber-800'
                    }`}
                  >
                    {workLabel.text}
                  </td>
                  <td
                    title="Direct sum of Paid Hours configured in Shift Codes (29); excludes unverified break/payroll rules."
                    className={`px-3 py-3 font-mono text-[11px] whitespace-nowrap tabular-nums ${
                      paidLabel.state === 'configured'
                        ? 'font-semibold text-slate-900'
                        : paidLabel.state === 'partial'
                        ? 'font-medium text-teal-800'
                        : 'text-amber-800'
                    }`}
                  >
                    {paidLabel.text}
                  </td>
                  {[
                    'variance',
                    'ot',
                    'phOt',
                    'leavePh',
                    'lateness',
                  ].map((col) => (
                    <td
                      key={col}
                      className="px-3 py-3 font-mono text-[11px] text-amber-800 whitespace-nowrap"
                    >
                      Calculation rules pending
                    </td>
                  ))}
                  <td className="px-3 py-3">
                    {isManager ? (
                      <select
                        value={meta.approval}
                        onChange={(e) =>
                          onUpdateStaffMeta(member.id, {
                            approval: e.target.value as ApprovalState,
                          })
                        }
                        aria-label={`Approval for ${member.nickName}`}
                        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-teal-600 focus:outline-none"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Approved">Approved</option>
                        <option value="Needs Review">Needs Review</option>
                      </select>
                    ) : (
                      <span className="text-xs font-medium text-slate-700">
                        {meta.approval}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600">
                    {meta.remarks || '—'}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit Checklist of Needed Spreadsheet Formulas */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Formulas Needed to Activate Verified Calculations
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              To replace “Calculation rules pending” with exact spreadsheet-verified totals, share the formulas (via Google Sheets <span className="font-mono">View → Show → Formulas</span>) for:
            </p>
          </div>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-700 pl-6 list-disc">
          <li>
            <strong>Other Data:</strong> Meaning, working hours, paid hours, and meal-break rules for all 29 codes.
          </li>
          <li>
            <strong>Date Data:</strong> Working period cut-off dates (e.g., 1st–end vs. custom payroll period) and public holiday dates.
          </li>
          <li>
            <strong>Reference / Target Hours:</strong> How <span className="font-mono">40hr</span> vs. <span className="font-mono">45hr</span> weekly hours convert into monthly reference hours (and pro-rating for join/resign dates).
          </li>
          <li>
            <strong>Actual, Paid Hours & Variance:</strong> How shift codes, paid leave (<span className="font-mono">AL/MC/SL</span>), unpaid leave (<span className="font-mono">UL</span>), and rest days (<span className="font-mono">RD</span>) sum and compare to reference hours.
          </li>
          <li>
            <strong>Overtime & Public-Holiday Overtime:</strong> Formulas for regular OT, <span className="font-mono">PH / PH1 / PH2</span>, and replacement leave (<span className="font-mono">RL / RL1 / RL2</span>).
          </li>
          <li>
            <strong>Lateness & Working-Hour Checks:</strong> Where lateness inputs come from and how the working-hour check flags pass/fail.
          </li>
        </ul>
      </div>
    </div>
  );
}
