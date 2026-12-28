import { useState } from 'react';
import { Calendar, Plus, Trash2, AlertCircle } from 'lucide-react';
import { PublicHoliday, UserRole } from '../types/timetable';

interface HolidaysViewProps {
  holidays: PublicHoliday[];
  role: UserRole;
  onAddHoliday: (date: string, name: string) => void;
  onRemoveHoliday: (id: string) => void;
}

export function HolidaysView({
  holidays,
  role,
  onAddHoliday,
  onRemoveHoliday,
}: HolidaysViewProps) {
  const isManager = role === 'manager';
  const [date, setDate] = useState('2026-11-15');
  const [name, setName] = useState('');

  const sortedHolidays = [...holidays].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !name.trim()) return;
    onAddHoliday(date, name.trim());
    setName('');
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Public Holidays (Date Data Preview)
            </h2>
            <p className="mt-1 text-xs text-slate-600 max-w-2xl">
              Dates listed here automatically highlight with a <span className="font-mono font-semibold text-rose-700">PH</span> marker on the monthly timetable header. Replace these sample placeholders with your verified dates from the <span className="font-mono">Date Data</span> tab.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-800 shrink-0">
            <AlertCircle className="h-3.5 w-3.5" />
            PH pay rules: Calculation rules pending
          </div>
        </div>
      </div>

      {isManager && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
        >
          <div className="sm:w-48">
            <label
              htmlFor="ph-date"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Holiday Date
            </label>
            <input
              id="ph-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="flex-1">
            <label
              htmlFor="ph-name"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Holiday Name
            </label>
            <input
              id="ph-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Malaysia Day / Sarawak Day"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Public Holiday
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-40">
                Date
              </th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                Public Holiday Name
              </th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                Holiday Pay / OT / RL Rule
              </th>
              {isManager && (
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right w-24">
                  Remove
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {sortedHolidays.map((h) => (
              <tr key={h.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  <span className="inline-flex items-center gap-2">
                    <Calendar className="h-3.5 w-3.5 text-rose-700" />
                    {h.date}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs text-slate-800">
                  {h.name}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-amber-800">
                  Calculation rules pending
                </td>
                {isManager && (
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => onRemoveHoliday(h.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                      aria-label={`Remove ${h.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {sortedHolidays.length === 0 && (
              <tr>
                <td
                  colSpan={isManager ? 4 : 3}
                  className="px-6 py-8 text-center text-xs text-slate-500"
                >
                  No public holidays configured yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
