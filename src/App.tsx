import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarRange,
  FileSpreadsheet,
  KeyRound,
  Menu,
  Tag,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  fetchMonthDoc,
  fetchWorkspaceConfig,
  flagMonthNeedsReview,
  getSavedDeviceLabel,
  saveMonthRemarks,
  saveShiftBatch,
  saveShiftCell,
  saveStaffMetaPatch,
  saveWorkspaceConfig,
  setSavedDeviceLabel,
  TransactionConflictError,
  type WorkspaceConfigPatch,
} from './lib/localSync';
import {
  createInitialAppState,
  DEFAULT_CALCULATION_SETTINGS,
} from './data/sampleData';
import type {
  ActiveTab,
  BalancingPeriodException,
  CalculationSettings,
  ConflictDetail,
  DateScheduleOverride,
  MonthDocData,
  PublicHoliday,
  ReplacementLeaveLink,
  ReportingPeriod,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  WorkspaceConfigData,
} from './types/timetable';
import {
  getMonthKeyFromIso,
  getMonthKeysForRange,
  makeCalendarMonthPeriod,
  mergeMonthSchedulesByIso,
  readScheduleCell,
} from './utils/dateHelpers';
import { TimetableView } from './components/TimetableView';
import { ShiftCodesView } from './components/ShiftCodesView';
import { ReportsView } from './components/ReportsView';
import { StaffView } from './components/StaffView';
import { HolidaysView } from './components/HolidaysView';
import { LocalBackupView } from './components/LocalBackupView';
import { ConflictModal } from './components/ConflictModal';

const FALLBACK_SAMPLE = createInitialAppState();

function makeEmptyMonthDoc(monthKey: string): MonthDocData {
  return {
    monthKey,
    schedules: {},
    staffMonthMeta: {},
    monthRemarks: '',
    version: 0,
    updatedByEmail: '',
    updatedByName: '',
  };
}

