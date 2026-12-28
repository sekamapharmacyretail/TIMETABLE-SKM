import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApprovalOverrideRecord,
  ApprovalState,
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
  LeaveCreditSource,
  OvernightBreakAllocationMethod,
  OvernightPhPolicy,
  PaidLeaveOtTreatment,
  PeriodReportSnapshotSummary,
  PublicHoliday,
  ReferenceHoursMethod,
  ReplacementLeaveLink,
  ReportingPeriod,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  UnpaidLeaveOtTreatment,
  UserRole,
} from '../types/timetable';
import {
  formatPeriodDisplay,
  formatSheetTabCode,
  makeCalendarMonthPeriod,
  makeCustomPeriod,
  stepMonthKey,
} from '../utils/dateHelpers';
import {
  buildApprovedSnapshotSummary,
  calculatePeriodReport,
  exportReportCsv,
  formatHoursOrStatus,
  formatMinutesAsHours,
  hasSnapshotDrifted,
  hoursToMinutes,
  resolveOvernightBreakAllocation,
  resolveOvernightPhPolicy,
  resolvePaidLeaveOtTreatment,
  resolveUnpaidLeaveOtTreatment,
  StaffPeriodReportRow,
  validateBalancingPeriods,
} from '../utils/calculationEngine';
import { StaffBreakdownModal } from './StaffBreakdownModal';

interface ReportsViewProps {
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
  period: ReportingPeriod;
  onChangePeriod: (period: ReportingPeriod) => void;
  staff: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  schedulesByStaffAndIso: Record<string, Record<string, ShiftCode | ''>>;
  loadedMonthKeys: string[];
  staffMonthMeta: Record<string, StaffMonthMeta>;
  holidays: PublicHoliday[];
  calculationSettings: CalculationSettings;
  balancingPeriods: BalancingPeriodException[];
  replacementLeaveLinks: ReplacementLeaveLink[];
  dateScheduleOverrides: DateScheduleOverride[];
  configVersion: number;
  currentUserEmail: string;
  role: UserRole;
  onUpdateStaffMetaPatch: (
    staffId: string,
    patch: Partial<StaffMonthMeta>
  ) => void;
  onSaveCalculationSettings: (next: CalculationSettings) => void;
  onSaveBalancingPeriods: (next: BalancingPeriodException[]) => void;
  onSaveReplacementLeaveLinks: (next: ReplacementLeaveLink[]) => void;
  onSaveDateScheduleOverrides: (next: DateScheduleOverride[]) => void;
}

