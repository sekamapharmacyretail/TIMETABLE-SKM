import { useState } from 'react';
import {
  Plus,
  Pencil,
  Check,
  X,
  ShieldCheck,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import {
  StaffMember,
  StaffPosition,
  StaffStatus,
  StatusQualifier,
  UserRole,
  WeekdayKey,
  WeekdayScheduleTemplate,
  WeeklyHoursOption,
} from '../types/timetable';
import { WEEKDAY_KEYS, WEEKDAYS_SHORT } from '../utils/dateHelpers';
import {
  formatMinutesAsHours,
  getStaffNumericWeeklyHours,
  hoursToMinutes,
  validateWeekdayTemplate,
} from '../utils/calculationEngine';

interface StaffViewProps {
  staff: StaffMember[];
  role: UserRole;
  onAddStaff: (member: Omit<StaffMember, 'id'>) => void;
  onUpdateStaff: (id: string, patch: Partial<StaffMember>) => void;
}

const EMPTY_FORM: Omit<StaffMember, 'id'> = {
  rowNum: '',
  staffCode: '',
  fullName: '',
  nickName: '',
  position: 'Pharmacist Assistant',
  status: 'Confirmed',
  statusQualifier: 'Since:',
  statusDate: '',
  weeklyHours: '45hr',
  active: true,
  customWeeklyHours: null,
  outletRegion: 'All',
  employmentStartDate: '',
  employmentLastDay: '',
  scheduleTemplates: [],
  basicMonthlySalary: null,
};

function makeEmptyTemplate(): WeekdayScheduleTemplate {
  return {
    id: `tpl-${Date.now()}`,
    effectiveFrom: '2026-01-01',
    minutesByDay: {
      sun: 0,
      mon: 0,
      tue: 0,
      wed: 0,
      thu: 0,
      fri: 0,
      sat: 0,
    },
    weeklyMinutes: 0,
    notes: '',
  };
}

export function StaffView({
  staff,
  role,
  onAddStaff,
  onUpdateStaff,
}: StaffViewProps) {
  const isManager = role === 'manager';
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [form, setForm] = useState<Omit<StaffMember, 'id'>>(EMPTY_FORM);

  const openAdd = () => {
    setIsAdding(true);
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      rowNum: String(staff.length + 1),
      staffCode: `SP-${String(staff.length + 1).padStart(2, '0')}`,
      scheduleTemplates: [],
    });
  };

  const openEdit = (member: StaffMember) => {
    setIsAdding(false);
    setEditingId(member.id);
    setForm({
      rowNum: member.rowNum,
      staffCode: member.staffCode,
      fullName: member.fullName,
      nickName: member.nickName,
      position: member.position,
      status: member.status,
      statusQualifier: member.statusQualifier,
      statusDate: member.statusDate,
      weeklyHours: member.weeklyHours,
      active: member.active,
      customWeeklyHours: member.customWeeklyHours ?? null,
      outletRegion: member.outletRegion ?? 'All',
      employmentStartDate: member.employmentStartDate ?? '',
      employmentLastDay: member.employmentLastDay ?? '',
      scheduleTemplates: (member.scheduleTemplates ?? []).map((t) => ({
        ...t,
        minutesByDay: { ...t.minutesByDay },
      })),
      basicMonthlySalary: member.basicMonthlySalary ?? null,
    });
  };

  const numericWeeklyTarget = getStaffNumericWeeklyHours({
    ...form,
    id: editingId ?? 'draft',
  });

  const handleAddTemplate = () => {
    const tpl = makeEmptyTemplate();
    if (numericWeeklyTarget === 40) {
      tpl.minutesByDay = {
        sun: 0,
        mon: 480,
        tue: 480,
        wed: 480,
        thu: 480,
        fri: 480,
        sat: 0,
      };
      tpl.weeklyMinutes = 2400;
    } else if (numericWeeklyTarget === 45) {
      tpl.minutesByDay = {
        sun: 480,
        mon: 480,
        tue: 480,
        wed: 480,
        thu: 480,
        fri: 0,
        sat: 300,
      };
      tpl.weeklyMinutes = 2700;
    }
    setForm((f) => ({
      ...f,
      scheduleTemplates: [...(f.scheduleTemplates ?? []), tpl],
    }));
  };

  const updateTemplateDayHours = (
    tplId: string,
    dayKey: WeekdayKey,
    rawHours: string
  ) => {
    const mins =
      rawHours.trim() === ''
        ? null
        : Math.max(0, hoursToMinutes(Number(rawHours) || 0));
    setForm((f) => ({
      ...f,
      scheduleTemplates: (f.scheduleTemplates ?? []).map((t) => {
        if (t.id !== tplId) return t;
        const nextDays = { ...t.minutesByDay, [dayKey]: mins };
        const sum = WEEKDAY_KEYS.reduce<number>(
          (acc, k) => acc + (nextDays[k] ?? 0),
          0
        );
        return { ...t, minutesByDay: nextDays, weeklyMinutes: sum };
      }),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.nickName.trim()) return;

    const payload: Omit<StaffMember, 'id'> = {
      ...form,
      fullName: form.fullName.trim(),
      nickName: form.nickName.trim().toUpperCase(),
      staffCode: form.staffCode.trim() || 'SP-NEW',
      rowNum: form.rowNum.trim() || String(staff.length + 1),
      outletRegion: (form.outletRegion ?? 'All').trim() || 'All',
      employmentStartDate: form.employmentStartDate?.trim() || undefined,
      employmentLastDay: form.employmentLastDay?.trim() || undefined,
      customWeeklyHours:
        typeof form.customWeeklyHours === 'number' &&
        Number.isFinite(form.customWeeklyHours) &&
        form.customWeeklyHours > 0
          ? form.customWeeklyHours
          : null,
      basicMonthlySalary:
        typeof form.basicMonthlySalary === 'number' &&
        Number.isFinite(form.basicMonthlySalary) &&
        form.basicMonthlySalary > 0
          ? form.basicMonthlySalary
          : null,
      scheduleTemplates: form.scheduleTemplates ?? [],
    };

    if (isAdding) {
      onAddStaff(payload);
      setIsAdding(false);
    } else if (editingId) {
      onUpdateStaff(editingId, payload);
      setEditingId(null);
    }
  };

  const cancelForm = () => {
    setIsAdding(false);
    setEditingId(null);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Staff Management &amp; Normal Weekday Templates
          </h2>
          <p className="mt-1 text-xs text-slate-600 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-700 shrink-0" />
            <span>
              Use explicit Employment Start / Last Working Dates for reference-hour pro-rating. Confirmation/status dates are display-only and never used as joining dates.
            </span>
          </p>
        </div>

        {isManager && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0 self-start"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Staff Member
          </button>
        )}
      </div>

      {(isAdding || editingId) && isManager && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-teal-200 bg-white p-5 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAdding ? 'Add Staff Member' : 'Edit Staff Member'}
            </h3>
            <button
              type="button"
              onClick={cancelForm}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Close staff form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Row No.
              </label>
              <input
                type="text"
                value={form.rowNum}
                onChange={(e) =>
                  setForm((f) => ({ ...f, rowNum: e.target.value }))
                }
                placeholder="e.g. 9 or B"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Staff Code
              </label>
              <input
                type="text"
                value={form.staffCode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, staffCode: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) =>
                  setForm((f) => ({ ...f, fullName: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Timetable Nickname *
              </label>
              <input
                type="text"
                required
                value={form.nickName}
                onChange={(e) =>
                  setForm((f) => ({ ...f, nickName: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Position
              </label>
              <select
                value={form.position}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    position: e.target.value as StaffPosition,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="PhDirector">PhDirector</option>
                <option value="PhIC">PhIC</option>
                <option value="Pharmacist Assistant">Pharmacist Assistant</option>
                <option value="Health Advisor">Health Advisor</option>
                <option value="Customer Executive">Customer Executive</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status (display only)
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    status: e.target.value as StaffStatus,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="Confirmed">Confirmed</option>
                <option value="Unconfirmed">Unconfirmed</option>
                <option value="Newly Join">Newly Join</option>
                <option value="Resign Notice">Resign Notice</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status Date (display only)
              </label>
              <div className="flex gap-1.5">
                <select
                  value={form.statusQualifier}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      statusQualifier: e.target.value as StatusQualifier,
                    }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="Since:">Since:</option>
                  <option value="From:">From:</option>
                  <option value="Last day:">Last day:</option>
                  <option value="">—</option>
                </select>
                <input
                  type="text"
                  value={form.statusDate}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, statusDate: e.target.value }))
                  }
                  placeholder="dd/mm/yyyy"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Outlet / Region (for PH)
              </label>
              <input
                type="text"
                value={form.outletRegion ?? 'All'}
                onChange={(e) =>
                  setForm((f) => ({ ...f, outletRegion: e.target.value }))
                }
                placeholder="e.g. All, Sarawak, HQ"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employment Start Date (explicit)
              </label>
              <input
                type="date"
                value={form.employmentStartDate ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, employmentStartDate: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Last Working Day (inclusive)
              </label>
              <input
                type="date"
                value={form.employmentLastDay ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, employmentLastDay: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Weekly Hr Arrangement
              </label>
              <div className="flex gap-1.5">
                <select
                  value={form.weeklyHours}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      weeklyHours: e.target.value as WeeklyHoursOption,
                    }))
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="40hr">40hr</option>
                  <option value="45hr">45hr</option>
                  <option value="Other">Custom</option>
                </select>
                {form.weeklyHours === 'Other' && (
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    max="168"
                    value={form.customWeeklyHours ?? ''}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        customWeeklyHours:
                          e.target.value.trim() === ''
                            ? null
                            : Number(e.target.value),
                      }))
                    }
                    placeholder="e.g. 32.5"
                    aria-label="Custom weekly hours"
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Basic Monthly Salary (optional, estimates only)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.basicMonthlySalary ?? ''}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    basicMonthlySalary:
                      e.target.value.trim() === ''
                        ? null
                        : Number(e.target.value),
                  }))
                }
                placeholder="Excl. fixed allowances"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Effective-Dated Sunday–Saturday Normal Schedule Templates */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">
                  Normal Sunday–Saturday Schedule Templates (Effective-Dated)
                </h4>
                <p className="text-[11px] text-slate-600">
                  Used to compute reference hours, PH-off credit, and rest-day RL entitlement. Enter 0 for normal rest days.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddTemplate}
                className="inline-flex items-center gap-1 rounded-md border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Effective Template
              </button>
            </div>

            {(form.scheduleTemplates ?? []).length === 0 ? (
              <div className="text-xs text-amber-800 font-mono">
                Needs configuration — add a Sunday–Saturday template so reference hours and PH-off credit can be calculated.
              </div>
            ) : (
              <div className="space-y-3">
                {(form.scheduleTemplates ?? []).map((tpl) => {
                  const validation = validateWeekdayTemplate(
                    tpl,
                    numericWeeklyTarget
                  );
                  return (
                    <div
                      key={tpl.id}
                      className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] font-medium text-slate-600">
                            Effective from:
                          </label>
                          <input
                            type="date"
                            value={tpl.effectiveFrom}
                            onChange={(e) =>
                              setForm((f) => ({
                                ...f,
                                scheduleTemplates: (
                                  f.scheduleTemplates ?? []
                                ).map((t) =>
                                  t.id === tpl.id
                                    ? { ...t, effectiveFrom: e.target.value }
                                    : t
                                ),
                              }))
                            }
                            className="rounded border border-slate-200 px-2 py-1 font-mono text-xs"
                          />
                        </div>

                        <div className="flex items-center gap-3">
                          <span
                            className={`text-xs font-mono ${
                              validation.valid
                                ? 'text-emerald-700 font-semibold'
                                : 'text-amber-800 font-semibold'
                            }`}
                          >
                            Sum:{' '}
                            {validation.sumMinutes === null
                              ? 'Incomplete'
                              : `${formatMinutesAsHours(validation.sumMinutes)} hr`}{' '}
                            {numericWeeklyTarget !== null &&
                              `/ ${numericWeeklyTarget.toFixed(2)} hr`}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                scheduleTemplates: (
                                  f.scheduleTemplates ?? []
                                ).filter((t) => t.id !== tpl.id),
                              }))
                            }
                            className="text-slate-400 hover:text-rose-700"
                            aria-label="Remove schedule template"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-7 gap-1.5">
                        {WEEKDAY_KEYS.map((key, idx) => {
                          const mins = tpl.minutesByDay[key];
                          return (
                            <div key={key} className="text-center">
                              <div className="text-[10px] font-medium text-slate-600 mb-1">
                                {WEEKDAYS_SHORT[idx]}
                              </div>
                              <input
                                type="number"
                                step="0.25"
                                min="0"
                                max="24"
                                value={
                                  mins === null
                                    ? ''
                                    : Number((mins / 60).toFixed(2))
                                }
                                onChange={(e) =>
                                  updateTemplateDayHours(
                                    tpl.id,
                                    key,
                                    e.target.value
                                  )
                                }
                                className="w-full rounded border border-slate-200 px-1 py-1 text-center font-mono text-xs focus:border-teal-600 focus:outline-none"
                              />
                            </div>
                          );
                        })}
                      </div>

                      {!validation.valid && validation.reason && (
                        <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          {validation.reason}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) =>
                  setForm((f) => ({ ...f, active: e.target.checked }))
                }
                className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
              />
              Show in active monthly timetable (inactive leavers still appear in reports for periods they worked)
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cancelForm}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Check className="h-3.5 w-3.5" />
                {isAdding ? 'Add Staff' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-14">
                  No.
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Staff / Position
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Employment Dates
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Weekly Hr &amp; Template
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Outlet
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-center">
                  Timetable
                </th>
                {isManager && (
                  <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right">
                    Action
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {staff.map((member) => {
                const numericWeekly = getStaffNumericWeeklyHours(member);
                const latestTpl =
                  (member.scheduleTemplates ?? []).length > 0
                    ? [...(member.scheduleTemplates ?? [])].sort((a, b) =>
                        b.effectiveFrom.localeCompare(a.effectiveFrom)
                      )[0]
                    : null;
                const tplValidation = latestTpl
                  ? validateWeekdayTemplate(latestTpl, numericWeekly)
                  : null;

                return (
                  <tr key={member.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {member.rowNum}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-semibold text-slate-900">
                        {member.nickName}{' '}
                        <span className="font-mono font-normal text-slate-400">
                          {member.staffCode}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {member.fullName} · {member.position}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-slate-700">
                      <div>
                        Start:{' '}
                        {member.employmentStartDate || (
                          <span className="text-slate-400">Unset</span>
                        )}
                      </div>
                      <div>
                        Last day:{' '}
                        {member.employmentLastDay || (
                          <span className="text-slate-400">Active</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-mono font-semibold text-slate-900">
                        {numericWeekly !== null
                          ? `${numericWeekly.toFixed(2)} hr/wk`
                          : 'Needs config'}
                      </div>
                      {latestTpl ? (
                        <div
                          className={`text-[11px] font-mono ${
                            tplValidation?.valid
                              ? 'text-emerald-700'
                              : 'text-amber-800'
                          }`}
                        >
                          From {latestTpl.effectiveFrom}:{' '}
                          {tplValidation?.valid
                            ? 'Template valid'
                            : 'Mismatch / incomplete'}
                        </div>
                      ) : (
                        <div className="text-[11px] font-mono text-amber-800">
                          Template: Needs configuration
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {member.outletRegion || 'All'}
                    </td>
                    <td className="px-4 py-3 text-center text-xs">
                      <span
                        className={
                          member.active
                            ? 'font-medium text-teal-700'
                            : 'text-slate-400'
                        }
                      >
                        {member.active ? 'Included' : 'Inactive'}
                      </span>
                    </td>
                    {isManager && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(member)}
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