export default function App() {
  const [deviceLabel, setDeviceLabel] = useState<string>(() =>
    getSavedDeviceLabel()
  );
  const [selectedMonth, setSelectedMonth] = useState<string>('2026-11');
  const [period, setPeriod] = useState<ReportingPeriod>(() =>
    makeCalendarMonthPeriod('2026-11')
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('timetable');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Local SQLite workspace state
  const [configData, setConfigData] = useState<WorkspaceConfigData>({
    staff: FALLBACK_SAMPLE.staff,
    shiftConfigs: FALLBACK_SAMPLE.shiftConfigs,
    holidays: FALLBACK_SAMPLE.holidays,
    calculationSettings: DEFAULT_CALCULATION_SETTINGS,
    calculationRuleHistory: [],
    balancingPeriods: [],
    replacementLeaveLinks: [],
    dateScheduleOverrides: [],
    version: 0,
    updatedByEmail: '',
    updatedByName: '',
  });
  const [monthDocsMap, setMonthDocsMap] = useState<
    Record<string, MonthDocData>
  >({});

  // Load months needed for the active period, Sun–Sat boundary weeks, and prior RL takenDate reconciliation
  const neededMonthKeys = useMemo(() => {
    const keys = new Set(
      getMonthKeysForRange(period.startDate, period.endDate, true)
    );
    keys.add(selectedMonth);
    for (const link of configData.replacementLeaveLinks ?? []) {
      if (
        link.takenDate &&
        link.takenDate <= period.endDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(link.takenDate)
      ) {
        keys.add(link.takenDate.slice(0, 7));
      }
    }
    return Array.from(keys).sort().slice(-12);
  }, [
    period.startDate,
    period.endDate,
    selectedMonth,
    configData.replacementLeaveLinks,
  ]);
  const neededMonthKeysKey = neededMonthKeys.join(',');

  const activeMetaMonthKey =
    period.mode === 'calendar_month' ? period.periodKey : selectedMonth;

  const activeMonthData = useMemo(
    () =>
      monthDocsMap[activeMetaMonthKey] ?? makeEmptyMonthDoc(activeMetaMonthKey),
    [monthDocsMap, activeMetaMonthKey]
  );

  const loadedMonthKeys = useMemo(
    () => Object.keys(monthDocsMap),
    [monthDocsMap]
  );

  const schedulesByStaffAndIso = useMemo(() => {
    const rawMap: Record<
      string,
      Record<string, Record<string, ShiftCode | ''>>
    > = {};
    for (const [mk, md] of Object.entries(monthDocsMap)) {
      rawMap[mk] = md.schedules;
    }
    return mergeMonthSchedulesByIso(rawMap);
  }, [monthDocsMap]);

  // Sync & conflict state
  const [initialLoading, setInitialLoading] = useState(true);
  const [syncPaused, setSyncPaused] = useState(false);
  const syncPausedRef = useRef(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictDetail | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  useEffect(() => {
    syncPausedRef.current = syncPaused;
  }, [syncPaused]);

  const loadConfigAndMonths = useCallback(
    async (keys: string[]) => {
      const [cfg, ...months] = await Promise.all([
        fetchWorkspaceConfig(),
        ...keys.map((mk) => fetchMonthDoc(mk)),
      ]);
      setConfigData(cfg);
      setMonthDocsMap((prev) => {
        const next = { ...prev };
        keys.forEach((mk, idx) => {
          next[mk] = months[idx] ?? makeEmptyMonthDoc(mk);
        });
        return next;
      });
    },
    []
  );

  const refreshLatestFromServer = useCallback(async () => {
    setSyncPaused(false);
    syncPausedRef.current = false;
    const keys = neededMonthKeysKey ? neededMonthKeysKey.split(',') : [];
    try {
      await loadConfigAndMonths(keys);
    } catch (err) {
      setFatalError(
        err instanceof Error ? err : new Error('Failed to reach local server.')
      );
    }
  }, [neededMonthKeysKey, loadConfigAndMonths]);

  // Initial load & reload when visible month range changes
  useEffect(() => {
    let cancelled = false;
    const keys = neededMonthKeysKey ? neededMonthKeysKey.split(',') : [];
    loadConfigAndMonths(keys)
      .catch((err) => {
        if (!cancelled) {
          setFatalError(
            err instanceof Error
              ? err
              : new Error('Failed to connect to local SQLite server.')
          );
        }
      })
      .finally(() => {
        if (!cancelled) setInitialLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [neededMonthKeysKey, loadConfigAndMonths]);

  // Real-time multi-PC sync over same Wi-Fi via Server-Sent Events (with reconnect refresh)
  useEffect(() => {
    const keysRef = neededMonthKeysKey ? neededMonthKeysKey.split(',') : [];
    const es = new EventSource('/api/events');
    let openedOnce = false;

    es.onopen = () => {
      if (openedOnce && !syncPausedRef.current) {
        loadConfigAndMonths(keysRef).catch(() => {});
      }
      openedOnce = true;
    };

    es.addEventListener('config_updated', () => {
      if (syncPausedRef.current) return;
      fetchWorkspaceConfig()
        .then((cfg) => setConfigData(cfg))
        .catch(() => {});
    });

    es.addEventListener('month_updated', (ev) => {
      if (syncPausedRef.current) return;
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          monthKey?: string;
        };
        if (payload.monthKey && keysRef.includes(payload.monthKey)) {
          const mk = payload.monthKey;
          fetchMonthDoc(mk)
            .then((docData) => {
              setMonthDocsMap((prev) => ({ ...prev, [mk]: docData }));
            })
            .catch(() => {});
        }
      } catch {
        // ignore malformed event payload
      }
    });

    es.addEventListener('full_refresh', () => {
      if (syncPausedRef.current) return;
      loadConfigAndMonths(keysRef).catch(() => {});
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !syncPausedRef.current) {
        loadConfigAndMonths(keysRef).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      es.close();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [neededMonthKeysKey, loadConfigAndMonths]);

  const handleChangeDeviceLabel = (next: string) => {
    const cleaned = setSavedDeviceLabel(next);
    setDeviceLabel(cleaned);
  };

  const handleToggleSyncPaused = async () => {
    if (syncPaused) {
      await refreshLatestFromServer();
      setSyncNotice('Live sync resumed and refreshed from local server.');
    } else {
      setSyncPaused(true);
      setSyncNotice(
        'Live sync paused on this PC. Edit the same cell on another PC/tab, then edit here to test conflict detection.'
      );
    }
  };

  const handleAssignShift = async (
    staffId: string,
    dateIso: string,
    newCode: ShiftCode | ''
  ) => {
    const monthKey = getMonthKeyFromIso(dateIso);
    const targetDoc = monthDocsMap[monthKey] ?? makeEmptyMonthDoc(monthKey);
    const localExpectedValue = readScheduleCell(
      targetDoc.schedules[staffId],
      dateIso
    );
    const staffMember = configData.staff.find((s) => s.id === staffId);
    const label = `${staffMember?.nickName ?? staffId} · ${dateIso}`;
    setSyncNotice(null);

    try {
      const result = await saveShiftCell({
        monthKey,
        staffId,
        dayStr: dateIso,
        newCode,
        localExpectedValue,
        expectedVersion: targetDoc.version,
        updatedBy: deviceLabel,
      });

      const refreshed = await fetchMonthDoc(monthKey);
      setMonthDocsMap((prev) => ({ ...prev, [monthKey]: refreshed }));

      if (result.mergedFromOtherPc) {
        setSyncNotice(
          `Saved ${label}. Safely merged with recent edits from ${result.mergedByEmail} (v${result.newVersion}).${
            result.flaggedForReviewCount > 0
              ? ' Approved report marked Needs Review (snapshot preserved).'
              : ''
          }`
        );
      } else if (result.flaggedForReviewCount > 0) {
        setSyncNotice(
          `Saved ${label}. Approved report marked Needs Review while preserving its frozen snapshot.`
        );
      }
    } catch (err) {
      if (err instanceof TransactionConflictError) {
        setConflict({
          kind: 'shift',
          monthKey,
          title: label,
          yourValue: err.yourValue,
          serverValue: err.serverValue,
          serverVersion: err.serverVersion,
          updatedByEmail: err.updatedByEmail,
          retryForce: async () => {
            await saveShiftCell({
              monthKey,
              staffId,
              dayStr: dateIso,
              newCode,
              localExpectedValue,
              expectedVersion: err.serverVersion,
              updatedBy: deviceLabel,
              forceOverwrite: true,
            });
            await refreshLatestFromServer();
          },
        });
      } else {
        setFatalError(err as Error);
      }
    }
  };

  const handleBatchAssignShifts = async (
    updates: { staffId: string; dateIso: string; newCode: ShiftCode | '' }[],
    label: string
  ) => {
    if (updates.length === 0) return;

    const byMonth = new Map<
      string,
      {
        staffId: string;
        dayStr: string;
        newCode: ShiftCode | '';
        localExpectedValue: ShiftCode | '';
      }[]
    >();

    for (const u of updates) {
      const monthKey = getMonthKeyFromIso(u.dateIso);
      const targetDoc = monthDocsMap[monthKey] ?? makeEmptyMonthDoc(monthKey);
      const localExpectedValue = readScheduleCell(
        targetDoc.schedules[u.staffId],
        u.dateIso
      );
      if (u.newCode === localExpectedValue) continue;
      const list = byMonth.get(monthKey) ?? [];
      list.push({
        staffId: u.staffId,
        dayStr: u.dateIso,
        newCode: u.newCode,
        localExpectedValue,
      });
      byMonth.set(monthKey, list);
    }

    if (byMonth.size === 0) {
      setSyncNotice('All target cells already contain those shift codes.');
      return;
    }

    setSyncNotice(null);
    let totalPatched = 0;
    let totalFlagged = 0;
    let mergedAny = false;
    let lastMergedBy = '';

    for (const [monthKey, patches] of byMonth.entries()) {
      const targetDoc = monthDocsMap[monthKey] ?? makeEmptyMonthDoc(monthKey);
      try {
        const result = await saveShiftBatch({
          monthKey,
          patches,
          expectedVersion: targetDoc.version,
          updatedBy: deviceLabel,
        });
        const refreshed = await fetchMonthDoc(monthKey);
        setMonthDocsMap((prev) => ({ ...prev, [monthKey]: refreshed }));
        totalPatched += patches.length;
        totalFlagged += result.flaggedForReviewCount;
        if (result.mergedFromOtherPc) {
          mergedAny = true;
          lastMergedBy = result.mergedByEmail ?? 'another PC';
        }
      } catch (err) {
        if (err instanceof TransactionConflictError) {
          setConflict({
            kind: 'shift',
            monthKey,
            title: `${label} (${patches.length} cells in ${monthKey})`,
            yourValue: err.yourValue,
            serverValue: err.serverValue,
            serverVersion: err.serverVersion,
            updatedByEmail: err.updatedByEmail,
            retryForce: async () => {
              await saveShiftBatch({
                monthKey,
                patches,
                expectedVersion: err.serverVersion,
                updatedBy: deviceLabel,
                forceOverwrite: true,
              });
              await refreshLatestFromServer();
            },
          });
          return;
        } else {
          setFatalError(err as Error);
          return;
        }
      }
    }

    setSyncNotice(
      `${label}: updated ${totalPatched} cell${totalPatched === 1 ? '' : 's'}${
        mergedAny ? ` · merged with ${lastMergedBy}` : ''
      }${
        totalFlagged > 0
          ? ` · ${totalFlagged} approved report(s) marked Needs Review`
          : ''
      }.`
    );
  };

  const handleUpdateStaffMetaPatch = async (
    staffId: string,
    patch: Partial<StaffMonthMeta>
  ) => {
    const staffMember = configData.staff.find((s) => s.id === staffId);
    const label = `${staffMember?.nickName ?? staffId} (${activeMetaMonthKey})`;
    setSyncNotice(null);

    try {
      const result = await saveStaffMetaPatch({
        monthKey: activeMetaMonthKey,
        staffId,
        patch,
        expectedVersion: activeMonthData.version,
        updatedBy: deviceLabel,
      });
      const refreshed = await fetchMonthDoc(activeMetaMonthKey);
      setMonthDocsMap((prev) => ({
        ...prev,
        [activeMetaMonthKey]: refreshed,
      }));
      if (result.mergedFromOtherPc) {
        setSyncNotice(
          `Saved ${label}. Merged with recent changes from ${result.mergedByEmail} (v${result.newVersion}).`
        );
      }
    } catch (err) {
      if (err instanceof TransactionConflictError) {
        setConflict({
          kind: patch.approval !== undefined ? 'staffApproval' : 'staffRemarks',
          monthKey: activeMetaMonthKey,
          title: label,
          yourValue: err.yourValue,
          serverValue: err.serverValue,
          serverVersion: err.serverVersion,
          updatedByEmail: err.updatedByEmail,
          retryForce: async () => {
            await saveStaffMetaPatch({
              monthKey: activeMetaMonthKey,
              staffId,
              patch,
              expectedVersion: err.serverVersion,
              updatedBy: deviceLabel,
              forceOverwrite: true,
            });
            await refreshLatestFromServer();
          },
        });
      } else {
        setFatalError(err as Error);
      }
    }
  };

  const handleUpdateMonthRemarks = async (newRemarks: string) => {
    const localExpectedRemarks = activeMonthData.monthRemarks;
    setSyncNotice(null);

    try {
      const result = await saveMonthRemarks({
        monthKey: activeMetaMonthKey,
        newRemarks,
        localExpectedRemarks,
        expectedVersion: activeMonthData.version,
        updatedBy: deviceLabel,
      });
      const refreshed = await fetchMonthDoc(activeMetaMonthKey);
      setMonthDocsMap((prev) => ({
        ...prev,
        [activeMetaMonthKey]: refreshed,
      }));
      if (result.mergedFromOtherPc) {
        setSyncNotice(
          `Saved monthly remarks. Merged with recent edits from ${result.mergedByEmail} (v${result.newVersion}).`
        );
      }
    } catch (err) {
      if (err instanceof TransactionConflictError) {
        setConflict({
          kind: 'monthRemarks',
          monthKey: activeMetaMonthKey,
          title: `Monthly Remarks (${activeMetaMonthKey})`,
          yourValue: err.yourValue,
          serverValue: err.serverValue,
          serverVersion: err.serverVersion,
          updatedByEmail: err.updatedByEmail,
          retryForce: async () => {
            await saveMonthRemarks({
              monthKey: activeMetaMonthKey,
              newRemarks,
              localExpectedRemarks,
              expectedVersion: err.serverVersion,
              updatedBy: deviceLabel,
              forceOverwrite: true,
            });
            await refreshLatestFromServer();
          },
        });
      } else {
        setFatalError(err as Error);
      }
    }
  };

  const flagLoadedApprovedMonths = async (reason: string) => {
    let totalFlagged = 0;
    for (const mk of neededMonthKeys) {
      const md = monthDocsMap[mk];
      const metaMap = md?.staffMonthMeta ?? {};
      const hasApproved = Object.values(metaMap).some((m) => {
        if (m?.approval === 'Approved') return true;
        if (m?.periodApprovals) {
          return Object.values(m.periodApprovals).some(
            (rec) => rec?.approval === 'Approved'
          );
        }
        return false;
      });
      if (!hasApproved) continue;
      const count = await flagMonthNeedsReview({
        monthKey: mk,
        reason,
        updatedBy: deviceLabel,
      });
      if (count > 0) {
        totalFlagged += count;
        const refreshed = await fetchMonthDoc(mk);
        setMonthDocsMap((prev) => ({ ...prev, [mk]: refreshed }));
      }
    }
    if (totalFlagged > 0) {
      setSyncNotice(
        `Saved ${reason}. Marked ${totalFlagged} previously approved row(s) as Needs Review (frozen snapshots preserved).`
      );
    }
  };

  const saveConfigPatch = async (
    patch: WorkspaceConfigPatch,
    title: string,
    reviewReason?: string
  ) => {
    const localExpectedCalculationSettings =
      patch.calculationSettings !== undefined
        ? configData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
        : undefined;
    setSyncNotice(null);
    try {
      const nextCfg = await saveWorkspaceConfig({
        patch,
        localExpectedCalculationSettings,
        expectedVersion: configData.version,
        updatedBy: deviceLabel,
      });
      setConfigData(nextCfg);
      if (reviewReason) {
        await flagLoadedApprovedMonths(reviewReason);
      }
    } catch (err) {
      if (err instanceof TransactionConflictError) {
        setConflict({
          kind: 'config',
          monthKey: activeMetaMonthKey,
          title,
          yourValue: err.yourValue,
          serverValue: err.serverValue,
          serverVersion: err.serverVersion,
          updatedByEmail: err.updatedByEmail,
          retryForce: async () => {
            const nextCfg = await saveWorkspaceConfig({
              patch,
              localExpectedCalculationSettings,
              expectedVersion: err.serverVersion,
              updatedBy: deviceLabel,
              forceOverwrite: true,
            });
            setConfigData(nextCfg);
            if (reviewReason) {
              await flagLoadedApprovedMonths(reviewReason);
            }
            await refreshLatestFromServer();
          },
        });
      } else {
        setFatalError(err as Error);
      }
    }
  };

  const handleUpdateShiftConfig = (
    code: ShiftCode,
    patch: Partial<ShiftCodeConfig>
  ) => {
    const nextConfigs = configData.shiftConfigs.map((cfg) =>
      cfg.code === code ? { ...cfg, ...patch } : cfg
    );
    saveConfigPatch(
      { shiftConfigs: nextConfigs },
      `Shift Code ${code}`,
      `Shift code ${code} updated`
    );
  };

  const handleBulkUpdateShiftConfigs = (nextConfigs: ShiftCodeConfig[]) => {
    saveConfigPatch(
      { shiftConfigs: nextConfigs },
      'Shift Codes (RMS Defaults)',
      'Shift code categories updated'
    );
  };

  const handleAddStaff = (member: Omit<StaffMember, 'id'>) => {
    const newId = `staff-${Date.now()}`;
    saveConfigPatch(
      { staff: [...configData.staff, { ...member, id: newId }] },
      'Staff List'
    );
  };

  const handleUpdateStaff = (id: string, patch: Partial<StaffMember>) => {
    const nextStaff = configData.staff.map((s) =>
      s.id === id ? { ...s, ...patch } : s
    );
    saveConfigPatch(
      { staff: nextStaff },
      'Staff List',
      'Staff schedule/employment settings updated'
    );
  };

  const handleAddHoliday = (
    date: string,
    name: string,
    outletRegion?: string,
    actualDate?: string
  ) => {
    const newHoliday: PublicHoliday = {
      id: `ph-${Date.now()}`,
      date,
      name,
      outletRegion: outletRegion?.trim() || 'All',
      ...(actualDate?.trim() ? { actualDate: actualDate.trim() } : {}),
      isSamplePlaceholder: false,
    };
    saveConfigPatch(
      { holidays: [...configData.holidays, newHoliday] },
      'Public Holidays',
      `Public holiday added (${date})`
    );
  };

  const handleRemoveHoliday = (id: string) => {
    saveConfigPatch(
      { holidays: configData.holidays.filter((h) => h.id !== id) },
      'Public Holidays',
      'Public holiday removed'
    );
  };

  const handleSaveCalculationSettings = (next: CalculationSettings) => {
    const existingHistory = configData.calculationRuleHistory ?? [];
    const nextHistory = [
      ...existingHistory.filter((h) => h.effectiveFrom !== next.effectiveFrom),
      next,
    ].slice(-30);
    saveConfigPatch(
      {
        calculationSettings: next,
        calculationRuleHistory: nextHistory,
      },
      'Calculation Settings',
      `Calculation rules updated (effective ${next.effectiveFrom})`
    );
  };

  const handleSaveBalancingPeriods = (next: BalancingPeriodException[]) => {
    saveConfigPatch(
      { balancingPeriods: next },
      'Balancing Periods',
      'Approved balancing periods updated'
    );
  };

  const handleSaveReplacementLeaveLinks = (next: ReplacementLeaveLink[]) => {
    saveConfigPatch(
      { replacementLeaveLinks: next },
      'Replacement Leave Links',
      'Replacement leave links updated'
    );
  };

  const handleSaveDateScheduleOverrides = (next: DateScheduleOverride[]) => {
    saveConfigPatch(
      { dateScheduleOverrides: next },
      'Date Schedule Overrides',
      'Date-specific schedule overrides updated'
    );
  };

  if (initialLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-5 text-sm text-slate-700">
          Loading Sekama Pharmacy Timetable from local SQLite database...
        </div>
      </div>
    );
  }

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: typeof CalendarRange;
  }[] = [
    { id: 'timetable', label: 'Monthly Timetable', icon: CalendarRange },
    { id: 'codes', label: 'Shift Codes (29)', icon: Tag },
    { id: 'reports', label: 'Monthly Reports', icon: FileSpreadsheet },
    { id: 'staff', label: 'Staff Management', icon: Users },
    { id: 'holidays', label: 'Public Holidays', icon: KeyRound },
    { id: 'backup', label: 'Backup & Wi-Fi', icon: Wifi },
  ];

  const activeNavLabel =
    navItems.find((n) => n.id === activeTab)?.label ?? 'Monthly Timetable';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-14 items-center px-5 border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Sekama Pharmacy
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-teal-700' : 'text-slate-400'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-1 text-[11px] text-slate-500">
          <div className="font-semibold text-slate-700 truncate">
            {deviceLabel}
          </div>
          <div>Local SQLite · Same Wi-Fi</div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-slate-900/40"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-64 bg-white h-full border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex h-14 items-center justify-between px-4 border-b border-slate-200">
              <span className="text-base font-bold text-slate-900">
                Sekama Pharmacy
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1" aria-label="Mobile">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-3 text-sm font-medium ${
                      isActive
                        ? 'bg-teal-50 text-teal-800 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="text-sm font-semibold text-slate-900 truncate">
              <span className="hidden sm:inline text-slate-500 font-normal">
                Timetable Workspace /{' '}
              </span>
              {activeNavLabel}{' '}
              <span className="font-mono text-xs text-teal-700">
                · {period.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('backup')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Wifi className="h-3.5 w-3.5 text-teal-700" />
            <span className="hidden sm:inline">Backup &amp; Wi-Fi</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {activeTab === 'timetable' && (
            <TimetableView
              selectedMonth={selectedMonth}
              onSelectMonth={setSelectedMonth}
              period={period}
              onChangePeriod={setPeriod}
              staff={configData.staff}
              shiftConfigs={configData.shiftConfigs}
              schedulesByStaffAndIso={schedulesByStaffAndIso}
              loadedMonthKeys={loadedMonthKeys}
              staffMonthMeta={activeMonthData.staffMonthMeta}
              monthRemarks={activeMonthData.monthRemarks}
              holidays={configData.holidays}
              calculationSettings={
                configData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
              }
              balancingPeriods={configData.balancingPeriods ?? []}
              replacementLeaveLinks={configData.replacementLeaveLinks ?? []}
              dateScheduleOverrides={configData.dateScheduleOverrides ?? []}
              configVersion={configData.version}
              currentUserEmail={deviceLabel}
              role="manager"
              onAssignShift={handleAssignShift}
              onBatchAssignShifts={handleBatchAssignShifts}
              onUpdateStaffMetaPatch={handleUpdateStaffMetaPatch}
              onUpdateMonthRemarks={handleUpdateMonthRemarks}
              onNavigateTab={(tab) => setActiveTab(tab)}
              syncVersion={activeMonthData.version}
              lastUpdatedBy={activeMonthData.updatedByEmail}
              syncPaused={syncPaused}
              onToggleSyncPaused={handleToggleSyncPaused}
              syncNotice={syncNotice}
            />
          )}

          {activeTab === 'codes' && (
            <ShiftCodesView
              shiftConfigs={configData.shiftConfigs}
              role="manager"
              onUpdateShiftConfig={handleUpdateShiftConfig}
              onBulkUpdateShiftConfigs={handleBulkUpdateShiftConfigs}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              selectedMonth={selectedMonth}
              onSelectMonth={setSelectedMonth}
              period={period}
              onChangePeriod={setPeriod}
              staff={configData.staff}
              shiftConfigs={configData.shiftConfigs}
              schedulesByStaffAndIso={schedulesByStaffAndIso}
              loadedMonthKeys={loadedMonthKeys}
              staffMonthMeta={activeMonthData.staffMonthMeta}
              holidays={configData.holidays}
              calculationSettings={
                configData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
              }
              balancingPeriods={configData.balancingPeriods ?? []}
              replacementLeaveLinks={configData.replacementLeaveLinks ?? []}
              dateScheduleOverrides={configData.dateScheduleOverrides ?? []}
              configVersion={configData.version}
              currentUserEmail={deviceLabel}
              role="manager"
              onUpdateStaffMetaPatch={handleUpdateStaffMetaPatch}
              onSaveCalculationSettings={handleSaveCalculationSettings}
              onSaveBalancingPeriods={handleSaveBalancingPeriods}
              onSaveReplacementLeaveLinks={handleSaveReplacementLeaveLinks}
              onSaveDateScheduleOverrides={handleSaveDateScheduleOverrides}
            />
          )}

          {activeTab === 'staff' && (
            <StaffView
              staff={configData.staff}
              role="manager"
              onAddStaff={handleAddStaff}
              onUpdateStaff={handleUpdateStaff}
            />
          )}

          {activeTab === 'holidays' && (
            <HolidaysView
              holidays={configData.holidays}
              calculationSettings={
                configData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
              }
              role="manager"
              onAddHoliday={handleAddHoliday}
              onRemoveHoliday={handleRemoveHoliday}
            />
          )}

          {activeTab === 'backup' && (
            <LocalBackupView
              deviceLabel={deviceLabel}
              onChangeDeviceLabel={handleChangeDeviceLabel}
              onBackupRestored={refreshLatestFromServer}
            />
          )}
        </main>
      </div>

      {conflict && (
        <ConflictModal
          conflict={conflict}
          busy={conflictBusy}
          onKeepServer={async () => {
            setConflict(null);
            await refreshLatestFromServer();
            setSyncNotice('Kept the other PC’s saved version and refreshed.');
          }}
          onForceMine={async () => {
            setConflictBusy(true);
            try {
              await conflict.retryForce();
              setConflict(null);
              setSyncNotice('Applied your change over the previous version.');
            } catch (err) {
              setFatalError(err as Error);
            } finally {
              setConflictBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}
