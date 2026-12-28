import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Paintbrush,
  Search,
  CalendarDays,
  Grid3X3,
  AlertCircle,
  AlertTriangle,
  Eye,
  PauseCircle,
  PlayCircle,
  Check,
  Copy,
  ClipboardPaste,
  Edit3,
  Trash2,
} from 'lucide-react';
import {
  ApprovalState,
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
  PublicHoliday,
  ReplacementLeaveLink,
  ReportingPeriod,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  StaffPosition,
  UserRole,
} from '../types/timetable';
import {
  buildDateRangeDays,
  formatMonthHeading,
  formatPeriodDisplay,
  formatSheetTabCode,
  getCodeColors,
  getConfigMap,
  makeCalendarMonthPeriod,
  readScheduleCell,
  stepMonthKey,
} from '../utils/dateHelpers';
import {
  buildApprovedSnapshotSummary,
  calculatePeriodReport,
  exportReportCsv,
  formatHoursOrStatus,
  formatMinutesAsHours,
  hasSnapshotDrifted,
} from '../utils/calculationEngine';
import { ShiftBadge } from './ShiftBadge';
import { ShiftPickerPopover } from './ShiftPickerPopover';
import { StaffBreakdownModal } from './StaffBreakdownModal';
import {
  ShiftMatrix,
  parseClipboardTextToMatrix,
  serializeMatrixToTsv,
} from '../utils/shiftClipboard';

interface CellCoord {
  rowIdx: number;
  colIdx: number;
}

