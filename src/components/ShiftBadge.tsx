import { ShiftCode, ShiftCodeConfig } from '../types/timetable';
import { getCodeColors } from '../utils/dateHelpers';

interface ShiftBadgeProps {
  code: ShiftCode | '';
  config?: ShiftCodeConfig;
  compact?: boolean;
}

export function ShiftBadge({ code, config, compact = false }: ShiftBadgeProps) {
  if (!code) {
    return (
      <span className="font-mono text-xs text-slate-300 select-none">—</span>
    );
  }

  const colors = getCodeColors(config?.colorGroup ?? 'rest');
  const titleText = config?.meaning
    ? `${code} — ${config.meaning}`
    : `${code} (Meaning & hours pending configuration)`;

  return (
    <span
      title={titleText}
      className={`inline-flex items-center justify-center font-mono font-semibold border rounded ${colors.bg} ${colors.text} ${colors.border} ${
        compact ? 'px-1.5 py-0.5 text-[11px] leading-tight min-w-[30px]' : 'px-2 py-0.5 text-xs min-w-[36px]'
      }`}
    >
      {code}
    </span>
  );
}
