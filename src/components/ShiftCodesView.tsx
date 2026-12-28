import { useState } from 'react';
import { Check, Pencil, Search, X } from 'lucide-react';
import {
  CodeColorGroup,
  ShiftCode,
  ShiftCodeConfig,
  UserRole,
} from '../types/timetable';
import { getCodeColors } from '../utils/dateHelpers';

interface ShiftCodesViewProps {
  shiftConfigs: ShiftCodeConfig[];
  role: UserRole;
  onUpdateShiftConfig: (
    code: ShiftCode,
    patch: Partial<ShiftCodeConfig>
  ) => void;
}

export function ShiftCodesView({
  shiftConfigs,
  role,
  onUpdateShiftConfig,
}: ShiftCodesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [editingCode, setEditingCode] = useState<ShiftCode | null>(null);
  const [draft, setDraft] = useState<{
    meaning: string;
    workingHours: string;
    paidHours: string;
    colorGroup: CodeColorGroup;
    ruleNotes: string;
  }>({
    meaning: '',
    workingHours: '',
    paidHours: '',
    colorGroup: 'full',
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
      cfg.ruleNotes.toLowerCase().includes(q)
    );
  });

  const startEdit = (cfg: ShiftCodeConfig) => {
    setEditingCode(cfg.code);
    setDraft({
      meaning: cfg.meaning,
      workingHours:
        cfg.workingHours === null ? '' : String(cfg.workingHours),
      paidHours: cfg.paidHours === null ? '' : String(cfg.paidHours),
      colorGroup: cfg.colorGroup,
      ruleNotes: cfg.ruleNotes,
    });
  };

  const saveEdit = (code: ShiftCode) => {
    const parsedWork =
      draft.workingHours.trim() === '' ? null : Number(draft.workingHours);
    const parsedPaid =
      draft.paidHours.trim() === '' ? null : Number(draft.paidHours);

    onUpdateShiftConfig(code, {
      meaning: draft.meaning.trim(),
      workingHours:
        parsedWork !== null && !Number.isNaN(parsedWork) ? parsedWork : null,
      paidHours:
        parsedPaid !== null && !Number.isNaN(parsedPaid) ? parsedPaid : null,
      colorGroup: draft.colorGroup,
      ruleNotes: draft.ruleNotes.trim(),
    });
    setEditingCode(null);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Shift & Leave Code Legend (29 Codes)
            </h2>
            <p className="mt-1 text-xs text-slate-600 max-w-3xl">
              All 29 codes from your spreadsheet are listed below without invented meanings or payroll rules. An authorised manager can enter each code’s official meaning, working hours, paid hours, and rule notes from the <span className="font-mono">Other Data</span> tab.
            </p>
          </div>
          <div className="text-xs text-slate-500 whitespace-nowrap">
            Configured: {shiftConfigs.filter((c) => c.meaning !== '').length} /{' '}
            {shiftConfigs.length}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code or meaning..."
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

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-24">
                  Code
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-36">
                  Series
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[200px]">
                  Meaning / Label
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right w-32">
                  Working Hours
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right w-32">
                  Paid Hours
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 min-w-[200px]">
                  Rule Notes
                </th>
                {isManager && (
                  <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right w-28">
                    Action
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((cfg) => {
                const colors = getCodeColors(cfg.colorGroup);
                const isEditing = editingCode === cfg.code;

                return (
                  <tr key={cfg.code} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center justify-center rounded border px-2.5 py-1 font-mono text-xs font-semibold min-w-[44px] ${colors.bg} ${colors.text} ${colors.border}`}
                      >
                        {cfg.code}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {isEditing ? (
                        <select
                          value={draft.colorGroup}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              colorGroup: e.target.value as CodeColorGroup,
                            }))
                          }
                          aria-label={`Color group for ${cfg.code}`}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                        >
                          <option value="full">F-Series (Teal)</option>
                          <option value="morning">M-Series (Sky)</option>
                          <option value="night">N-Series (Indigo)</option>
                          <option value="rest">RD / NA (Slate)</option>
                          <option value="leave">Leave (Amber)</option>
                          <option value="holiday">PH / RL (Rose)</option>
                        </select>
                      ) : (
                        cfg.groupLabel
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {isEditing ? (
                        <input
                          type="text"
                          value={draft.meaning}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, meaning: e.target.value }))
                          }
                          placeholder="Enter meaning from Other Data..."
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      ) : cfg.meaning ? (
                        <span className="font-medium text-slate-900">
                          {cfg.meaning}
                        </span>
                      ) : (
                        <span className="text-amber-800 font-mono">
                          Calculation rules pending
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-right font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.25"
                          min="0"
                          value={draft.workingHours}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              workingHours: e.target.value,
                            }))
                          }
                          placeholder="Pending"
                          className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      ) : cfg.workingHours !== null ? (
                        <span className="font-semibold text-slate-900">
                          {cfg.workingHours.toFixed(2)} hr
                        </span>
                      ) : (
                        <span className="text-amber-800">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-right font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.25"
                          min="0"
                          value={draft.paidHours}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              paidHours: e.target.value,
                            }))
                          }
                          placeholder="Pending"
                          className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      ) : cfg.paidHours !== null ? (
                        <span className="font-semibold text-slate-900">
                          {cfg.paidHours.toFixed(2)} hr
                        </span>
                      ) : (
                        <span className="text-amber-800">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {isEditing ? (
                        <input
                          type="text"
                          value={draft.ruleNotes}
                          onChange={(e) =>
                            setDraft((d) => ({
                              ...d,
                              ruleNotes: e.target.value,
                            }))
                          }
                          placeholder="e.g. Break, OT, or PH rule note..."
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      ) : (
                        cfg.ruleNotes || '—'
                      )}
                    </td>
                    {isManager && (
                      <td className="px-4 py-3 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => saveEdit(cfg.code)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-teal-600 text-white hover:bg-teal-700"
                              aria-label={`Save ${cfg.code}`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCode(null)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                              aria-label={`Cancel editing ${cfg.code}`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(cfg)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                        )}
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
