import { useState } from 'react';
import { Calendar, Plus, Trash2 } from 'lucide-react';
import {
  CalculationSettings,
  PublicHoliday,
  UserRole,
} from '../types/timetable';
import { formatMinutesAsHours } from '../utils/calculationEngine';

interface HolidaysViewProps {
  holidays: PublicHoliday[];
  calculationSettings?: CalculationSettings;
  role: UserRole;
  onAddHoliday: (
    date: string,
    name: string,
    outletRegion?: string,
    actualDate?: string
  ) => void;
  onRemoveHoliday: (id: string) => void;
}

export function HolidaysView({
  holidays,
  calculationSettings,
  role,
  onAddHoliday,
  onRemoveHoliday,
}: HolidaysViewProps) {
  const isManager = role === 'manager';
  const [date, setDate] = useState('2026-11-15');
  const [actualDate, setActualDate] = useState('');
  const [name, setName] = useState('');
  const [outletRegion, setOutletRegion] = useState('All');

  const sortedHolidays = [...holidays].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !name.trim()) return;
    onAddHoliday(
      date,
      name.trim(),
      outletRegion.trim() || 'All',
      actualDate.trim() || undefined
    );
    setName('');
    setActualDate('');
  };

  const thresholdHrs = formatMinutesAsHours(
    calculationSettings?.phWorkThresholdMinutes ?? 480
  );
  const multWithin = calculationSettings?.phMultiplierWithin ?? 2;
  const multAbove = calculationSettings?.phMultiplierAbove ?? 3;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Central Public Holiday Calendar ({sortedHolidays.length} dates)
            </h2>
            <p className="mt-1 text-xs text-slate-600 max-w-3xl">
              Period holiday counts are derived automatically from these dates (never a manual number). Use <strong>Observed / Applicable Date</strong> for substitute holidays and <strong>Outlet / Region</strong> to match staff branches.
            </p>
          </div>
          <div className="text-xs font-mono text-teal-800 shrink-0 text-right">
            <div>PH off: normal scheduled hrs (0 on rest day → RL earned)</div>
            <div>
              PH work: first {thresholdHrs}h ×{multWithin} · above ×{multAbove}
            </div>
          </div>
        </div>
      </div>

      {isManager && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 items-end gap-3"
        >
          <div className="lg:col-span-2">
            <label
              htmlFor="ph-date"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Applicable Date *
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

          <div className="lg:col-span-2">
            <label
              htmlFor="ph-actual-date"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Original Date (if substitute)
            </label>
            <input
              id="ph-actual-date"
              type="date"
              value={actualDate}
              onChange={(e) => setActualDate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="ph-name"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Holiday Name *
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

          <div className="lg:col-span-2">
            <label
              htmlFor="ph-region"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Outlet / Region
            </label>
            <input
              id="ph-region"
              type="text"
              value={outletRegion}
              onChange={(e) => setOutletRegion(e.target.value)}
              placeholder="All"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="lg:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Holiday
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-36">
                Applicable Date
              </th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-36">
                Original Date
              </th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                Public Holiday Name
              </th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-700 w-36">
                Outlet / Region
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
                <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                  {h.actualDate || '—'}
                </td>
                <td className="px-4 py-3 text-xs text-slate-800">{h.name}</td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {h.outletRegion || 'All'}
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
                  colSpan={isManager ? 5 : 4}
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
