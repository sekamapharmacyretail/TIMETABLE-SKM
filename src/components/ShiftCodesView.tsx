import { useState } from 'react';
import { Check, Pencil, Search, Sparkles, X } from 'lucide-react';
import {
  CodeColorGroup,
  LeaveCreditSource,
  ShiftCalculationCategory,
  ShiftCode,
  ShiftCodeConfig,
  UserRole,
} from '../types/timetable';
import { suggestRmsCategoryForCode } from '../data/sampleData';
import {
  formatMinutesAsHours,
  hoursToMinutes,
  resolveWorkingShiftMinutes,
} from '../utils/calculationEngine';
import { getCodeColors } from '../utils/dateHelpers';

interface ShiftCodesViewProps {
  shiftConfigs: ShiftCodeConfig[];
  role: UserRole;
  onUpdateShiftConfig: (
    code: ShiftCode,
    patch: Partial<ShiftCodeConfig>
  ) => void;
  onBulkUpdateShiftConfigs?: (nextConfigs: ShiftCodeConfig[]) => void;
}

const CATEGORY_LABELS: Record<ShiftCalculationCategory, string> = {
  working_shift: 'Working shift',
  paid_leave: 'Paid leave',
  unpaid_leave: 'Unpaid leave',
  rest_day: 'Rest day',
  public_holiday_off: 'Public holiday off',
  replacement_leave: 'Replacement leave',
  not_applicable: 'Not applicable',
};

function parseOptionalHoursToMinutes(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return hoursToMinutes(n);
}

