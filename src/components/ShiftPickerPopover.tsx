import { useEffect, useState } from 'react';
import { Search, X, Eraser } from 'lucide-react';
import { ShiftCode, ShiftCodeConfig } from '../types/timetable';
import { getCodeColors } from '../utils/dateHelpers';

interface ShiftPickerPopoverProps {
  staffName: string;
  dateLabel: string;
  currentCode: ShiftCode | '';
  shiftConfigs: ShiftCodeConfig[];
  onSelect: (code: ShiftCode | '') => void;
  onClose: () => void;
}

const GROUP_ORDER = [
  'F-Series',
  'M-Series',
  'N-Series',
  'RD / NA',
  'AL / UL / MC / SL',
  'PH / RL',
];

export function ShiftPickerPopover({
  staffName,
  dateLabel,
  currentCode,
  shiftConfigs,
  onSelect,
  onClose,
}: ShiftPickerPopoverProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredConfigs = shiftConfigs.filter(
    (c) =>
      c.code.toLowerCase().includes(normalizedQuery) ||
      c.meaning.toLowerCase().includes(normalizedQuery) ||
      c.groupLabel.toLowerCase().includes(normalizedQuery)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Assign shift code for ${staffName} on ${dateLabel}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">
              Assign Shift Code
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 truncate">
              {staffName} <span aria-hidden="true">·</span> {dateLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-600"
            aria-label="Close shift picker"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-5 py-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter codes (e.g. M1, RD, AL, PH)..."
              autoFocus
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => onSelect('')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Eraser className="h-3.5 w-3.5" />
            Clear Cell
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 py-4 space-y-4">
          {GROUP_ORDER.map((group) => {
            const items = filteredConfigs.filter((c) => c.groupLabel === group);
            if (items.length === 0) return null;

            return (
              <div key={group}>
                <div className="mb-2 text-xs font-medium text-slate-500">
                  {group}
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {items.map((item) => {
                    const colors = getCodeColors(item.colorGroup);
                    const isSelected = currentCode === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => onSelect(item.code)}
                        className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-teal-600 min-h-[44px] ${
                          isSelected
                            ? 'border-teal-600 ring-2 ring-teal-600/20 bg-teal-50/60'
                            : `${colors.border} ${colors.bg} ${colors.hoverBg}`
                        }`}
                      >
                        <span
                          className={`font-mono text-sm font-semibold ${colors.text}`}
                        >
                          {item.code}
                        </span>
                        <span className="mt-0.5 text-[11px] text-slate-600 truncate w-full">
                          {item.meaning || 'Meaning pending'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {filteredConfigs.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-500">
              No shift codes match “{query}”.
            </p>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-between text-xs text-slate-500 rounded-b-xl">
          <span>
            Current cell: <strong className="font-mono text-slate-800">{currentCode || 'Empty'}</strong>
          </span>
          <span>Click any code to assign</span>
        </div>
      </div>
    </div>
  );
}
