import { AlertCircle, AlertTriangle, ShieldAlert, X } from 'lucide-react';
import {
  formatHoursOrStatus,
  formatMinutesAsHours,
  getSnapshotDriftReasons,
  resolveOvernightPhPolicy,
  resolvePaidLeaveOtTreatment,
  resolveUnpaidLeaveOtTreatment,
  StaffPeriodReportRow,
} from '../utils/calculationEngine';
import {
  CalculationSettings,
  PeriodReportSnapshotSummary,
} from '../types/timetable';

interface StaffBreakdownModalProps {
  row: StaffPeriodReportRow;
  approvedSnapshot?: PeriodReportSnapshotSummary | null;
  currentSettings?: CalculationSettings;
  onClose: () => void;
}

const OT_LABELS: Record<
  StaffPeriodReportRow['dailyBreakdown'][number]['otClassification'],
  string
> = {
  ordinary: 'Ordinary work',
  normal_ot: 'Normal OT',
  ph_work_x2: 'PH work ×2',
  ph_work_x3: 'PH work ×3',
  ph_work_split: 'PH ×2 / ×3',
  leave: 'Paid leave / RL',
  ph_off: 'PH off',
  unpaid_leave: 'Unpaid leave',
  rest_or_na: 'Rest / NA',
  unassigned: 'Unassigned',
  needs_configuration: 'Needs configuration',
};