export function ShiftCodesView({
  shiftConfigs,
  role,
  onUpdateShiftConfig,
  onBulkUpdateShiftConfigs,
}: ShiftCodesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [editingCode, setEditingCode] = useState<ShiftCode | null>(null);
  const [draft, setDraft] = useState<{
    meaning: string;
    category: ShiftCalculationCategory | '';
    colorGroup: CodeColorGroup;
    netWorkingHours: string;
    grossHours: string;
    unpaidBreakMins: string;
    unpaidBreakStartTime: string;
    unpaidBreakEndTime: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    leaveCreditHours: string;
    leaveCreditSource: '' | LeaveCreditSource;
    absenceHours: string;
    workingHoursLegacy: string;
    paidHoursLegacy: string;
    ruleNotes: string;
  }>({
    meaning: '',
    category: '',
    colorGroup: 'full',
    netWorkingHours: '',
    grossHours: '',
    unpaidBreakMins: '',
    unpaidBreakStartTime: '',
    unpaidBreakEndTime: '',
    startTime: '',
    endTime: '',
    isOvernight: false,
    leaveCreditHours: '',
    leaveCreditSource: '',
    absenceHours: '',
    workingHoursLegacy: '',
    paidHoursLegacy: '',
    ruleNotes: '',
  });

  const isManager = role === 'manager';
  const groups = Array.from(new Set(shiftConfigs.map((c) => c.groupLabel)));

  const filtered = shiftConfigs.filter((cfg) => {
    if (groupFilter !== 'ALL' && cfg.groupLabel !== groupFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      cfg.code.toLowerCase().includes(q) ||
      cfg.meaning.toLowerCase().includes(q) ||
      cfg.ruleNotes.toLowerCase().includes(q) ||
      (cfg.category ? CATEGORY_LABELS[cfg.category].toLowerCase().includes(q) : false)
    );
  });

  const configuredCategoryCount = shiftConfigs.filter((c) => Boolean(c.category)).length;

  const startEdit = (cfg: ShiftCodeConfig) => {
    setEditingCode(cfg.code);
    setDraft({
      meaning: cfg.meaning,
      category: cfg.category ?? '',
      colorGroup: cfg.colorGroup,
      netWorkingHours:
        typeof cfg.netWorkingMinutes === 'number'
          ? formatMinutesAsHours(cfg.netWorkingMinutes)
          : '',
      grossHours:
        typeof cfg.grossMinutes === 'number'
          ? formatMinutesAsHours(cfg.grossMinutes)
          : '',
      unpaidBreakMins:
        typeof cfg.unpaidBreakMinutes === 'number'
          ? String(cfg.unpaidBreakMinutes)
          : '',
      unpaidBreakStartTime: cfg.unpaidBreakStartTime ?? '',
      unpaidBreakEndTime: cfg.unpaidBreakEndTime ?? '',
      startTime: cfg.startTime ?? '',
      endTime: cfg.endTime ?? '',
      isOvernight: Boolean(cfg.isOvernight),
      leaveCreditHours:
        typeof cfg.leaveCreditMinutes === 'number'
          ? formatMinutesAsHours(cfg.leaveCreditMinutes)
          : '',
      leaveCreditSource: cfg.leaveCreditSource ?? '',
      absenceHours:
        typeof cfg.absenceMinutes === 'number'
          ? formatMinutesAsHours(cfg.absenceMinutes)
          : '',
      workingHoursLegacy:
        cfg.workingHours === null ? '' : String(cfg.workingHours),
      paidHoursLegacy: cfg.paidHours === null ? '' : String(cfg.paidHours),
      ruleNotes: cfg.ruleNotes,
    });
  };

  const saveEdit = (code: ShiftCode) => {
    const netWorkingMinutes = parseOptionalHoursToMinutes(draft.netWorkingHours);
    const grossMinutes = parseOptionalHoursToMinutes(draft.grossHours);
    const unpaidBreakMinutes =
      draft.unpaidBreakMins.trim() === ''
        ? null
        : Math.max(0, Math.round(Number(draft.unpaidBreakMins) || 0));
    const leaveCreditMinutes = parseOptionalHoursToMinutes(draft.leaveCreditHours);
    const absenceMinutes = parseOptionalHoursToMinutes(draft.absenceHours);
    const parsedWorkLegacy =
      draft.workingHoursLegacy.trim() === ''
        ? null
        : Number(draft.workingHoursLegacy);
    const parsedPaidLegacy =
      draft.paidHoursLegacy.trim() === ''
        ? null
        : Number(draft.paidHoursLegacy);

    onUpdateShiftConfig(code, {
      meaning: draft.meaning.trim(),
      category: draft.category === '' ? null : draft.category,
      colorGroup: draft.colorGroup,
      netWorkingMinutes,
      grossMinutes,
      unpaidBreakMinutes,
      unpaidBreakStartTime: draft.unpaidBreakStartTime.trim() || undefined,
      unpaidBreakEndTime: draft.unpaidBreakEndTime.trim() || undefined,
      startTime: draft.startTime.trim() || undefined,
      endTime: draft.endTime.trim() || undefined,
      isOvernight: draft.isOvernight,
      leaveCreditMinutes,
      leaveCreditSource:
        draft.leaveCreditSource === '' ? null : draft.leaveCreditSource,
      absenceMinutes,
      workingHours:
        parsedWorkLegacy !== null && Number.isFinite(parsedWorkLegacy) && parsedWorkLegacy >= 0
          ? parsedWorkLegacy
          : null,
      paidHours:
        parsedPaidLegacy !== null && Number.isFinite(parsedPaidLegacy) && parsedPaidLegacy >= 0
          ? parsedPaidLegacy
          : null,
      ruleNotes: draft.ruleNotes.trim(),
    });
    setEditingCode(null);
  };

  const handleApplySuggestedCategories = () => {
    if (!onBulkUpdateShiftConfigs) return;
    const next = shiftConfigs.map((cfg) => ({
      ...cfg,
      category: cfg.category ?? suggestRmsCategoryForCode(cfg.code),
      // Preserve any existing workingHours / paidHours verbatim
      leaveCreditMinutes:
        cfg.leaveCreditMinutes !== undefined && cfg.leaveCreditMinutes !== null
          ? cfg.leaveCreditMinutes
          : (suggestRmsCategoryForCode(cfg.code) === 'paid_leave' ||
              suggestRmsCategoryForCode(cfg.code) === 'replacement_leave') &&
            cfg.paidHours !== null
          ? hoursToMinutes(cfg.paidHours)
          : null,
      netWorkingMinutes:
        cfg.netWorkingMinutes !== undefined && cfg.netWorkingMinutes !== null
          ? cfg.netWorkingMinutes
          : suggestRmsCategoryForCode(cfg.code) === 'working_shift' &&
            cfg.workingHours !== null
          ? hoursToMinutes(cfg.workingHours)
          : null,
      absenceMinutes:
        cfg.absenceMinutes !== undefined && cfg.absenceMinutes !== null
          ? cfg.absenceMinutes
          : suggestRmsCategoryForCode(cfg.code) === 'unpaid_leave' &&
            cfg.workingHours !== null
          ? hoursToMinutes(cfg.workingHours)
          : null,
    }));
    onBulkUpdateShiftConfigs(next);
  };

  const renderHoursSummary = (cfg: ShiftCodeConfig) => {
    if (!cfg.category) {
      return <span className="text-amber-800 font-mono">Needs configuration</span>;
    }
    if (cfg.category === 'rest_day' || cfg.category === 'not_applicable') {
      return <span className="text-slate-600 font-mono">0.00 hr (fixed)</span>;
    }
    if (cfg.category === 'public_holiday_off') {
      return (
        <span className="text-teal-800 font-mono">
          Scheduled hrs (0 on rest day)
        </span>
      );
    }
    if (cfg.category === 'working_shift') {
      const net = resolveWorkingShiftMinutes(cfg);
      if (net === null) {
        return <span className="text-amber-800 font-mono">Needs configuration</span>;
      }
      return (
        <div className="font-mono text-slate-900">
          <div className="font-semibold">{formatMinutesAsHours(net)} hr net</div>
          {(cfg.startTime && cfg.endTime) ? (
            <div className="text-[10px] text-slate-500">
              {cfg.startTime}–{cfg.endTime}
              {cfg.isOvernight ? ' (+1d)' : ''}
              {cfg.unpaidBreakMinutes ? ` · -${cfg.unpaidBreakMinutes}m brk` : ''}
            </div>
          ) : cfg.grossMinutes !== null && cfg.grossMinutes !== undefined ? (
            <div className="text-[10px] text-slate-500">
              Gross {formatMinutesAsHours(cfg.grossMinutes)}h
              {cfg.unpaidBreakMinutes ? ` · -${cfg.unpaidBreakMinutes}m brk` : ''}
            </div>
          ) : null}
        </div>
      );
    }
    if (cfg.category === 'unpaid_leave') {
      const mins =
        cfg.absenceMinutes !== null && cfg.absenceMinutes !== undefined
          ? cfg.absenceMinutes
          : cfg.workingHours !== null
          ? hoursToMinutes(cfg.workingHours)
          : null;
      return (
        <div className="font-mono">
          <div className="text-slate-600">Paid: 0.00 hr</div>
          <div className={mins === null ? 'text-amber-800 text-[10px]' : 'text-slate-700 text-[10px]'}>
            Absence:{' '}
            {mins === null ? 'uses template / needs config' : `${formatMinutesAsHours(mins)} hr`}
          </div>
        </div>
      );
    }
    // paid_leave / replacement_leave
    const src = cfg.leaveCreditSource ?? 'default';
    const creditMins =
      cfg.leaveCreditMinutes !== null && cfg.leaveCreditMinutes !== undefined
        ? cfg.leaveCreditMinutes
        : cfg.paidHours !== null
        ? hoursToMinutes(cfg.paidHours)
        : null;
    if (src === 'scheduled_hours') {
      return <span className="font-mono text-teal-800">Staff scheduled hrs</span>;
    }
    if (creditMins === null) {
      return <span className="font-mono text-amber-800">Needs configuration</span>;
    }
    return (
      <div className="font-mono text-slate-900">
        <div className="font-semibold">{formatMinutesAsHours(creditMins)} hr credit</div>
        <div className="text-[10px] text-slate-500">
          {src === 'code_hours' ? 'Code hours' : 'Default rule'}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Shift &amp; Leave Code Legend (29 Codes)
            </h2>
            <p className="mt-1 text-xs text-slate-600 max-w-3xl">
              Calculation category is stored separately from display colour. For working shifts, enter either explicit net hours, gross hours minus unpaid break, or start/end times (breaks are deducted once only and overnight shifts wrap automatically). Existing saved hours are preserved verbatim.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 shrink-0">
            <span className="text-xs font-mono text-slate-600 whitespace-nowrap">
              Categorized: {configuredCategoryCount} / {shiftConfigs.length}
            </span>
            {isManager &&
              onBulkUpdateShiftConfigs &&
              configuredCategoryCount < shiftConfigs.length && (
                <button
                  type="button"
                  onClick={handleApplySuggestedCategories}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Apply RMS Category Defaults
                </button>
              )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code, category, or meaning..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setGroupFilter('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                groupFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Codes
            </button>
            {groups.map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setGroupFilter(grp)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  groupFilter === grp
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>
      </div>

      {editingCode && isManager && (
        <div className="rounded-xl border border-teal-300 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Edit Shift Code:{' '}
              <span className="font-mono text-teal-800">{editingCode}</span>
            </h3>
            <button
              type="button"
              onClick={() => setEditingCode(null)}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Cancel editing shift code"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Calculation Category
              </label>
              <select
                value={draft.category}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    category: e.target.value as ShiftCalculationCategory | '',
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="">Needs configuration</option>
                {(Object.keys(CATEGORY_LABELS) as ShiftCalculationCategory[]).map(
                  (cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Display Colour (presentation only)
              </label>
              <select
                value={draft.colorGroup}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    colorGroup: e.target.value as CodeColorGroup,
                  }))
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="full">Teal (Full)</option>
                <option value="morning">Sky (Morning)</option>
                <option value="night">Indigo (Night)</option>
                <option value="rest">Slate (Rest / NA)</option>
                <option value="leave">Amber (Leave)</option>
                <option value="holiday">Rose (Holiday / RL)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Meaning / Label
              </label>
              <input
                type="text"
                value={draft.meaning}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, meaning: e.target.value }))
                }
                placeholder="e.g. Full shift 09:00–18:00 (1h break)"
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            {draft.category === 'working_shift' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Explicit Net Hours (wins if set)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={draft.netWorkingHours}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, netWorkingHours: e.target.value }))
                    }
                    placeholder="e.g. 8.25"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Gross Duration Hours (optional)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={draft.grossHours}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, grossHours: e.target.value }))
                    }
                    placeholder="e.g. 9.00"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Unpaid Break (minutes, deducted once)
                  </label>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    value={draft.unpaidBreakMins}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, unpaidBreakMins: e.target.value }))
                    }
                    placeholder="e.g. 60"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div className="flex flex-col justify-end gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="time"
                      value={draft.startTime}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, startTime: e.target.value }))
                      }
                      aria-label="Shift start time"
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs"
                    />
                    <span className="text-xs text-slate-400">–</span>
                    <input
                      type="time"
                      value={draft.endTime}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, endTime: e.target.value }))
                      }
                      aria-label="Shift end time"
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={draft.isOvernight}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, isOvernight: e.target.checked }))
                      }
                    />
                    Overnight shift (wraps past midnight)
                  </label>
                  {draft.isOvernight && (
                    <div className="pt-1.5 space-y-1">
                      <label className="block text-[10px] font-medium text-slate-600">
                        Recorded Break Timing (optional, used before fallback policy)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={draft.unpaidBreakStartTime}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              unpaidBreakStartTime: e.target.value,
                            }))
                          }
                          aria-label="Recorded break start time"
                          className="w-full rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs"
                        />
                        <span className="text-xs text-slate-400">–</span>
                        <input
                          type="time"
                          value={draft.unpaidBreakEndTime}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              unpaidBreakEndTime: e.target.value,
                            }))
                          }
                          aria-label="Recorded break end time"
                          className="w-full rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {(draft.category === 'paid_leave' ||
              draft.category === 'replacement_leave') && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Leave Credit Hours
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    value={draft.leaveCreditHours}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        leaveCreditHours: e.target.value,
                      }))
                    }
                    placeholder="e.g. 8.00"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Credit Source Override
                  </label>
                  <select
                    value={draft.leaveCreditSource}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        leaveCreditSource: e.target.value as '' | LeaveCreditSource,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="">Use workspace default</option>
                    <option value="code_hours">Use code hours</option>
                    <option value="scheduled_hours">Use staff scheduled hours</option>
                  </select>
                </div>
              </>
            )}

            {draft.category === 'unpaid_leave' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Absence Duration Hours (paid &amp; actual stay 0)
                </label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={draft.absenceHours}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, absenceHours: e.target.value }))
                  }
                  placeholder="Blank = scheduled hrs"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Legacy Working Hr (preserved)
              </label>
              <input
                type="number"
                step="0.25"
                min="0"
                value={draft.workingHoursLegacy}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    workingHoursLegacy: e.target.value,
                  }))
                }
                placeholder="—"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Legacy Paid Hr (preserved)
              </label>
              <input
                type="number"
                step="0.25"
                min="0"
                value={draft.paidHoursLegacy}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, paidHoursLegacy: e.target.value }))
                }
                placeholder="—"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rule Notes
              </label>
              <input
                type="text"
                value={draft.ruleNotes}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, ruleNotes: e.target.value }))
                }
                placeholder="Optional note on breaks, eligibility, or exceptions..."
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setEditingCode(null)}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => saveEdit(editingCode)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Check className="h-3.5 w-3.5" />
              Save {editingCode}
            </button>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-24">
                  Code
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[155px]">
                  Calculation Category
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[180px]">
                  Meaning / Label
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[180px]">
                  Engine Hour Rule
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[180px]">
                  Notes
                </th>
                {isManager && (
                  <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right w-24">
                    Action
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((cfg) => {
                const colors = getCodeColors(cfg.colorGroup);
                return (
                  <tr key={cfg.code} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center justify-center rounded border px-2.5 py-1 font-mono text-xs font-semibold min-w-[44px] ${colors.bg} ${colors.text} ${colors.border}`}
                      >
                        {cfg.code}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {cfg.category ? (
                        <span className="font-medium text-slate-900">
                          {CATEGORY_LABELS[cfg.category]}
                        </span>
                      ) : (
                        <span className="font-mono text-amber-800">
                          Needs configuration
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {cfg.meaning ? (
                        <span className="font-medium text-slate-900">
                          {cfg.meaning}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {renderHoursSummary(cfg)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {cfg.ruleNotes || '—'}
                    </td>
                    {isManager && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => startEdit(cfg)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