interface CopiedRangeState {
  matrix: ShiftMatrix;
  rows: number;
  cols: number;
  rowStart: number;
  colStart: number;
  rowEnd: number;
  colEnd: number;
  sourcePeriodKey: string;
  sourceLabel: string;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

interface TimetableViewProps {
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
  period: ReportingPeriod;
  onChangePeriod: (period: ReportingPeriod) => void;
  staff: StaffMember[];
  shiftConfigs: ShiftCodeConfig[];
  schedulesByStaffAndIso: Record<string, Record<string, ShiftCode | ''>>;
  loadedMonthKeys: string[];
  staffMonthMeta: Record<string, StaffMonthMeta>;
  monthRemarks: string;
  holidays: PublicHoliday[];
  calculationSettings: CalculationSettings;
  balancingPeriods: BalancingPeriodException[];
  replacementLeaveLinks: ReplacementLeaveLink[];
  dateScheduleOverrides: DateScheduleOverride[];
  configVersion: number;
  currentUserEmail: string;
  role: UserRole;
  onAssignShift: (staffId: string, dateIso: string, code: ShiftCode | '') => void;
  onBatchAssignShifts: (
    updates: { staffId: string; dateIso: string; newCode: ShiftCode | '' }[],
    label: string
  ) => void;
  onUpdateStaffMetaPatch: (
    staffId: string,
    patch: Partial<StaffMonthMeta>
  ) => void;
  onUpdateMonthRemarks: (remarks: string) => void;
  onNavigateTab: (tab: 'codes' | 'reports' | 'holidays') => void;
  syncVersion?: number;
  lastUpdatedBy?: string;
  syncPaused?: boolean;
  onToggleSyncPaused?: () => void;
  syncNotice?: string | null;
}

const QUICK_MONTHS = ['2026-10', '2026-11', '2026-12'];

export function TimetableView({
  selectedMonth,
  onSelectMonth,
  period,
  onChangePeriod,
  staff,
  shiftConfigs,
  schedulesByStaffAndIso,
  loadedMonthKeys,
  staffMonthMeta,
  monthRemarks,
  holidays,
  calculationSettings,
  balancingPeriods,
  replacementLeaveLinks,
  dateScheduleOverrides,
  configVersion,
  currentUserEmail,
  role,
  onAssignShift,
  onBatchAssignShifts,
  onUpdateStaffMetaPatch,
  onUpdateMonthRemarks,
  onNavigateTab,
  syncVersion,
  lastUpdatedBy,
  syncPaused = false,
  onToggleSyncPaused,
  syncNotice,
}: TimetableViewProps) {
  const [remarkDrafts, setRemarkDrafts] = useState<Record<string, string>>({});
  const [monthRemarksDraft, setMonthRemarksDraft] = useState(monthRemarks);

  useEffect(() => {
    setMonthRemarksDraft(monthRemarks);
    setRemarkDrafts({});
  }, [monthRemarks, selectedMonth, staffMonthMeta]);
  const [searchQuery, setSearchQuery] = useState('');
  const [positionFilter, setPositionFilter] = useState<'ALL' | StaffPosition>(
    'ALL'
  );
  const [paintMode, setPaintMode] = useState(false);
  const [paintCode, setPaintCode] = useState<ShiftCode | ''>('F');
  const [viewMode, setViewMode] = useState<'grid' | 'day'>('grid');
  const [focusedDateIso, setFocusedDateIso] = useState<string>(period.startDate);
  const [editingCell, setEditingCell] = useState<{
    staffId: string;
    staffName: string;
    dateIso: string;
    dateLabel: string;
    currentCode: ShiftCode | '';
  } | null>(null);

  // Spreadsheet selection & clipboard state
  const [selectionAnchor, setSelectionAnchor] = useState<CellCoord | null>(null);
  const [selectionFocus, setSelectionFocus] = useState<CellCoord | null>(null);
  const [copiedRange, setCopiedRange] = useState<CopiedRangeState | null>(null);
  const [clipboardFeedback, setClipboardFeedback] = useState<{
    text: string;
    tone: 'info' | 'warning';
  } | null>(null);
  const [inspectedStaffId, setInspectedStaffId] = useState<string | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const isDraggingRef = useRef(false);
  const didDragRef = useRef(false);
  const lastClipboardWriteOkRef = useRef(true);
  const mouseDownCellRef = useRef<{
    rowIdx: number;
    colIdx: number;
    wasSoleSelected: boolean;
    hadShiftKey: boolean;
  } | null>(null);
  const pasteFallbackTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const isManager = role === 'manager';
  const days = useMemo(
    () => buildDateRangeDays(period.startDate, period.endDate),
    [period.startDate, period.endDate]
  );
  const configMap = useMemo(() => getConfigMap(shiftConfigs), [shiftConfigs]);

  const calcResult = useMemo(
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

  const reportRowByStaffId = useMemo(() => {
    const map: Record<string, (typeof calcResult.rows)[number]> = {};
    calcResult.rows.forEach((r) => {
      map[r.staff.id] = r;
    });
    return map;
  }, [calcResult.rows]);

  const dailyByStaffAndDate = useMemo(() => {
    const map: Record<
      string,
      Record<
        string,
        (typeof calcResult.rows)[number]['dailyBreakdown'][number]
      >
    > = {};
    calcResult.rows.forEach((r) => {
      const inner: Record<
        string,
        (typeof calcResult.rows)[number]['dailyBreakdown'][number]
      > = {};
      r.dailyBreakdown.forEach((d) => {
        inner[d.dateIso] = d;
      });
      map[r.staff.id] = inner;
    });
    return map;
  }, [calcResult.rows]);

  const showClipboardFeedback = useCallback(
    (text: string, tone: 'info' | 'warning' = 'info') => {
      setClipboardFeedback({ text, tone });
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      feedbackTimerRef.current = window.setTimeout(() => {
        setClipboardFeedback(null);
        feedbackTimerRef.current = null;
      }, 4500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
      }
    };
  }, []);

  const holidayMap = useMemo(() => {
    const map: Record<string, PublicHoliday> = {};
    holidays.forEach((h) => {
      map[h.date] = h;
    });
    return map;
  }, [holidays]);

  const activeStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staff.filter((member) => {
      // Include inactive staff who worked / are included in this reporting period
      const includedInPeriod = reportRowByStaffId[member.id] !== undefined;
      if (!member.active && !includedInPeriod) return false;
      if (positionFilter !== 'ALL' && member.position !== positionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        member.fullName.toLowerCase().includes(q) ||
        member.nickName.toLowerCase().includes(q) ||
        member.position.toLowerCase().includes(q) ||
        member.staffCode.toLowerCase().includes(q)
      );
    });
  }, [staff, reportRowByStaffId, searchQuery, positionFilter]);

  // Exact shift counts per staff row (pure cell counting, no payroll rule)
  const staffShiftCounts = useMemo(() => {
    const countsByStaff: Record<
      string,
      { totalAssigned: number; byCode: Partial<Record<ShiftCode, number>> }
    > = {};

    activeStaff.forEach((member) => {
      const row = schedulesByStaffAndIso[member.id];
      const byCode: Partial<Record<ShiftCode, number>> = {};
      let totalAssigned = 0;

      days.forEach((d) => {
        const code = readScheduleCell(row, d.dateIso);
        if (code) {
          totalAssigned += 1;
          byCode[code] = (byCode[code] ?? 0) + 1;
        }
      });

      countsByStaff[member.id] = { totalAssigned, byCode };
    });

    return countsByStaff;
  }, [activeStaff, schedulesByStaffAndIso, days]);

  // Used shift codes in this period (to keep the bottom Shift Counts table clean & focused)
  const activeCodesInMonth = useMemo(() => {
    const used = new Set<ShiftCode>();
    activeStaff.forEach((member) => {
      const counts = staffShiftCounts[member.id]?.byCode ?? {};
      (Object.keys(counts) as ShiftCode[]).forEach((code) => {
        if ((counts[code] ?? 0) > 0) used.add(code);
      });
    });
    return shiftConfigs
      .map((c) => c.code)
      .filter((code) => used.has(code));
  }, [activeStaff, staffShiftCounts, shiftConfigs]);

  // Reset active selection when period or filters change (keep copiedRange for cross-period paste)
  useEffect(() => {
    setSelectionAnchor(null);
    setSelectionFocus(null);
    isDraggingRef.current = false;
  }, [period.periodKey, searchQuery, positionFilter]);

  useEffect(() => {
    const handleMouseUp = () => {
      isDraggingRef.current = false;
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  const selectionBounds = useMemo(() => {
    if (
      !selectionAnchor ||
      !selectionFocus ||
      activeStaff.length === 0 ||
      days.length === 0
    ) {
      return null;
    }
    const maxRow = activeStaff.length - 1;
    const maxCol = days.length - 1;
    const r1 = Math.min(Math.max(selectionAnchor.rowIdx, 0), maxRow);
    const r2 = Math.min(Math.max(selectionFocus.rowIdx, 0), maxRow);
    const c1 = Math.min(Math.max(selectionAnchor.colIdx, 0), maxCol);
    const c2 = Math.min(Math.max(selectionFocus.colIdx, 0), maxCol);
    const rowStart = Math.min(r1, r2);
    const rowEnd = Math.max(r1, r2);
    const colStart = Math.min(c1, c2);
    const colEnd = Math.max(c1, c2);
    return {
      rowStart,
      rowEnd,
      colStart,
      colEnd,
      rows: rowEnd - rowStart + 1,
      cols: colEnd - colStart + 1,
      cellCount: (rowEnd - rowStart + 1) * (colEnd - colStart + 1),
    };
  }, [selectionAnchor, selectionFocus, activeStaff.length, days.length]);

  const openPickerForCoord = useCallback(
    (coord: CellCoord) => {
      if (!isManager) return;
      const member = activeStaff[coord.rowIdx];
      const day = days[coord.colIdx];
      if (!member || !day) return;
      const currentCode = readScheduleCell(
        schedulesByStaffAndIso[member.id],
        day.dateIso
      );
      const dateLabel = `${day.weekdayShort} ${day.dateIso}`;
      setEditingCell({
        staffId: member.id,
        staffName: `${member.nickName} (${member.position})`,
        dateIso: day.dateIso,
        dateLabel,
        currentCode,
      });
    },
    [isManager, activeStaff, days, schedulesByStaffAndIso]
  );

  const handleCopySelection = useCallback(() => {
    if (!selectionBounds) {
      showClipboardFeedback(
        'Highlight one or more cells first, then press Ctrl+C.',
        'warning'
      );
      return;
    }

    const matrix: ShiftMatrix = [];
    for (let r = selectionBounds.rowStart; r <= selectionBounds.rowEnd; r++) {
      const member = activeStaff[r];
      const rowValues: (ShiftCode | '')[] = [];
      for (let c = selectionBounds.colStart; c <= selectionBounds.colEnd; c++) {
        const day = days[c];
        rowValues.push(
          readScheduleCell(schedulesByStaffAndIso[member.id], day.dateIso)
        );
      }
      matrix.push(rowValues);
    }

    const label =
      selectionBounds.cellCount === 1
        ? matrix[0][0] || 'blank cell'
        : `${selectionBounds.rows}×${selectionBounds.cols} range`;

    setCopiedRange({
      matrix,
      rows: selectionBounds.rows,
      cols: selectionBounds.cols,
      rowStart: selectionBounds.rowStart,
      colStart: selectionBounds.colStart,
      rowEnd: selectionBounds.rowEnd,
      colEnd: selectionBounds.colEnd,
      sourcePeriodKey: period.periodKey,
      sourceLabel: label,
    });

    const tsv = serializeMatrixToTsv(matrix);
    if (navigator.clipboard?.writeText) {
      lastClipboardWriteOkRef.current = true;
      navigator.clipboard.writeText(tsv).catch(() => {
        // Sandboxed iframes may block system clipboard writes; internal state still works
        lastClipboardWriteOkRef.current = false;
      });
    } else {
      lastClipboardWriteOkRef.current = false;
    }

    showClipboardFeedback(
      `Copied ${label} — highlight target cell(s) and press Ctrl+V.`
    );
  }, [
    selectionBounds,
    activeStaff,
    days,
    schedulesByStaffAndIso,
    period.periodKey,
    showClipboardFeedback,
  ]);

  const applyMatrixPaste = useCallback(
    (matrix: ShiftMatrix, sourceLabel: string) => {
      if (!isManager) return;
      if (!selectionBounds) {
        showClipboardFeedback(
          'Highlight a target cell first, then press Ctrl+V.',
          'warning'
        );
        return;
      }
      if (matrix.length === 0 || matrix[0].length === 0) return;

      const updates: {
        staffId: string;
        dateIso: string;
        newCode: ShiftCode | '';
      }[] = [];
      let clipped = false;
      let targetEndRow = selectionBounds.rowStart;
      let targetEndCol = selectionBounds.colStart;

      const isSingleValueFill =
        matrix.length === 1 &&
        matrix[0].length === 1 &&
        selectionBounds.cellCount > 1;

      if (isSingleValueFill) {
        const fillCode = matrix[0][0];
        for (let r = selectionBounds.rowStart; r <= selectionBounds.rowEnd; r++) {
          const member = activeStaff[r];
          for (
            let c = selectionBounds.colStart;
            c <= selectionBounds.colEnd;
            c++
          ) {
            const day = days[c];
            const existing = readScheduleCell(
              schedulesByStaffAndIso[member.id],
              day.dateIso
            );
            if (existing !== fillCode) {
              updates.push({
                staffId: member.id,
                dateIso: day.dateIso,
                newCode: fillCode,
              });
            }
          }
        }
        targetEndRow = selectionBounds.rowEnd;
        targetEndCol = selectionBounds.colEnd;
      } else {
        for (let dr = 0; dr < matrix.length; dr++) {
          const destRow = selectionBounds.rowStart + dr;
          if (destRow >= activeStaff.length) {
            clipped = true;
            continue;
          }
          const member = activeStaff[destRow];
          for (let dc = 0; dc < matrix[dr].length; dc++) {
            const destCol = selectionBounds.colStart + dc;
            if (destCol >= days.length) {
              clipped = true;
              continue;
            }
            const day = days[destCol];
            const nextCode = matrix[dr][dc];
            const existing = readScheduleCell(
              schedulesByStaffAndIso[member.id],
              day.dateIso
            );
            if (existing !== nextCode) {
              updates.push({
                staffId: member.id,
                dateIso: day.dateIso,
                newCode: nextCode,
              });
            }
            targetEndRow = Math.max(targetEndRow, destRow);
            targetEndCol = Math.max(targetEndCol, destCol);
          }
        }
        setSelectionAnchor({
          rowIdx: selectionBounds.rowStart,
          colIdx: selectionBounds.colStart,
        });
        setSelectionFocus({ rowIdx: targetEndRow, colIdx: targetEndCol });
      }

      if (updates.length === 0) {
        showClipboardFeedback(
          'Target cell(s) already match the pasted shift code.'
        );
        return;
      }

      onBatchAssignShifts(updates, `Pasted ${sourceLabel}`);
      showClipboardFeedback(
        `Pasted ${updates.length} cell${updates.length === 1 ? '' : 's'} (${sourceLabel})${
          clipped ? ' · clipped to timetable edge' : ''
        }.`
      );
    },
    [
      isManager,
      selectionBounds,
      activeStaff,
      days,
      schedulesByStaffAndIso,
      onBatchAssignShifts,
      showClipboardFeedback,
    ]
  );

  const handlePasteFromClipboardTextOrInternal = useCallback(
    (rawText?: string) => {
      if (rawText && rawText.trim() !== '') {
        const parsed = parseClipboardTextToMatrix(rawText);
        if (parsed.invalidTokens.length === 0 && parsed.matrix.length > 0) {
          // If the last internal copy failed to write to the OS clipboard, prefer internal copy
          if (copiedRange && !lastClipboardWriteOkRef.current) {
            applyMatrixPaste(copiedRange.matrix, copiedRange.sourceLabel);
            return;
          }
          const label =
            parsed.matrix.length === 1 && parsed.matrix[0].length === 1
              ? parsed.matrix[0][0] || 'blank cell'
              : `${parsed.matrix.length}×${parsed.matrix[0].length} range`;
          applyMatrixPaste(parsed.matrix, label);
          return;
        }
        if (copiedRange && !lastClipboardWriteOkRef.current) {
          applyMatrixPaste(copiedRange.matrix, copiedRange.sourceLabel);
          return;
        }
        if (parsed.invalidTokens.length > 0) {
          const sample = parsed.invalidTokens.slice(0, 4).join(', ');
          showClipboardFeedback(
            `Cannot paste unrecognized shift code(s): ${sample}.`,
            'warning'
          );
          return;
        }
      }

      if (copiedRange) {
        applyMatrixPaste(copiedRange.matrix, copiedRange.sourceLabel);
      } else {
        showClipboardFeedback(
          'Nothing copied yet. Highlight cell(s) and press Ctrl+C first.',
          'warning'
        );
      }
    },
    [applyMatrixPaste, copiedRange, showClipboardFeedback]
  );

  const handlePasteButtonClick = useCallback(async () => {
    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        handlePasteFromClipboardTextOrInternal(text);
        return;
      } catch {
        // Iframe permission blocked — fall back to internal clipboard
      }
    }
    handlePasteFromClipboardTextOrInternal(undefined);
  }, [handlePasteFromClipboardTextOrInternal]);

  const handleClearSelection = useCallback(() => {
    if (!isManager || !selectionBounds) return;
    const updates: {
      staffId: string;
      dateIso: string;
      newCode: ShiftCode | '';
    }[] = [];
    for (let r = selectionBounds.rowStart; r <= selectionBounds.rowEnd; r++) {
      const member = activeStaff[r];
      for (let c = selectionBounds.colStart; c <= selectionBounds.colEnd; c++) {
        const day = days[c];
        const existing = readScheduleCell(
          schedulesByStaffAndIso[member.id],
          day.dateIso
        );
        if (existing !== '') {
          updates.push({
            staffId: member.id,
            dateIso: day.dateIso,
            newCode: '',
          });
        }
      }
    }
    if (updates.length === 0) {
      showClipboardFeedback('Selected cell(s) are already blank.');
      return;
    }
    onBatchAssignShifts(updates, 'Cleared selected cell(s)');
    showClipboardFeedback(
      `Cleared ${updates.length} cell${updates.length === 1 ? '' : 's'}.`
    );
  }, [
    isManager,
    selectionBounds,
    activeStaff,
    days,
    schedulesByStaffAndIso,
    onBatchAssignShifts,
    showClipboardFeedback,
  ]);

  // Global keyboard shortcuts & paste listener for the timetable grid
  useEffect(() => {
    if (!isManager || viewMode !== 'grid' || editingCell) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;

      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      if (mod && key === 'c') {
        if (!selectionBounds) return;
        e.preventDefault();
        handleCopySelection();
        return;
      }

      if (mod && key === 'v') {
        if (!selectionBounds) return;
        // Let the native `paste` event read system clipboard first; fall back if blocked/absent
        if (pasteFallbackTimerRef.current !== null) {
          window.clearTimeout(pasteFallbackTimerRef.current);
        }
        pasteFallbackTimerRef.current = window.setTimeout(() => {
          pasteFallbackTimerRef.current = null;
          handlePasteFromClipboardTextOrInternal(undefined);
        }, 60);
        return;
      }

      if (e.key === 'Escape') {
        if (copiedRange) {
          setCopiedRange(null);
          showClipboardFeedback('Cleared copy highlight.');
        }
        return;
      }

      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectionBounds &&
        !paintMode
      ) {
        e.preventDefault();
        handleClearSelection();
        return;
      }

      if ((e.key === 'Enter' || e.key === ' ') && selectionFocus && !paintMode) {
        e.preventDefault();
        openPickerForCoord(selectionFocus);
        return;
      }

      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        activeStaff.length > 0 &&
        days.length > 0 &&
        !paintMode
      ) {
        e.preventDefault();
        const base = selectionFocus ?? { rowIdx: 0, colIdx: 0 };
        let nextRow = base.rowIdx;
        let nextCol = base.colIdx;
        if (e.key === 'ArrowUp') nextRow = Math.max(0, base.rowIdx - 1);
        if (e.key === 'ArrowDown')
          nextRow = Math.min(activeStaff.length - 1, base.rowIdx + 1);
        if (e.key === 'ArrowLeft') nextCol = Math.max(0, base.colIdx - 1);
        if (e.key === 'ArrowRight')
          nextCol = Math.min(days.length - 1, base.colIdx + 1);

        const nextCoord = { rowIdx: nextRow, colIdx: nextCol };
        if (e.shiftKey && selectionAnchor) {
          setSelectionFocus(nextCoord);
        } else {
          setSelectionAnchor(nextCoord);
          setSelectionFocus(nextCoord);
        }
        setInspectedStaffId(activeStaff[nextRow]?.id ?? null);
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (isEditableElement(e.target)) return;
      if (!selectionBounds) return;
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
        pasteFallbackTimerRef.current = null;
      }
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      handlePasteFromClipboardTextOrInternal(text);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    isManager,
    viewMode,
    editingCell,
    paintMode,
    selectionBounds,
    selectionAnchor,
    selectionFocus,
    copiedRange,
    activeStaff,
    days.length,
    handleCopySelection,
    handlePasteFromClipboardTextOrInternal,
    handleClearSelection,
    openPickerForCoord,
    showClipboardFeedback,
  ]);

  const inspectedStaff = useMemo(() => {
    if (activeStaff.length === 0) return null;
    if (inspectedStaffId) {
      const found = activeStaff.find((m) => m.id === inspectedStaffId);
      if (found) return found;
    }
    return activeStaff[0];
  }, [activeStaff, inspectedStaffId]);

  const inspectedRow = useMemo(() => {
    if (!inspectedStaff) return null;
    return reportRowByStaffId[inspectedStaff.id] ?? null;
  }, [inspectedStaff, reportRowByStaffId]);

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

  const handleApprovalChange = (staffId: string, next: ApprovalState) => {
    const row = reportRowByStaffId[staffId];
    if (next === 'Approved' && row) {
      if (row.approvalBlocked) {
        showClipboardFeedback(
          `Approval blocked for ${row.staff.nickName}: ${row.approvalBlockers[0]} (Open Reports tab to resolve or record an audited override.)`,
          'warning'
        );
        return;
      }
      const snap = buildApprovedSnapshotSummary({
        row,
        configVersion,
        rulesEffectiveFrom: calculationSettings.effectiveFrom,
        approvedByEmail: currentUserEmail,
        approvedAt: new Date().toISOString(),
        settings: calculationSettings,
      });
      onUpdateStaffMetaPatch(staffId, {
        ...(period.mode === 'calendar_month'
          ? {
              approval: 'Approved' as ApprovalState,
              approvedSnapshot: snap,
              needsReviewReason: '',
            }
          : {}),
        periodApprovals: {
          [period.periodKey]: {
            approval: 'Approved',
            approvedSnapshot: snap,
            needsReviewReason: '',
          },
        },
      });
    } else {
      const existingEntry = getPeriodApprovalEntry(staffId);
      onUpdateStaffMetaPatch(staffId, {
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

  const handleCellClick = (
    member: StaffMember,
    dateIso: string,
    dateLabel: string
  ) => {
    if (!isManager) return;

    if (paintMode) {
      onAssignShift(member.id, dateIso, paintCode);
      return;
    }

    const currentCode = readScheduleCell(
      schedulesByStaffAndIso[member.id],
      dateIso
    );
    setEditingCell({
      staffId: member.id,
      staffName: `${member.nickName} (${member.position})`,
      dateIso,
      dateLabel,
      currentCode,
    });
  };

  const handleExportCsv = () => {
    const csv = exportReportCsv(calcResult);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sekama_Pharmacy_Report_${period.periodKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const validFocusedDateIdx = Math.max(
    0,
    days.findIndex((d) => d.dateIso === focusedDateIso)
  );
  const focusedDayInfo = days[validFocusedDateIdx] ?? days[0];
  const validFocusedDateIso = focusedDayInfo?.dateIso ?? period.startDate;

  return (
    <div className="space-y-6">
      {/* Month & Toolbar Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          {/* Month / Period Switcher */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => {
                  const prev = stepMonthKey(selectedMonth, -1);
                  onSelectMonth(prev);
                  onChangePeriod(makeCalendarMonthPeriod(prev));
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-3 text-sm font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                {period.mode === 'custom' ? (
                  <>
                    <span className="font-mono text-teal-700">{period.label}</span>
                    <span className="ml-1.5 text-xs font-mono font-normal text-slate-600">
                      ({period.startDate} → {period.endDate})
                    </span>
                  </>
                ) : (
                  <>
                    {formatMonthHeading(selectedMonth)} ·{' '}
                    <span className="font-mono text-teal-700">
                      {formatSheetTabCode(selectedMonth)}
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = stepMonthKey(selectedMonth, 1);
                  onSelectMonth(next);
                  onChangePeriod(makeCalendarMonthPeriod(next));
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {QUICK_MONTHS.map((mKey) => {
                const active =
                  period.mode === 'calendar_month' && selectedMonth === mKey;
                return (
                  <button
                    key={mKey}
                    type="button"
                    onClick={() => {
                      onSelectMonth(mKey);
                      onChangePeriod(makeCalendarMonthPeriod(mKey));
                    }}
                    className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {formatSheetTabCode(mKey)}
                  </button>
                );
              })}
            </div>

            {period.mode === 'custom' && (
              <button
                type="button"
                onClick={() =>
                  onChangePeriod(makeCalendarMonthPeriod(selectedMonth))
                }
                className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap"
              >
                Back to {formatSheetTabCode(selectedMonth)}
              </button>
            )}
          </div>

          {/* Search, Filter, View Mode & Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search staff or position..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={positionFilter}
              onChange={(e) =>
                setPositionFilter(e.target.value as 'ALL' | StaffPosition)
              }
              aria-label="Filter by staff position"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-teal-600 focus:outline-none"
            >
              <option value="ALL">All Positions</option>
              <option value="PhDirector">PhDirector</option>
              <option value="PhIC">PhIC</option>
              <option value="Pharmacist Assistant">Pharmacist Assistant</option>
              <option value="Health Advisor">Health Advisor</option>
              <option value="Customer Executive">Customer Executive</option>
            </select>

            <div className="inline-flex items-center rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  viewMode === 'grid'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
                Sheet Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode('day')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  viewMode === 'day'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                Day Focus
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Manager Quick-Assign Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
          {isManager ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPaintMode((p) => !p)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  paintMode
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Paintbrush className="h-3.5 w-3.5" />
                {paintMode ? 'Quick Paint: On' : 'Quick Paint: Off'}
              </button>

              {paintMode ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-600">
                    Click cells to apply:
                  </span>
                  <select
                    value={paintCode}
                    onChange={(e) =>
                      setPaintCode(e.target.value as ShiftCode | '')
                    }
                    aria-label="Select shift code for quick paint"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value="">(Clear Cell)</option>
                    {shiftConfigs.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                        {c.meaning ? ` — ${c.meaning}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : viewMode === 'grid' ? (
                <>
                  <button
                    type="button"
                    disabled={!selectionFocus}
                    onClick={() =>
                      selectionFocus && openPickerForCoord(selectionFocus)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                    title="Open the 29-code selector for the highlighted cell (or double-click / press Enter)"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Change Code
                  </button>
                  <button
                    type="button"
                    disabled={!selectionBounds}
                    onClick={handleCopySelection}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                    title="Copy highlighted cell or range (Ctrl+C)"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                  <button
                    type="button"
                    disabled={!selectionBounds}
                    onClick={handlePasteButtonClick}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                    title="Paste copied code(s) into highlighted cell or range (Ctrl+V)"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Paste
                  </button>
                  <button
                    type="button"
                    disabled={!selectionBounds}
                    onClick={handleClearSelection}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                    title="Clear highlighted cell(s) (Delete)"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                  {selectionBounds && (
                    <span className="font-mono text-[11px] text-teal-800 whitespace-nowrap">
                      {selectionBounds.cellCount === 1
                        ? '1 cell selected'
                        : `${selectionBounds.rows}×${selectionBounds.cols} (${selectionBounds.cellCount} cells)`}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs text-slate-500">
                  Tap any shift badge below to open the 29-code selector.
                </span>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-600">
              Viewing in <strong className="text-slate-900">Staff Read-Only Mode</strong>. Switch to Manager mode in the top bar to edit shifts, approvals, or remarks.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            {typeof syncVersion === 'number' && (
              <span className="font-mono text-slate-700">
                {syncPaused ? 'Sync paused (testing conflict)' : `Synced · v${syncVersion}`}
                {lastUpdatedBy ? ` · ${lastUpdatedBy}` : ''}
              </span>
            )}
            {isManager && onToggleSyncPaused && (
              <button
                type="button"
                onClick={onToggleSyncPaused}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  syncPaused
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title="Pause incoming live updates on this PC to simulate two PCs editing concurrently"
              >
                {syncPaused ? (
                  <>
                    <PlayCircle className="h-3.5 w-3.5" />
                    Resume Live Sync
                  </>
                ) : (
                  <>
                    <PauseCircle className="h-3.5 w-3.5" />
                    Pause Sync (Test Conflict)
                  </>
                )}
              </button>
            )}
            <span>
              {activeStaff.length} fictional staff{' '}
              <span aria-hidden="true">·</span> {days.length} days
            </span>
          </div>
        </div>

        {isManager && !paintMode && viewMode === 'grid' && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              Click to highlight · Double-click or Enter to pick code · Drag or Shift+Click for range · Ctrl+C / Ctrl+V to copy &amp; paste · Delete to clear
            </span>
            {copiedRange && (
              <span className="font-mono text-teal-800">
                Copied: {copiedRange.sourceLabel} ({copiedRange.sourcePeriodKey})
              </span>
            )}
          </div>
        )}

        {(clipboardFeedback || syncNotice) && (
          <div className="flex flex-col gap-1 border-t border-slate-200 pt-2.5 text-xs">
            {clipboardFeedback && (
              <div
                className={
                  clipboardFeedback.tone === 'warning'
                    ? 'text-amber-800 font-medium'
                    : 'text-teal-800 font-medium'
                }
              >
                {clipboardFeedback.text}
              </div>
            )}
            {syncNotice && (
              <div className="text-slate-700 font-medium">{syncNotice}</div>
            )}
          </div>
        )}
      </div>

      {/* Main Timetable: Sheet Grid View OR Mobile-Friendly Day Focus View */}
      {viewMode === 'grid' ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                {/* Row 1: Weekday Names (above dates, matching spreadsheet) */}
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-30 bg-slate-50 border-r border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 w-10 text-center"
                  >
                    No.
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky left-10 z-30 bg-slate-50 border-r border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 min-w-[185px]"
                  >
                    Staff Member
                  </th>
                  {days.map((d) => {
                    const holiday = holidayMap[d.dateIso];
                    return (
                      <th
                        key={`wd-${d.dateIso}`}
                        title={holiday ? `Public Holiday: ${holiday.name}` : d.dateIso}
                        className={`px-1 py-1.5 text-center text-[11px] font-medium border-r border-slate-200 min-w-[44px] ${
                          holiday
                            ? 'bg-rose-50 text-rose-800'
                            : d.isWeekend
                            ? 'bg-slate-100 text-slate-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {d.weekdayShort}
                      </th>
                    );
                  })}
                  <th
                    rowSpan={2}
                    className="border-r border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Assigned
                  </th>
                  <th
                    rowSpan={2}
                    className="border-r border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Weekly Hr
                  </th>
                  <th
                    rowSpan={2}
                    className="border-r border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-700 whitespace-nowrap min-w-[128px]"
                  >
                    Approval
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-700 whitespace-nowrap min-w-[180px]"
                  >
                    Remarks
                  </th>
                </tr>

                {/* Row 2: Date Numbers */}
                <tr className="bg-slate-50 border-b border-slate-200">
                  {days.map((d) => {
                    const holiday = holidayMap[d.dateIso];
                    const showMonthTag =
                      period.mode === 'custom' && d.day === 1;
                    return (
                      <th
                        key={`dt-${d.dateIso}`}
                        title={holiday ? `Public Holiday: ${holiday.name}` : d.dateIso}
                        className={`px-1 py-1.5 text-center font-mono text-xs font-semibold border-r border-slate-200 tabular-nums ${
                          holiday
                            ? 'bg-rose-100/80 text-rose-900'
                            : d.isWeekend
                            ? 'bg-slate-100 text-slate-800'
                            : 'text-slate-700'
                        }`}
                      >
                        <div>
                          {String(d.day).padStart(2, '0')}
                        </div>
                        {showMonthTag && (
                          <div className="text-[9px] font-medium text-teal-700">
                            {formatSheetTabCode(d.monthKey).slice(0, 3)}
                          </div>
                        )}
                        {holiday && (
                          <div className="text-[9px] font-bold tracking-tight text-rose-700">
                            PH
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {activeStaff.map((member, rowIdx) => {
                  const row = schedulesByStaffAndIso[member.id];
                  const meta = staffMonthMeta[member.id] ?? {
                    approval: 'Pending' as ApprovalState,
                    remarks: '',
                  };
                  const calcRow = reportRowByStaffId[member.id];
                  const periodApproval = getPeriodApprovalEntry(member.id);
                  const drifted =
                    periodApproval.approvedSnapshot &&
                    calcRow &&
                    hasSnapshotDrifted(
                      periodApproval.approvedSnapshot,
                      calcRow,
                      calculationSettings
                    );
                  const assignedCount =
                    staffShiftCounts[member.id]?.totalAssigned ?? 0;

                  return (
                    <tr
                      key={member.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="sticky left-0 z-20 bg-white border-r border-slate-200 px-3 py-2 text-center font-mono text-xs text-slate-500 tabular-nums">
                        {member.rowNum}
                      </td>
                      <td className="sticky left-10 z-20 bg-white border-r border-slate-200 px-3 py-2">
                        <div className="text-xs font-semibold text-slate-900 truncate max-w-[170px]">
                          {member.nickName}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[170px]">
                          {member.position}
                        </div>
                      </td>

                      {days.map((d, colIdx) => {
                        const code = readScheduleCell(row, d.dateIso);
                        const cfg = code ? configMap[code] : undefined;
                        const holiday = holidayMap[d.dateIso];
                        const dateLabel = `${d.weekdayShort} ${d.dateIso}`;
                        const dailyItem =
                          dailyByStaffAndDate[member.id]?.[d.dateIso];
                        const cellWarning =
                          (dailyItem && dailyItem.warnings.length > 0
                            ? dailyItem.warnings.join(' · ')
                            : '') ||
                          (dailyItem?.rlStatus === 'duplicate_blocked'
                            ? 'Duplicate RL blocked'
                            : dailyItem?.rlStatus === 'unlinked'
                            ? 'Unlinked RL'
                            : '');

                        const isSelected =
                          selectionBounds !== null &&
                          rowIdx >= selectionBounds.rowStart &&
                          rowIdx <= selectionBounds.rowEnd &&
                          colIdx >= selectionBounds.colStart &&
                          colIdx <= selectionBounds.colEnd;
                        const isFocusCell =
                          selectionFocus !== null &&
                          selectionFocus.rowIdx === rowIdx &&
                          selectionFocus.colIdx === colIdx;
                        const isCopiedCell =
                          copiedRange !== null &&
                          copiedRange.sourcePeriodKey === period.periodKey &&
                          rowIdx >= copiedRange.rowStart &&
                          rowIdx <= copiedRange.rowEnd &&
                          colIdx >= copiedRange.colStart &&
                          colIdx <= copiedRange.colEnd;

                        return (
                          <td
                            key={`${member.id}-${d.dateIso}`}
                            className={`border-r border-slate-200 p-0.5 text-center select-none ${
                              isSelected
                                ? 'bg-teal-100/60'
                                : holiday
                                ? 'bg-rose-50/40'
                                : d.isWeekend
                                ? 'bg-slate-50/60'
                                : ''
                            }`}
                          >
                            <button
                              type="button"
                              disabled={!isManager}
                              onMouseDown={(e) => {
                                if (!isManager || paintMode || e.button !== 0)
                                  return;
                                e.preventDefault();
                                const wasSoleSelected =
                                  selectionBounds !== null &&
                                  selectionBounds.cellCount === 1 &&
                                  selectionBounds.rowStart === rowIdx &&
                                  selectionBounds.colStart === colIdx;
                                mouseDownCellRef.current = {
                                  rowIdx,
                                  colIdx,
                                  wasSoleSelected,
                                  hadShiftKey: e.shiftKey,
                                };
                                setInspectedStaffId(member.id);
                                if (e.shiftKey && selectionAnchor) {
                                  setSelectionFocus({ rowIdx, colIdx });
                                } else {
                                setSelectionAnchor({ rowIdx, colIdx });
                                  setSelectionFocus({ rowIdx, colIdx });
                                  isDraggingRef.current = true;
                                  didDragRef.current = false;
                                }
                              }}
                              onMouseEnter={() => {
                                if (!isDraggingRef.current || paintMode) return;
                                didDragRef.current = true;
                                setSelectionFocus({ rowIdx, colIdx });
                              }}
                              onClick={() => {
                                if (!isManager) return;
                                if (paintMode) {
                                  onAssignShift(member.id, d.dateIso, paintCode);
                                  return;
                                }
                                const md = mouseDownCellRef.current;
                                mouseDownCellRef.current = null;
                                if (didDragRef.current) {
                                  didDragRef.current = false;
                                  return;
                                }
                                if (
                                  md &&
                                  md.rowIdx === rowIdx &&
                                  md.colIdx === colIdx &&
                                  md.wasSoleSelected &&
                                  !md.hadShiftKey
                                ) {
                                  openPickerForCoord({ rowIdx, colIdx });
                                }
                              }}
                              onDoubleClick={() => {
                                if (!isManager || paintMode) return;
                                setSelectionAnchor({ rowIdx, colIdx });
                                setSelectionFocus({ rowIdx, colIdx });
                                setInspectedStaffId(member.id);
                                openPickerForCoord({ rowIdx, colIdx });
                              }}
                              title={cellWarning || undefined}
                              aria-label={`${member.nickName} on ${dateLabel}: ${
                                code || 'Unassigned'
                              }${cellWarning ? ` (${cellWarning})` : ''}`}
                              aria-pressed={isSelected}
                              className={`relative w-full min-h-[38px] rounded flex items-center justify-center transition-colors focus:outline-none select-none ${
                                isManager
                                  ? 'cursor-pointer hover:bg-teal-50/70'
                                  : 'cursor-default'
                              } ${
                                isFocusCell
                                  ? 'ring-2 ring-inset ring-teal-600'
                                  : isSelected
                                  ? 'ring-1 ring-inset ring-teal-500/70'
                                  : ''
                              } ${
                                isCopiedCell
                                  ? 'outline-2 outline-dashed outline-teal-700 -outline-offset-2'
                                  : ''
                              }`}
                            >
                              <ShiftBadge code={code} config={cfg} compact />
                              {cellWarning && (
                                <span
                                  className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-rose-600"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          </td>
                        );
                      })}

                      {/* Assigned cell count */}
                      <td className="border-r border-slate-200 px-3 py-2 text-center font-mono text-xs font-semibold text-slate-800 tabular-nums">
                        {assignedCount}
                      </td>

                      {/* Weekly Hour Arrangement */}
                      <td className="border-r border-slate-200 px-3 py-2 text-center font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {member.weeklyHours}
                      </td>

                      {/* Approval Indicator */}
                      <td className="border-r border-slate-200 px-2 py-1.5">
                        {isManager ? (
                          <select
                            value={periodApproval.approval}
                            onChange={(e) =>
                              handleApprovalChange(
                                member.id,
                                e.target.value as ApprovalState
                              )
                            }
                            aria-label={`Approval status for ${member.nickName}`}
                            className={`w-full rounded-md border px-2 py-1 text-xs font-medium focus:outline-none focus:border-teal-600 ${
                              periodApproval.approval === 'Approved'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : periodApproval.approval === 'Needs Review'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            <option value="Pending">Pending</option>
                            <option value="Approved">
                              {calcRow?.approvalBlocked ? 'Approved (Blocked)' : 'Approved'}
                            </option>
                            <option value="Needs Review">Needs Review</option>
                          </select>
                        ) : (
                          <span
                            className={`text-xs font-medium ${
                              periodApproval.approval === 'Approved'
                                ? 'text-emerald-700'
                                : periodApproval.approval === 'Needs Review'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {periodApproval.approval}
                          </span>
                        )}
                        {drifted && (
                          <div className="text-[10px] text-rose-700 mt-0.5">
                            Changed since approval
                          </div>
                        )}
                        {periodApproval.needsReviewReason &&
                          periodApproval.approval === 'Needs Review' && (
                            <div
                              className="text-[10px] text-amber-800 mt-0.5 truncate max-w-[125px]"
                              title={periodApproval.needsReviewReason}
                            >
                              {periodApproval.needsReviewReason}
                            </div>
                          )}
                      </td>

                      {/* Remarks */}
                      <td className="px-2 py-1.5">
                        {isManager ? (
                          <input
                            type="text"
                            value={
                              remarkDrafts[member.id] !== undefined
                                ? remarkDrafts[member.id]
                                : meta.remarks
                            }
                            onChange={(e) =>
                              setRemarkDrafts((prev) => ({
                                ...prev,
                                [member.id]: e.target.value,
                              }))
                            }
                            onBlur={() => {
                              const nextVal = remarkDrafts[member.id];
                              if (
                                nextVal !== undefined &&
                                nextVal !== meta.remarks
                              ) {
                                onUpdateStaffMetaPatch(member.id, {
                                  remarks: nextVal,
                                });
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            placeholder="Add remark..."
                            aria-label={`Remarks for ${member.nickName}`}
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                          />
                        ) : (
                          <span className="text-xs text-slate-600">
                            {meta.remarks || '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}

                {activeStaff.length === 0 && (
                  <tr>
                    <td
                      colSpan={days.length + 6}
                      className="px-6 py-10 text-center text-sm text-slate-500"
                    >
                      No active staff match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Mobile-Friendly Day Focus View */
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const prev = days[Math.max(0, validFocusedDateIdx - 1)];
                  if (prev) setFocusedDateIso(prev.dateIso);
                }}
                disabled={validFocusedDateIdx <= 0}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Previous day"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                value={validFocusedDateIso}
                onChange={(e) => setFocusedDateIso(e.target.value)}
                aria-label="Select day"
                className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                {days.map((d) => (
                  <option key={d.dateIso} value={d.dateIso}>
                    {d.weekdayShort} {d.dateIso}
                    {holidayMap[d.dateIso] ? ' (PH)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  const next = days[Math.min(days.length - 1, validFocusedDateIdx + 1)];
                  if (next) setFocusedDateIso(next.dateIso);
                }}
                disabled={validFocusedDateIdx >= days.length - 1}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Next day"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {focusedDayInfo && holidayMap[focusedDayInfo.dateIso] && (
              <div className="text-xs font-medium text-rose-800">
                Public Holiday: {holidayMap[focusedDayInfo.dateIso].name}
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-200">
            {activeStaff.map((member) => {
              const code = readScheduleCell(
                schedulesByStaffAndIso[member.id],
                validFocusedDateIso
              );
              const cfg = code ? configMap[code] : undefined;
              const dateLabel = `${focusedDayInfo.weekdayShort} ${validFocusedDateIso}`;

              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {member.rowNum}. {member.nickName}
                    </div>
                    <div className="text-xs text-slate-500">
                      {member.position} <span aria-hidden="true">·</span>{' '}
                      {member.weeklyHours}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!isManager}
                    onClick={() =>
                      handleCellClick(member, validFocusedDateIso, dateLabel)
                    }
                    className={`min-h-[44px] min-w-[84px] rounded-lg border border-slate-200 px-3 py-2 flex items-center justify-center ${
                      isManager
                        ? 'hover:border-teal-600 hover:bg-teal-50/40'
                        : 'bg-slate-50 cursor-default'
                    }`}
                  >
                    <ShiftBadge code={code} config={cfg} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Familiar Spreadsheet Bottom Sections: Shift Counts + Working-Hour Checks + Remarks */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Section 1: Shift Counts (Verified direct cell counts) */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Shift Counts ({formatSheetTabCode(selectedMonth)})
              </h3>
              <p className="text-xs text-slate-500">
                Direct cell counts per code from the timetable above.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('codes')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              Configure Codes
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="px-3 py-2 text-xs font-semibold text-slate-700 sticky left-0 bg-slate-50 border-r border-slate-200">
                    Staff
                  </th>
                  <th className="px-2.5 py-2 text-center text-xs font-semibold text-slate-700 border-r border-slate-200">
                    Total
                  </th>
                  {activeCodesInMonth.map((code) => (
                    <th
                      key={`cnt-${code}`}
                      className="px-2.5 py-2 text-center font-mono text-xs font-semibold text-slate-700 border-r border-slate-200 last:border-r-0"
                    >
                      {code}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {activeStaff.map((member) => {
                  const info = staffShiftCounts[member.id];
                  return (
                    <tr key={`row-cnt-${member.id}`} className="hover:bg-slate-50">
                      <td className="px-3 py-2 text-xs font-medium text-slate-900 sticky left-0 bg-white border-r border-slate-200 whitespace-nowrap">
                        {member.nickName}
                      </td>
                      <td className="px-2.5 py-2 text-center font-mono text-xs font-semibold text-slate-900 border-r border-slate-200 tabular-nums">
                        {info?.totalAssigned ?? 0}
                      </td>
                      {activeCodesInMonth.map((code) => {
                        const n = info?.byCode[code] ?? 0;
                        return (
                          <td
                            key={`${member.id}-c-${code}`}
                            className={`px-2.5 py-2 text-center font-mono text-xs border-r border-slate-200 last:border-r-0 tabular-nums ${
                              n > 0
                                ? 'font-semibold text-slate-900'
                                : 'text-slate-300'
                            }`}
                          >
                            {n || '0'}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 2: Working-Hour Checks, Monthly Report Status & Remarks */}
        <div className="xl:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">
                  Working-Hour Checks &amp; Period Report
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Powered by the shared integer-minute engine ({formatPeriodDisplay(period)}).
                </p>
              </div>
              {inspectedRow?.status === 'needs_configuration' ? (
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              ) : inspectedRow?.isProvisional ? (
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              ) : null}
            </div>

            {activeStaff.length > 0 && inspectedStaff && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                <label
                  htmlFor="inspect-staff-select"
                  className="text-xs font-medium text-slate-600 whitespace-nowrap"
                >
                  Inspect staff:
                </label>
                <select
                  id="inspect-staff-select"
                  value={inspectedStaff.id}
                  onChange={(e) => setInspectedStaffId(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none min-w-0"
                >
                  {activeStaff.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nickName} ({m.weeklyHours})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {inspectedRow && (
              <>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {[
                    {
                      label: 'Reference Hours',
                      value: inspectedRow.referenceOverridden
                        ? `${formatHoursOrStatus(inspectedRow.referenceMinutes)} (calc ${formatHoursOrStatus(inspectedRow.calculatedReferenceMinutes)})`
                        : formatHoursOrStatus(inspectedRow.referenceMinutes),
                      missing: inspectedRow.referenceMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Actual Net Worked',
                      value: formatHoursOrStatus(inspectedRow.actualMinutes),
                      missing: inspectedRow.actualMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Paid Leave Hours',
                      value: formatHoursOrStatus(inspectedRow.paidLeaveMinutes),
                      missing: inspectedRow.paidLeaveMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'PH-Off Credit',
                      value: formatHoursOrStatus(inspectedRow.phOffCreditMinutes),
                      missing: inspectedRow.phOffCreditMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Total Paid Hours',
                      value: formatHoursOrStatus(inspectedRow.totalPaidMinutes),
                      missing: inspectedRow.totalPaidMinutes === null,
                      tone: 'accent' as const,
                    },
                    {
                      label: 'Variance',
                      value: `${formatHoursOrStatus(inspectedRow.varianceMinutes)}${inspectedRow.varianceExplanation ? ` · ${inspectedRow.varianceExplanation}` : ''}`,
                      missing: inspectedRow.varianceMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Unpaid Leave (UL / UL1)',
                      value: `${inspectedRow.ulOccurrences} occ. · ${formatHoursOrStatus(inspectedRow.ulMinutes)}`,
                      missing: inspectedRow.ulMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Normal OT',
                      value: formatHoursOrStatus(inspectedRow.normalOtMinutes),
                      missing: inspectedRow.normalOtMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'PH Work Overtime (×2 / ×3)',
                      value: `${inspectedRow.phWithinMinutes === null ? 'NC' : formatMinutesAsHours(inspectedRow.phWithinMinutes)} / ${inspectedRow.phAboveMinutes === null ? 'NC' : formatMinutesAsHours(inspectedRow.phAboveMinutes)} hr`,
                      missing:
                        inspectedRow.phWithinMinutes === null ||
                        inspectedRow.phAboveMinutes === null,
                      tone: 'default' as const,
                    },
                    {
                      label: 'RL (Open / Earn / Take / Close)',
                      value: `${inspectedRow.rlOpeningCount} / ${inspectedRow.rlEarnedCount} / ${inspectedRow.rlTakenCount} / ${inspectedRow.rlClosingCount}`,
                      missing: false,
                      tone: 'default' as const,
                    },
                    {
                      label: 'Lateness (manual mins)',
                      value: `${inspectedRow.latenessMinutes} min`,
                      missing: false,
                      tone: 'default' as const,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-4 px-3.5 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-700">{item.label}</span>
                      <span
                        className={`font-mono text-right ${
                          item.missing
                            ? 'text-amber-800'
                            : item.tone === 'accent'
                            ? 'font-bold text-teal-800'
                            : 'font-semibold text-slate-900'
                        }`}
                      >
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>

                {(inspectedRow.status === 'needs_configuration' ||
                  inspectedRow.isProvisional) && (
                  <div className="text-[11px] space-y-0.5 text-amber-900">
                    {inspectedRow.status === 'needs_configuration' && (
                      <div>
                        Needs configuration ({inspectedRow.missingConfigReasons.length}{' '}
                        item{inspectedRow.missingConfigReasons.length === 1 ? '' : 's'})
                      </div>
                    )}
                    {inspectedRow.isProvisional && (
                      <div className="text-rose-700">
                        Provisional: boundary week spans an unloaded month.
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                {inspectedRow && (
                  <button
                    type="button"
                    onClick={() => setBreakdownOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View Daily Breakdown
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateTab('reports')}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-800"
                >
                  Open Full Report →
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('holidays')}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Manage Public Holidays
              </button>
            </div>
          </div>

          {/* Monthly Roster Remarks Area */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="month-remarks"
                className="block text-sm font-semibold text-slate-900"
              >
                Monthly Timetable Remarks ({formatSheetTabCode(selectedMonth)})
              </label>
              {isManager && monthRemarksDraft !== monthRemarks && (
                <button
                  type="button"
                  onClick={() => onUpdateMonthRemarks(monthRemarksDraft)}
                  className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                >
                  <Check className="h-3 w-3" />
                  Save Remarks
                </button>
              )}
            </div>
            <textarea
              id="month-remarks"
              rows={3}
              disabled={!isManager}
              value={monthRemarksDraft}
              onChange={(e) => setMonthRemarksDraft(e.target.value)}
              onBlur={() => {
                if (isManager && monthRemarksDraft !== monthRemarks) {
                  onUpdateMonthRemarks(monthRemarksDraft);
                }
              }}
              placeholder="Add roster remarks, shift handover notes, or approval notes..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none disabled:opacity-75"
            />
          </div>
        </div>
      </div>

      {/* Compact Shift Code Legend Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-semibold text-slate-900">
            Shift & Leave Code Legend (29 Spreadsheet Codes)
          </h3>
          <button
            type="button"
            onClick={() => onNavigateTab('codes')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800"
          >
            Edit Meanings & Hours →
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {shiftConfigs.map((cfg) => {
            const colors = getCodeColors(cfg.colorGroup);
            return (
              <div
                key={cfg.code}
                title={
                  cfg.meaning
                    ? `${cfg.code}: ${cfg.meaning}`
                    : `${cfg.code}: Needs configuration`
                }
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs ${colors.bg} ${colors.border}`}
              >
                <span className={`font-mono font-semibold ${colors.text}`}>
                  {cfg.code}
                </span>
                <span className="text-[11px] text-slate-600">
                  {cfg.meaning || 'Needs config'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Shift Picker Modal */}
      {editingCell && (
        <ShiftPickerPopover
          staffName={editingCell.staffName}
          dateLabel={editingCell.dateLabel}
          currentCode={editingCell.currentCode}
          shiftConfigs={shiftConfigs}
          onSelect={(code) => {
            onAssignShift(editingCell.staffId, editingCell.dateIso, code);
            setEditingCell(null);
          }}
          onClose={() => setEditingCell(null)}
        />
      )}

      {/* Per-Staff Calculation Breakdown Modal */}
      {breakdownOpen && inspectedRow && (
        <StaffBreakdownModal
          row={inspectedRow}
          approvedSnapshot={getPeriodApprovalEntry(inspectedRow.staff.id).approvedSnapshot}
          currentSettings={calculationSettings}
          onClose={() => setBreakdownOpen(false)}
        />
      )}
    </div>
  );
}