export function ReportsView({
  selectedMonth,
  onSelectMonth,
  period,
  onChangePeriod,
  staff,
  shiftConfigs,
  schedulesByStaffAndIso,
  loadedMonthKeys,
  staffMonthMeta,
  holidays,
  calculationSettings,
  balancingPeriods,
  replacementLeaveLinks,
  dateScheduleOverrides,
  configVersion,
  currentUserEmail,
  role,
  onUpdateStaffMetaPatch,
  onSaveCalculationSettings,
  onSaveBalancingPeriods,
  onSaveReplacementLeaveLinks,
  onSaveDateScheduleOverrides,
}: ReportsViewProps) {
  const isManager = role === 'manager';

  const [customStart, setCustomStart] = useState(period.startDate);
  const [customEnd, setCustomEnd] = useState(period.endDate);
  const [customLabel, setCustomLabel] = useState(period.label);

  const [showRulesPanel, setShowRulesPanel] = useState(false);
  const [breakdownStaffId, setBreakdownStaffId] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<StaffPeriodReportRow | null>(null);
  const [overrideHours, setOverrideHours] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  // Blocked approval / audited manager override modal
  const [approvalGateRow, setApprovalGateRow] = useState<StaffPeriodReportRow | null>(null);
  const [approvalOverrideReason, setApprovalOverrideReason] = useState('');

  // Rules panel draft
  const [settingsDraft, setSettingsDraft] = useState<CalculationSettings>(
    calculationSettings
  );

  // Balancing period form
  const [bpStart, setBpStart] = useState(period.startDate);
  const [bpEnd, setBpEnd] = useState(period.endDate);
  const [bpRefHours, setBpRefHours] = useState('90');
  const [bpReason, setBpReason] = useState('');
  const [bpStaffIds, setBpStaffIds] = useState<string[]>([]);
  const [bpFormError, setBpFormError] = useState<string | null>(null);

  // RL link form
  const [rlStaffId, setRlStaffId] = useState(staff[0]?.id ?? '');
  const [rlHolidayId, setRlHolidayId] = useState(holidays[0]?.id ?? '');
  const [rlTakenDate, setRlTakenDate] = useState('');

  // Date override form
  const [ovStaffId, setOvStaffId] = useState(staff[0]?.id ?? '');
  const [ovDate, setOvDate] = useState(period.startDate);
  const [ovHours, setOvHours] = useState('8');
  const [ovReason, setOvReason] = useState('');

  const result = useMemo(
    () =>
      calculatePeriodReport({
        period,
        staffList: staff,
        shiftConfigs,
        schedulesByStaffAndIso,
        holidays,
        settings: calculationSettings,
        balancingPeriods,
        replacementLeaveLinks,
        dateScheduleOverrides,
        staffMonthMeta,
        loadedMonthKeys,
      }),
    [
      period,
      staff,
      shiftConfigs,
      schedulesByStaffAndIso,
      holidays,
      calculationSettings,
      balancingPeriods,
      replacementLeaveLinks,
      dateScheduleOverrides,
      staffMonthMeta,
      loadedMonthKeys,
    ]
  );

  const breakdownRow = breakdownStaffId
    ? result.rows.find((r) => r.staff.id === breakdownStaffId) ?? null
    : null;

  const anyMonetary = result.rows.some((r) => r.monetaryEstimate !== null);

  const handleExportCsv = () => {
    const csv = exportReportCsv(result);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sekama_Pharmacy_Report_${period.periodKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyCustomPeriod = () => {
    if (!customStart || !customEnd || customStart > customEnd) return;
    onChangePeriod(makeCustomPeriod(customStart, customEnd, customLabel));
  };

  const getPeriodApprovalEntry = (staffId: string) => {
    const meta = staffMonthMeta[staffId];
    const keyed = meta?.periodApprovals?.[period.periodKey];
    if (keyed) return keyed;
    if (period.mode === 'calendar_month' && meta) {
      return {
        approval: meta.approval,
        approvedSnapshot: meta.approvedSnapshot,
        needsReviewReason: meta.needsReviewReason,
        approvalOverride: meta.approvalOverride,
      };
    }
    return {
      approval: 'Pending' as ApprovalState,
      approvedSnapshot: null,
      needsReviewReason: '',
      approvalOverride: null,
    };
  };

  const commitApproval = (
    row: StaffPeriodReportRow,
    next: ApprovalState,
    approvalOverride?: ApprovalOverrideRecord | null
  ) => {
    if (next === 'Approved') {
      const snap: PeriodReportSnapshotSummary = buildApprovedSnapshotSummary({
        row,
        configVersion,
        rulesEffectiveFrom: calculationSettings.effectiveFrom,
        approvedByEmail: currentUserEmail,
        approvedAt: new Date().toISOString(),
        settings: calculationSettings,
        approvalOverride: approvalOverride ?? null,
      });
      onUpdateStaffMetaPatch(row.staff.id, {
        ...(period.mode === 'calendar_month'
          ? {
              approval: 'Approved' as ApprovalState,
              approvedSnapshot: snap,
              needsReviewReason: '',
              approvalOverride: approvalOverride ?? null,
            }
          : {}),
        periodApprovals: {
          [period.periodKey]: {
            approval: 'Approved',
            approvedSnapshot: snap,
            needsReviewReason: '',
            approvalOverride: approvalOverride ?? null,
          },
        },
      });
    } else {
      const existingEntry = getPeriodApprovalEntry(row.staff.id);
      onUpdateStaffMetaPatch(row.staff.id, {
        ...(period.mode === 'calendar_month' ? { approval: next } : {}),
        periodApprovals: {
          [period.periodKey]: {
            ...existingEntry,
            approval: next,
          },
        },
      });
    }
  };

  const handleApprovalChange = (row: StaffPeriodReportRow, next: ApprovalState) => {
    if (next === 'Approved' && row.approvalBlocked) {
      // Block normal approval and display exact reasons (optional audited override inside modal)
      setApprovalGateRow(row);
      setApprovalOverrideReason('');
      return;
    }
    commitApproval(row, next, null);
  };

  const handleConfirmOverrideApproval = (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalGateRow || !approvalOverrideReason.trim()) return;
    const overrideRecord: ApprovalOverrideRecord = {
      reason: approvalOverrideReason.trim(),
      approvedByEmail: currentUserEmail,
      approvedAt: new Date().toISOString(),
      overriddenBlockers: [...approvalGateRow.approvalBlockers],
    };
    commitApproval(approvalGateRow, 'Approved', overrideRecord);
    setApprovalGateRow(null);
    setApprovalOverrideReason('');
  };

  const openOverrideModal = (row: StaffPeriodReportRow) => {
    setOverrideTarget(row);
    setOverrideHours(
      row.overrideDetails
        ? formatMinutesAsHours(row.overrideDetails.overrideMinutes)
        : row.calculatedReferenceMinutes !== null
        ? formatMinutesAsHours(row.calculatedReferenceMinutes)
        : ''
    );
    setOverrideReason(row.overrideDetails?.reason ?? '');
  };

  const saveOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget || !overrideReason.trim() || overrideHours.trim() === '') {
      return;
    }
    const mins = hoursToMinutes(Number(overrideHours));
    if (!Number.isFinite(mins) || mins < 0) return;

    onUpdateStaffMetaPatch(overrideTarget.staff.id, {
      referenceOverride: {
        staffId: overrideTarget.staff.id,
        periodKey: period.periodKey,
        overrideMinutes: mins,
        calculatedMinutes: overrideTarget.calculatedReferenceMinutes ?? 0,
        reason: overrideReason.trim(),
        approvedByEmail: currentUserEmail,
        approvedAt: new Date().toISOString(),
      },
      ...(staffMonthMeta[overrideTarget.staff.id]?.approval === 'Approved'
        ? {
            approval: 'Needs Review',
            needsReviewReason: `Reference hours overridden by ${currentUserEmail}`,
          }
        : {}),
    });
    setOverrideTarget(null);
  };

  const clearOverride = (staffId: string) => {
    onUpdateStaffMetaPatch(staffId, { referenceOverride: null });
    setOverrideTarget(null);
  };

  const addBalancingPeriod = (e: React.FormEvent) => {
    e.preventDefault();
    setBpFormError(null);
    const candidate: BalancingPeriodException = {
      id: `bp-${Date.now()}`,
      startDate: bpStart,
      endDate: bpEnd,
      staffIds: bpStaffIds,
      combinedReferenceMinutes: hoursToMinutes(Number(bpRefHours) || 0),
      reason: bpReason.trim(),
      approvedByEmail: currentUserEmail,
      approvedAt: new Date().toISOString(),
    };
    const check = validateBalancingPeriods([...balancingPeriods, candidate]);
    if (!check.valid) {
      setBpFormError(check.errors.join(' '));
      return;
    }
    if (!bpReason.trim()) {
      setBpFormError('Reason is required for audit trail.');
      return;
    }
    onSaveBalancingPeriods([...balancingPeriods, candidate]);
    setBpReason('');
    setBpStaffIds([]);
  };

  const addRlLink = (e: React.FormEvent) => {
    e.preventDefault();
    const hol = holidays.find((h) => h.id === rlHolidayId);
    if (!rlStaffId || !hol || !rlTakenDate) return;
    const next: ReplacementLeaveLink = {
      id: `rl-${Date.now()}`,
      staffId: rlStaffId,
      holidayId: hol.id,
      holidayDate: hol.date,
      takenDate: rlTakenDate,
    };
    onSaveReplacementLeaveLinks([...replacementLeaveLinks, next]);
    setRlTakenDate('');
  };

  const addDateOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ovStaffId || !ovDate || !ovReason.trim()) return;
    const next: DateScheduleOverride = {
      id: `dov-${Date.now()}`,
      staffId: ovStaffId,
      date: ovDate,
      scheduledMinutes: Math.max(0, hoursToMinutes(Number(ovHours) || 0)),
      reason: ovReason.trim(),
      approvedByEmail: currentUserEmail,
      approvedAt: new Date().toISOString(),
    };
    onSaveDateScheduleOverrides([...dateScheduleOverrides, next]);
    setOvReason('');
  };

  const openRulesPanel = () => {
    setSettingsDraft(calculationSettings);
    setShowRulesPanel((v) => !v);
  };

  return (
    <div className="space-y-6">
      {/* Header & Period Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Period Report — {formatPeriodDisplay(period)}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Shared integer-minute engine output (displayed to 2 decimal hours). Method:{' '}
              <strong className="text-slate-900">
                {calculationSettings.referenceHoursMethod === 'weekday_template'
                  ? 'Weekday template (default)'
                  : 'Average calendar-day basis'}
              </strong>{' '}
              · Derived holidays in period:{' '}
              <strong className="font-mono text-rose-700">{result.holidayCount}</strong>
              {result.totalUlOccurrences > 0 && (
                <>
                  {' '}
                  · Monthly UL notifications:{' '}
                  <strong className="font-mono text-amber-800">
                    {result.totalUlOccurrences}
                  </strong>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isManager && (
              <button
                type="button"
                onClick={openRulesPanel}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap ${
                  showRulesPanel
                    ? 'border-teal-600 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                Rules &amp; Exceptions
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Period Switcher: Calendar Month vs Custom Inclusive Range */}
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => {
                const prev = stepMonthKey(selectedMonth, -1);
                onSelectMonth(prev);
                onChangePeriod(makeCalendarMonthPeriod(prev));
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
              aria-label="Previous calendar month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangePeriod(makeCalendarMonthPeriod(selectedMonth))}
              className="px-3 font-mono text-xs font-semibold text-slate-900 tabular-nums"
              title="Switch to full calendar month"
            >
              {formatSheetTabCode(selectedMonth)}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = stepMonthKey(selectedMonth, 1);
                onSelectMonth(next);
                onChangePeriod(makeCalendarMonthPeriod(next));
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
              aria-label="Next calendar month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                Custom Label
              </label>
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="e.g. DEC26"
                className="w-24 rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                Start Date (incl.)
              </label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                End Date (incl.)
              </label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleApplyCustomPeriod}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
            >
              Apply Custom Period
            </button>
          </div>
        </div>
      </div>

      {/* Manager-Only Rules, Balancing Periods, RL Links & Date Overrides Panel */}
      {showRulesPanel && isManager && (
        <div className="rounded-xl border border-teal-200 bg-white p-5 space-y-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                RMS Calculation Rules &amp; Approved Exceptions
              </h3>
              <p className="text-xs text-slate-500">
                Changes are effective-dated and mark currently approved reports in view as Needs Review while keeping their frozen snapshots intact.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRulesPanel(false)}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Close rules panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Calculation Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Effective From
              </label>
              <input
                type="date"
                value={settingsDraft.effectiveFrom}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, effectiveFrom: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reference Hours Method
              </label>
              <select
                value={settingsDraft.referenceHoursMethod}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    referenceHoursMethod: e.target.value as ReferenceHoursMethod,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="weekday_template">Weekday template (default)</option>
                <option value="average_calendar">Average calendar-day basis</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Leave Credit Source
              </label>
              <select
                value={settingsDraft.leaveCreditSource}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    leaveCreditSource: e.target.value as LeaveCreditSource,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="code_hours">Configured code hours</option>
                <option value="scheduled_hours">Staff scheduled hours</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Paid Leave in Weekly OT
              </label>
              <select
                value={resolvePaidLeaveOtTreatment(settingsDraft)}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    paidLeaveOtTreatment: e.target.value as PaidLeaveOtTreatment,
                    leaveOtTreatment: e.target.value as PaidLeaveOtTreatment,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="reduces_requirement">Reduces remaining normal req.</option>
                <option value="full_target_worked_only">Full worked target only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Unpaid Leave (UL) in Weekly OT
              </label>
              <select
                value={resolveUnpaidLeaveOtTreatment(settingsDraft)}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    unpaidLeaveOtTreatment: e.target.value as UnpaidLeaveOtTreatment,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="full_target_worked_only">Full target only (UL never reduces OT)</option>
                <option value="reduces_requirement">Reduces remaining normal req.</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Overnight PH-Boundary Policy
              </label>
              <select
                value={resolveOvernightPhPolicy(settingsDraft)}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    overnightPhPolicy: e.target.value as OvernightPhPolicy,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="start_date_basis">Start-date basis (entire shift)</option>
                <option value="split_by_actual_date">Split by actual calendar date</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Overnight Break Allocation (Fallback)
              </label>
              <select
                value={resolveOvernightBreakAllocation(settingsDraft)}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    overnightBreakAllocation: e.target
                      .value as OvernightBreakAllocationMethod,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="pre_midnight_first">Pre-midnight first (default)</option>
                <option value="post_midnight_first">Post-midnight first</option>
                <option value="proportional">Proportional to gross minutes</option>
              </select>
              <p className="mt-1 text-[10px] text-slate-500">
                Used only when recorded break start/end times are not set on the shift code.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Outlet / Region
              </label>
              <input
                type="text"
                value={settingsDraft.defaultOutletRegion}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    defaultOutletRegion: e.target.value || 'All',
                  }))
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Normal OT Multiplier
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={settingsDraft.normalOtMultiplier}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    normalOtMultiplier: Number(e.target.value) || 0,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                PH Work Threshold (hours)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={settingsDraft.phWorkThresholdMinutes / 60}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    phWorkThresholdMinutes: hoursToMinutes(
                      Math.max(0, Number(e.target.value) || 0)
                    ),
                  }))
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                PH Multipliers (within / above)
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={settingsDraft.phMultiplierWithin}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({
                      ...s,
                      phMultiplierWithin: Number(e.target.value) || 0,
                    }))
                  }
                  aria-label="PH multiplier within threshold"
                  className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono text-xs"
                />
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={settingsDraft.phMultiplierAbove}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({
                      ...s,
                      phMultiplierAbove: Number(e.target.value) || 0,
                    }))
                  }
                  aria-label="PH multiplier above threshold"
                  className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Hourly Rate Divisors (days / hrs)
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="1"
                  min="1"
                  max="366"
                  value={settingsDraft.hourlyRateDivisorDays}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({
                      ...s,
                      hourlyRateDivisorDays: Math.max(1, Number(e.target.value) || 26),
                    }))
                  }
                  aria-label="Hourly rate divisor days"
                  className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono text-xs"
                />
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="24"
                  value={settingsDraft.hourlyRateDivisorHours}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({
                      ...s,
                      hourlyRateDivisorHours: Math.max(0.5, Number(e.target.value) || 8),
                    }))
                  }
                  aria-label="Hourly rate divisor hours"
                  className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono text-xs"
                />
              </div>
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={settingsDraft.monetaryEstimatesEnabled}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        monetaryEstimatesEnabled: e.target.checked,
                      }))
                    }
                  />
                  Enable monetary estimates (Basic ÷ {settingsDraft.hourlyRateDivisorDays} ÷ {settingsDraft.hourlyRateDivisorHours})
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={settingsDraft.deductLatenessAutomatically}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        deductLatenessAutomatically: e.target.checked,
                      }))
                    }
                  />
                  Deduct lateness automatically (separate from manual tracking)
                </label>
              </div>
              <button
                type="button"
                onClick={() => onSaveCalculationSettings(settingsDraft)}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Save Calculation Settings
              </button>
            </div>
          </div>

          {/* Sub-section: Approved Balancing Periods */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h4 className="text-xs font-semibold text-slate-900">
              Approved Balancing Periods (Never Hardcoded)
            </h4>
            <form
              onSubmit={addBalancingPeriod}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end"
            >
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">Start</label>
                <input
                  type="date"
                  required
                  value={bpStart}
                  onChange={(e) => setBpStart(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">End</label>
                <input
                  type="date"
                  required
                  value={bpEnd}
                  onChange={(e) => setBpEnd(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">Combined Ref (hr)</label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  required
                  value={bpRefHours}
                  onChange={(e) => setBpRefHours(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-[10px] text-slate-500">Reason</label>
                <input
                  type="text"
                  required
                  value={bpReason}
                  onChange={(e) => setBpReason(e.target.value)}
                  placeholder="e.g. Approved 2-week balancing (50+40)"
                  className="w-full rounded border border-slate-200 px-2 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1 rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
              >
                <Plus className="h-3.5 w-3.5" />
                Approve
              </button>
              <div className="md:col-span-12 flex flex-wrap gap-2 pt-1">
                {staff.map((m) => (
                  <label
                    key={m.id}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={bpStaffIds.includes(m.id)}
                      onChange={(e) =>
                        setBpStaffIds((prev) =>
                          e.target.checked
                            ? [...prev, m.id]
                            : prev.filter((id) => id !== m.id)
                        )
                      }
                    />
                    {m.nickName}
                  </label>
                ))}
              </div>
            </form>
            {bpFormError && (
              <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {bpFormError}
              </div>
            )}
            {!result.balancingValidation.valid && (
              <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 space-y-0.5">
                <div className="font-semibold">Balancing exception validation error(s):</div>
                {result.balancingValidation.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
            {balancingPeriods.length > 0 && (
              <div className="divide-y divide-slate-200 rounded border border-slate-200 text-xs">
                {balancingPeriods.map((bp) => (
                  <div
                    key={bp.id}
                    className="flex items-center justify-between gap-3 px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-semibold text-slate-900">
                        {bp.startDate} → {bp.endDate} ({formatMinutesAsHours(bp.combinedReferenceMinutes)} hr)
                      </span>
                      <span className="ml-2 text-slate-600">{bp.reason}</span>
                      <div className="text-[10px] text-slate-400">
                        Approved by {bp.approvedByEmail} ({bp.approvedAt.slice(0, 10)}) ·{' '}
                        {bp.staffIds.length} staff
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onSaveBalancingPeriods(
                          balancingPeriods.filter((x) => x.id !== bp.id)
                        )
                      }
                      className="text-slate-400 hover:text-rose-700"
                      aria-label="Remove balancing period"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sub-section: Replacement Leave Links */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h4 className="text-xs font-semibold text-slate-900">
              Replacement Leave (RL) Links to Rest-Day Holidays (Prevents Duplicate Use)
            </h4>
            <form
              onSubmit={addRlLink}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end"
            >
              <div className="md:col-span-3">
                <label className="block text-[10px] text-slate-500">Staff</label>
                <select
                  value={rlStaffId}
                  onChange={(e) => setRlStaffId(e.target.value)}
                  className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  {staff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nickName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="block text-[10px] text-slate-500">Original Rest-Day PH</label>
                <select
                  value={rlHolidayId}
                  onChange={(e) => setRlHolidayId(e.target.value)}
                  className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  {holidays.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.date} — {h.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-[10px] text-slate-500">RL Taken Date</label>
                <input
                  type="date"
                  required
                  value={rlTakenDate}
                  onChange={(e) => setRlTakenDate(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1 rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
              >
                Link RL
              </button>
            </form>
            {replacementLeaveLinks.length > 0 && (
              <div className="divide-y divide-slate-200 rounded border border-slate-200 text-xs">
                {replacementLeaveLinks.map((l) => {
                  const st = staff.find((s) => s.id === l.staffId);
                  return (
                    <div
                      key={l.id}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <span className="font-mono">
                        <strong>{st?.nickName ?? l.staffId}</strong>: PH {l.holidayDate} → RL{' '}
                        {l.takenDate || 'unassigned'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onSaveReplacementLeaveLinks(
                            replacementLeaveLinks.filter((x) => x.id !== l.id)
                          )
                        }
                        className="text-slate-400 hover:text-rose-700"
                        aria-label="Remove RL link"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sub-section: Date-Specific Schedule Overrides */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h4 className="text-xs font-semibold text-slate-900">
              Approved Date-Specific Schedule Overrides (for PH Credit / Reference Hrs)
            </h4>
            <form
              onSubmit={addDateOverride}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end"
            >
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">Staff</label>
                <select
                  value={ovStaffId}
                  onChange={(e) => setOvStaffId(e.target.value)}
                  className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  {staff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nickName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">Date</label>
                <input
                  type="date"
                  required
                  value={ovDate}
                  onChange={(e) => setOvDate(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-slate-500">Scheduled Hr</label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  required
                  value={ovHours}
                  onChange={(e) => setOvHours(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-[10px] text-slate-500">Reason</label>
                <input
                  type="text"
                  required
                  value={ovReason}
                  onChange={(e) => setOvReason(e.target.value)}
                  placeholder="e.g. Approved rest-day swap"
                  className="w-full rounded border border-slate-200 px-2 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                className="md:col-span-2 inline-flex items-center justify-center gap-1 rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
              >
                Add Override
              </button>
            </form>
            {dateScheduleOverrides.length > 0 && (
              <div className="divide-y divide-slate-200 rounded border border-slate-200 text-xs">
                {dateScheduleOverrides.map((ov) => {
                  const st = staff.find((s) => s.id === ov.staffId);
                  return (
                    <div
                      key={ov.id}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <span>
                        <strong className="font-mono">{st?.nickName ?? ov.staffId}</strong>{' '}
                        <span className="font-mono">{ov.date}</span> →{' '}
                        <span className="font-mono font-semibold">
                          {formatMinutesAsHours(ov.scheduledMinutes)} hr
                        </span>{' '}
                        · {ov.reason}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onSaveDateScheduleOverrides(
                            dateScheduleOverrides.filter((x) => x.id !== ov.id)
                          )
                        }
                        className="text-slate-400 hover:text-rose-700"
                        aria-label="Remove schedule override"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Comprehensive Period Report Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-3 py-3 text-xs font-semibold text-slate-700 sticky left-0 bg-slate-50 border-r border-slate-200 min-w-[165px]">
                  Staff
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Ref Hrs
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Actual Net
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Paid Leave
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  PH Off
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Total Paid
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 min-w-[175px]">
                  Variance &amp; Explanation
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-center whitespace-nowrap">
                  UL #
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  UL Hrs
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Normal OT
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  PH ×2
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  PH ×3
                </th>
                <th
                  className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-center whitespace-nowrap"
                  title="Opening / Earned / Taken / Closing RL balance as of period end date"
                >
                  RL O/E/T/C
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Late (m)
                </th>
                {anyMonetary && (
                  <th className="px-2.5 py-3 text-xs font-semibold text-emerald-800 text-right whitespace-nowrap">
                    Add&apos;l Pay Est.
                  </th>
                )}
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 whitespace-nowrap min-w-[125px]">
                  Approval
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 min-w-[150px]">
                  Remarks
                </th>
                <th className="px-2.5 py-3 text-xs font-semibold text-slate-700 text-right whitespace-nowrap">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {result.rows.map((row) => {
                const meta = staffMonthMeta[row.staff.id] ?? {
                  approval: 'Pending' as ApprovalState,
                  remarks: '',
                  latenessMinutes: 0,
                };
                const periodApproval = getPeriodApprovalEntry(row.staff.id);
                const drifted =
                  periodApproval.approvedSnapshot &&
                  hasSnapshotDrifted(
                    periodApproval.approvedSnapshot,
                    row,
                    calculationSettings
                  );
                const cellClass = (mins: number | null) =>
                  mins === null
                    ? 'text-amber-800'
                    : 'text-slate-900 font-semibold';

                return (
                  <tr key={row.staff.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2.5 sticky left-0 bg-white border-r border-slate-200">
                      <div className="font-semibold text-slate-900">
                        {row.staff.rowNum}. {row.staff.nickName}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1">
                        <span>{row.staff.position}</span>
                        {!row.staff.active && (
                          <span className="text-rose-700 font-medium">(Inactive)</span>
                        )}
                      </div>
                      {row.status === 'needs_configuration' && (
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-amber-800">
                          <AlertCircle className="h-3 w-3 shrink-0" />
                          Needs configuration
                        </div>
                      )}
                      {row.isProvisional && (
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-rose-700">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          Provisional (boundary wk)
                        </div>
                      )}
                    </td>

                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className={cellClass(row.referenceMinutes)}>
                        {formatHoursOrStatus(row.referenceMinutes)}
                      </div>
                      {row.referenceOverridden && (
                        <div className="text-[10px] text-amber-800">
                          Calc: {formatHoursOrStatus(row.calculatedReferenceMinutes)}
                        </div>
                      )}
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => openOverrideModal(row)}
                          className="text-[10px] text-teal-700 hover:underline"
                        >
                          {row.referenceOverridden ? 'Edit override' : 'Override'}
                        </button>
                      )}
                    </td>

                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.actualMinutes)}`}>
                      {formatHoursOrStatus(row.actualMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.paidLeaveMinutes)}`}>
                      {formatHoursOrStatus(row.paidLeaveMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.phOffCreditMinutes)}`}>
                      {formatHoursOrStatus(row.phOffCreditMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${row.totalPaidMinutes === null ? 'text-amber-800' : 'text-teal-800 font-bold'}`}>
                      {formatHoursOrStatus(row.totalPaidMinutes)}
                    </td>

                    <td className="px-2.5 py-2.5">
                      <div className={`font-mono font-semibold ${row.varianceMinutes === null ? 'text-amber-800' : row.varianceMinutes < 0 ? 'text-amber-900' : 'text-slate-900'}`}>
                        {formatHoursOrStatus(row.varianceMinutes)}
                      </div>
                      <div className="text-[10px] text-slate-600">
                        {row.varianceExplanation}
                      </div>
                    </td>

                    <td className="px-2.5 py-2.5 text-center font-mono tabular-nums font-semibold text-slate-900">
                      {row.ulOccurrences}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.ulMinutes)}`}>
                      {formatHoursOrStatus(row.ulMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.normalOtMinutes)}`}>
                      {formatHoursOrStatus(row.normalOtMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.phWithinMinutes)}`}>
                      {formatHoursOrStatus(row.phWithinMinutes)}
                    </td>
                    <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${cellClass(row.phAboveMinutes)}`}>
                      {formatHoursOrStatus(row.phAboveMinutes)}
                    </td>
                    <td className="px-2.5 py-2.5 text-center font-mono tabular-nums whitespace-nowrap text-slate-800">
                      {row.rlOpeningCount}/{row.rlEarnedCount}/{row.rlTakenCount}/{row.rlClosingCount}
                    </td>

                    <td className="px-2.5 py-2.5 text-right font-mono">
                      {isManager ? (
                        <input
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={row.latenessMinutes}
                          key={`${row.staff.id}-${row.latenessMinutes}`}
                          onBlur={(e) => {
                            const next = Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            );
                            if (next !== row.latenessMinutes) {
                              onUpdateStaffMetaPatch(row.staff.id, {
                                latenessMinutes: next,
                              });
                            }
                          }}
                          aria-label={`Manual lateness minutes for ${row.staff.nickName}`}
                          className="w-16 rounded border border-slate-200 px-1.5 py-1 text-right font-mono text-xs"
                        />
                      ) : (
                        row.latenessMinutes
                      )}
                    </td>

                    {anyMonetary && (
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-emerald-800">
                        {row.monetaryEstimate ? (
                          <div>
                            <div className="font-semibold">
                              +{row.monetaryEstimate.totalAdditionalPayment.toFixed(2)}
                            </div>
                            <div className="text-[10px] text-emerald-700">
                              excl. basic
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}

                    <td className="px-2.5 py-2.5">
                      {isManager ? (
                        <select
                          value={periodApproval.approval}
                          onChange={(e) =>
                            handleApprovalChange(
                              row,
                              e.target.value as ApprovalState
                            )
                          }
                          aria-label={`Approval for ${row.staff.nickName}`}
                          className={`w-full rounded-md border px-2 py-1 text-xs font-medium focus:outline-none ${
                            periodApproval.approval === 'Approved'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : periodApproval.approval === 'Needs Review'
                              ? 'border-amber-300 bg-amber-50 text-amber-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Approved">
                            {row.approvalBlocked ? 'Approved (Blocked — Override)' : 'Approved'}
                          </option>
                          <option value="Needs Review">Needs Review</option>
                        </select>
                      ) : (
                        <span className="font-medium text-slate-700">
                          {periodApproval.approval}
                        </span>
                      )}
                      {row.approvalBlocked && periodApproval.approval !== 'Approved' && (
                        <div
                          className="text-[10px] text-rose-700 mt-0.5 truncate max-w-[155px]"
                          title={row.approvalBlockers.join(' | ')}
                        >
                          Blocked ({row.approvalBlockers.length}): {row.approvalBlockers[0]}
                        </div>
                      )}
                      {periodApproval.approvalOverride && periodApproval.approval === 'Approved' && (
                        <div
                          className="text-[10px] text-amber-800 mt-0.5 truncate max-w-[155px]"
                          title={`Override reason: ${periodApproval.approvalOverride.reason}`}
                        >
                          Override approved
                        </div>
                      )}
                      {drifted && (
                        <div className="text-[10px] text-rose-700 mt-0.5">
                          Changed since approval
                        </div>
                      )}
                      {periodApproval.needsReviewReason && periodApproval.approval === 'Needs Review' && (
                        <div className="text-[10px] text-amber-800 mt-0.5 truncate max-w-[140px]" title={periodApproval.needsReviewReason}>
                          {periodApproval.needsReviewReason}
                        </div>
                      )}
                    </td>

                    <td className="px-2.5 py-2.5 text-slate-600">
                      {meta.remarks || '—'}
                    </td>

                    <td className="px-2.5 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setBreakdownStaffId(row.staff.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Eye className="h-3 w-3" />
                        Breakdown
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reference Hours Override Modal */}
      {overrideTarget && isManager && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setOverrideTarget(null)}
        >
          <form
            onSubmit={saveOverride}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Reference Hours Override — {overrideTarget.staff.nickName}
              </h3>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Calculated figure:{' '}
              <strong className="font-mono text-slate-900">
                {formatHoursOrStatus(overrideTarget.calculatedReferenceMinutes)}
              </strong>{' '}
              ({period.label})
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Overridden Reference Hours *
              </label>
              <input
                type="number"
                step="0.25"
                min="0"
                required
                value={overrideHours}
                onChange={(e) => setOverrideHours(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reason (required for audit) *
              </label>
              <input
                type="text"
                required
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="e.g. Approved partial-month adjustment"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              {overrideTarget.referenceOverridden ? (
                <button
                  type="button"
                  onClick={() => clearOverride(overrideTarget.staff.id)}
                  className="text-xs font-medium text-rose-700 hover:underline"
                >
                  Clear override
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOverrideTarget(null)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Save Override
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Blocked Normal Approval / Audited Manager Override Modal */}
      {approvalGateRow && isManager && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setApprovalGateRow(null)}
        >
          <form
            onSubmit={handleConfirmOverrideApproval}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl border border-rose-200 bg-white p-5 space-y-4"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-rose-900">
                  Normal Approval Blocked — {approvalGateRow.staff.nickName}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Resolve these issues before final approval, or provide a mandatory manager override reason for the audit record.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApprovalGateRow(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 list-disc pl-6 space-y-1 max-h-48 overflow-auto">
              {approvalGateRow.approvalBlockers.map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Manager Override Reason (required to bypass blockers) *
              </label>
              <input
                type="text"
                required
                value={approvalOverrideReason}
                onChange={(e) => setApprovalOverrideReason(e.target.value)}
                placeholder="e.g. Verified externally; holiday calendar update pending"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApprovalGateRow(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Keep Blocked
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
              >
                Override &amp; Approve (Audited)
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Per-Staff Breakdown Modal */}
      {breakdownRow && (
        <StaffBreakdownModal
          row={breakdownRow}
          approvedSnapshot={getPeriodApprovalEntry(breakdownRow.staff.id).approvedSnapshot}
          currentSettings={calculationSettings}
          onClose={() => setBreakdownStaffId(null)}
        />
      )}
    </div>
  );
}