export function StaffBreakdownModal({
  row,
  approvedSnapshot,
  currentSettings,
  onClose,
}: StaffBreakdownModalProps) {
  const driftReasons = approvedSnapshot
    ? getSnapshotDriftReasons(approvedSnapshot, row, currentSettings)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[90vh] rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Calculation Breakdown — {row.staff.nickName} ({row.staff.position})
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 font-mono">
              {row.period.label} · {row.period.startDate} to {row.period.endDate} ·{' '}
              {row.referenceMethod === 'weekday_template'
                ? 'Weekday template'
                : 'Average calendar-day basis'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Close breakdown"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <div className="text-slate-500">Reference Hrs</div>
            <div className="font-mono font-semibold text-slate-900">
              {formatHoursOrStatus(row.referenceMinutes)}
            </div>
            {row.referenceOverridden && (
              <div className="text-[10px] text-amber-800">
                Calc: {formatHoursOrStatus(row.calculatedReferenceMinutes)}
              </div>
            )}
          </div>
          <div>
            <div className="text-slate-500">Actual Worked</div>
            <div className="font-mono font-semibold text-slate-900">
              {formatHoursOrStatus(row.actualMinutes)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Paid Leave</div>
            <div className="font-mono font-semibold text-slate-900">
              {formatHoursOrStatus(row.paidLeaveMinutes)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">PH-Off Credit</div>
            <div className="font-mono font-semibold text-slate-900">
              {formatHoursOrStatus(row.phOffCreditMinutes)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Total Paid</div>
            <div className="font-mono font-semibold text-teal-800">
              {formatHoursOrStatus(row.totalPaidMinutes)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Variance</div>
            <div className="font-mono font-semibold text-slate-900">
              {formatHoursOrStatus(row.varianceMinutes)}
            </div>
            <div className="text-[10px] text-slate-500 truncate" title={row.varianceExplanation}>
              {row.varianceExplanation}
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-auto p-5 space-y-4">
          {/* RL Balance Reconciliation Strip */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">
              Replacement Leave (RL) Balance as of {row.period.endDate}:
            </span>
            <span className="font-mono text-slate-900">
              Opening <strong>{row.rlOpeningCount}</strong> + Earned{' '}
              <strong>{row.rlEarnedCount}</strong> − Taken{' '}
              <strong>{row.rlTakenCount}</strong> = Closing{' '}
              <strong className="text-teal-800">{row.rlClosingCount}</strong>
            </span>
          </div>

          {/* Historical Snapshot Comparison if present */}
          {approvedSnapshot && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-sky-900">
                Frozen Approved Snapshot — {approvedSnapshot.periodLabel} ({approvedSnapshot.startDate} to {approvedSnapshot.endDate}) · Saved {approvedSnapshot.approvedAt.slice(0, 10)} by {approvedSnapshot.approvedByEmail} · Config v{approvedSnapshot.configVersion}
              </div>
              <div className="font-mono text-[11px] text-sky-800">
                Ref: {formatHoursOrStatus(approvedSnapshot.referenceMinutes)} · Actual:{' '}
                {formatHoursOrStatus(approvedSnapshot.actualMinutes)} · Total Paid:{' '}
                {formatHoursOrStatus(approvedSnapshot.totalPaidMinutes)} · Normal OT:{' '}
                {formatHoursOrStatus(approvedSnapshot.normalOtMinutes)} · PH×2:{' '}
                {formatHoursOrStatus(approvedSnapshot.phWithinMinutes)} · PH×3:{' '}
                {formatHoursOrStatus(approvedSnapshot.phAboveMinutes)} · RL:{' '}
                {approvedSnapshot.rlOpeningCount ?? '?'}/{approvedSnapshot.rlEarnedCount}/{approvedSnapshot.rlTakenCount}/{approvedSnapshot.rlClosingCount ?? approvedSnapshot.rlBalanceCount}
              </div>
              {approvedSnapshot.settingsSnapshot && (
                <div className="text-[11px] text-sky-800">
                  Saved rules: OT ×{approvedSnapshot.settingsSnapshot.normalOtMultiplier}, PH ×{approvedSnapshot.settingsSnapshot.phMultiplierWithin}/×{approvedSnapshot.settingsSnapshot.phMultiplierAbove} (threshold {formatMinutesAsHours(approvedSnapshot.settingsSnapshot.phWorkThresholdMinutes)} hr), Paid-leave OT: {resolvePaidLeaveOtTreatment(approvedSnapshot.settingsSnapshot)}, UL OT: {resolveUnpaidLeaveOtTreatment(approvedSnapshot.settingsSnapshot)}, Overnight PH: {resolveOvernightPhPolicy(approvedSnapshot.settingsSnapshot)}.
                </div>
              )}
              {approvedSnapshot.monetaryEstimateSnapshot && (
                <div className="text-[11px] text-sky-900 font-mono">
                  Saved monetary estimate: +{approvedSnapshot.monetaryEstimateSnapshot.totalAdditionalPayment.toFixed(2)} (Basic: {approvedSnapshot.basicMonthlySalarySnapshot ?? 'unset'}, Rate: {approvedSnapshot.monetaryEstimateSnapshot.hourlyRate.toFixed(2)}/hr)
                </div>
              )}
              {approvedSnapshot.approvalOverride && (
                <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                  <strong>Manager Override Audit:</strong> Approved by {approvedSnapshot.approvalOverride.approvedByEmail} on {approvedSnapshot.approvalOverride.approvedAt.slice(0, 10)} — Reason: &ldquo;{approvedSnapshot.approvalOverride.reason}&rdquo; (Overrode {approvedSnapshot.approvalOverride.overriddenBlockers.length} blocker(s))
                </div>
              )}
              {driftReasons.length > 0 && (
                <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900 space-y-0.5">
                  <div className="font-semibold">
                    Drifted from frozen snapshot ({driftReasons.length}):
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {driftReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Approval Blockers */}
          {row.approvalBlocked && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" />
                Normal Approval Blocked ({row.approvalBlockers.length})
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {row.approvalBlockers.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Diagnostics */}
          {(row.missingConfigReasons.length > 0 ||
            row.warnings.length > 0 ||
            row.provisionalReasons.length > 0) && (
            <div className="space-y-2">
              {row.missingConfigReasons.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Needs configuration ({row.missingConfigReasons.length})
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                    {row.missingConfigReasons.slice(0, 10).map((msg, i) => (
                      <li key={i}>{msg}</li>
                    ))}
                    {row.missingConfigReasons.length > 10 && (
                      <li>…and {row.missingConfigReasons.length - 10} more</li>
                    )}
                  </ul>
                </div>
              )}

              {(row.warnings.length > 0 || row.provisionalReasons.length > 0) && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Warnings &amp; Boundary-Week Notes
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                    {row.warnings.map((w, i) => (
                      <li key={`w-${i}`}>{w}</li>
                    ))}
                    {row.provisionalReasons.map((p, i) => (
                      <li key={`p-${i}`}>[Provisional] {p}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Monetary Estimate Summary (strictly separate!) */}
          {row.monetaryEstimate && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs space-y-1">
              <div className="font-semibold text-emerald-900">
                {row.monetaryEstimate.label} — Rate: {row.monetaryEstimate.hourlyRate.toFixed(2)}/hr (Basic ÷ {row.monetaryEstimate.divisorDays} ÷ {row.monetaryEstimate.divisorHours})
              </div>
              <div className="font-mono text-[11px] text-emerald-900">
                Normal OT: {row.monetaryEstimate.normalOtAdditional.toFixed(2)} · PH ×2:{' '}
                {row.monetaryEstimate.phWithinAdditional.toFixed(2)} · PH ×3:{' '}
                {row.monetaryEstimate.phAboveAdditional.toFixed(2)} · Total Additional:{' '}
                <strong>{row.monetaryEstimate.totalAdditionalPayment.toFixed(2)}</strong>
              </div>
            </div>
          )}

          {/* Daily Date-by-Date Table */}
          <div className="rounded-lg border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="px-3 py-2 font-semibold text-slate-700">Date</th>
                    <th className="px-2 py-2 font-semibold text-slate-700">Day</th>
                    <th className="px-2 py-2 font-semibold text-slate-700">Code</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Sched</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Actual</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Paid Leave</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">PH Credit</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Unpaid</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Ord.</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">Norm OT</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">PH×2</th>
                    <th className="px-2 py-2 font-semibold text-slate-700 text-right">PH×3</th>
                    <th className="px-3 py-2 font-semibold text-slate-700">Classification / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                  {row.dailyBreakdown.map((d) => (
                    <tr
                      key={d.dateIso}
                      className={
                        !d.employed
                          ? 'bg-slate-50 text-slate-400'
                          : d.holiday
                          ? 'bg-rose-50/40'
                          : ''
                      }
                    >
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        {d.dateIso}
                        {d.holiday && (
                          <span className="ml-1 text-[10px] font-sans font-semibold text-rose-700">
                            PH
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">{d.weekdayShort}</td>
                      <td className="px-2 py-1.5 font-semibold text-slate-900">
                        {d.employed ? d.code || '—' : 'N/E'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {d.scheduledMinutes === null ? '—' : formatMinutesAsHours(d.scheduledMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {d.actualMinutes === null ? 'NC' : formatMinutesAsHours(d.actualMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {d.paidLeaveMinutes === null ? 'NC' : formatMinutesAsHours(d.paidLeaveMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {d.phOffCreditMinutes === null ? 'NC' : formatMinutesAsHours(d.phOffCreditMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {d.unpaidMinutes === null ? 'NC' : formatMinutesAsHours(d.unpaidMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {formatMinutesAsHours(d.ordinaryMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-teal-800 font-semibold">
                        {formatMinutesAsHours(d.normalOtMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-rose-800">
                        {formatMinutesAsHours(d.phWithinMinutes)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-rose-900 font-semibold">
                        {formatMinutesAsHours(d.phAboveMinutes)}
                      </td>
                      <td className="px-3 py-1.5 font-sans text-[11px] text-slate-700">
                        <div>{OT_LABELS[d.otClassification]}</div>
                        {d.rlStatus === 'earned' && (
                          <div className="text-[10px] text-teal-700">RL earned (rest-day PH)</div>
                        )}
                        {d.rlStatus === 'taken' && (
                          <div className="text-[10px] text-teal-700">RL taken (linked)</div>
                        )}
                        {d.rlStatus === 'duplicate_blocked' && (
                          <div className="text-[10px] text-rose-700 font-medium">Duplicate RL blocked</div>
                        )}
                        {d.rlStatus === 'unlinked' && (
                          <div className="text-[10px] text-amber-800 font-medium">Unlinked RL</div>
                        )}
                        {d.overnightNote && (
                          <div className="text-[10px] text-indigo-700">{d.overnightNote}</div>
                        )}
                        {d.warnings.map((w, i) => (
                          <div key={i} className="text-[10px] text-rose-700">
                            {w}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
