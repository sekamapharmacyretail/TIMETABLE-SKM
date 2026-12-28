import { useState } from 'react';
import { Plus, Pencil, Check, X, ShieldCheck } from 'lucide-react';
import {
  StaffMember,
  StaffPosition,
  StaffStatus,
  StatusQualifier,
  UserRole,
  WeeklyHoursOption,
} from '../types/timetable';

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
};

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
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.nickName.trim()) return;

    if (isAdding) {
      onAddStaff({
        ...form,
        fullName: form.fullName.trim(),
        nickName: form.nickName.trim().toUpperCase(),
        staffCode: form.staffCode.trim() || 'SP-NEW',
        rowNum: form.rowNum.trim() || String(staff.length + 1),
      });
      setIsAdding(false);
    } else if (editingId) {
      onUpdateStaff(editingId, {
        ...form,
        fullName: form.fullName.trim(),
        nickName: form.nickName.trim().toUpperCase(),
      });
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
            Staff Management (Fictional Preview Data)
          </h2>
          <p className="mt-1 text-xs text-slate-600 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-700 shrink-0" />
            <span>
              Sensitive HR/payroll fields (IC, D.O.B, address, phone, bank account, EPF, salary, emergency contacts) are excluded.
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
            Add Sample Staff
          </button>
        )}
      </div>

      {(isAdding || editingId) && isManager && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-teal-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAdding ? 'Add Fictional Staff Member' : 'Edit Staff Member'}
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
                Staff Code (Fictional)
              </label>
              <input
                type="text"
                value={form.staffCode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, staffCode: e.target.value }))
                }
                placeholder="e.g. SP-09"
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
                placeholder="Fictional full name"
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
                placeholder="e.g. HANA"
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
                <option value="Pharmacist Assistant">
                  Pharmacist Assistant
                </option>
                <option value="Health Advisor">Health Advisor</option>
                <option value="Customer Executive">Customer Executive</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status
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
                Status Date Qualifier & Date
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
                Weekly Hr Arrangement
              </label>
              <select
                value={form.weeklyHours}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    weeklyHours: e.target.value as WeeklyHoursOption,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                <option value="40hr">40hr</option>
                <option value="45hr">45hr</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) =>
                  setForm((f) => ({ ...f, active: e.target.checked }))
                }
                className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
              />
              Show in active monthly timetable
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
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-16">
                  No.
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Staff Code
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Full Name / Nickname
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Position
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Status & Date
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-center">
                  Weekly Hr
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
              {staff.map((member) => (
                <tr key={member.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">
                    {member.rowNum}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">
                    {member.staffCode}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs font-semibold text-slate-900">
                      {member.nickName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {member.fullName}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    {member.position}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span
                      className={`font-medium ${
                        member.status === 'Confirmed'
                          ? 'text-emerald-700'
                          : member.status === 'Resign Notice'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {member.status}
                    </span>
                    {(member.statusQualifier || member.statusDate) && (
                      <span className="text-slate-500">
                        {' '}
                        <span aria-hidden="true">·</span> {member.statusQualifier}{' '}
                        <span className="font-mono">{member.statusDate}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center font-mono text-xs font-semibold text-slate-800 tabular-nums">
                    {member.weeklyHours}
                  </td>
                  <td className="px-4 py-3 text-center text-xs">
                    <span
                      className={
                        member.active
                          ? 'font-medium text-teal-700'
                          : 'text-slate-400'
                      }
                    >
                      {member.active ? 'Included' : 'Hidden'}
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
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
