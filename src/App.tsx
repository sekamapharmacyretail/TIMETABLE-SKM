import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signInWithPopup, signOut, onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  CalendarRange,
  FileSpreadsheet,
  KeyRound,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  Shield,
  ShieldAlert,
  Tag,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebase';
import {
  bootstrapManagerWorkspaceIfNeeded,
  flagMonthApprovedReportsNeedsReview,
  migrateLegacyMonthMetaIfNeeded,
  removeAuthorizedUser,
  resolveUserRole,
  saveMonthRemarksTransaction,
  saveShiftBatchTransaction,
  saveShiftCellTransaction,
  saveStaffMetaPatchTransaction,
  saveWorkspaceConfigTransaction,
  stripPrivateFieldsFromStaff,
  TransactionConflictError,
  upsertAuthorizedUser,
  WorkspaceConfigPatch,
} from './lib/firestoreSync';
import {
  createInitialAppState,
  DEFAULT_CALCULATION_SETTINGS,
} from './data/sampleData';
import {
  ActiveTab,
  AuthorizedUserEntry,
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
  UserRole,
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
import { AccessControlView } from './components/AccessControlView';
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

function parseWorkspaceConfigDoc(d: Record<string, unknown>): WorkspaceConfigData {
  return {
    staff: (d.staff ?? []) as StaffMember[],
    shiftConfigs: (d.shiftConfigs ?? []) as ShiftCodeConfig[],
    holidays: (d.holidays ?? []) as PublicHoliday[],
    calculationSettings: (d.calculationSettings ??
      DEFAULT_CALCULATION_SETTINGS) as CalculationSettings,
    calculationRuleHistory: (d.calculationRuleHistory ??
      []) as CalculationSettings[],
    balancingPeriods: (d.balancingPeriods ?? []) as BalancingPeriodException[],
    replacementLeaveLinks: (d.replacementLeaveLinks ??
      []) as ReplacementLeaveLink[],
    dateScheduleOverrides: (d.dateScheduleOverrides ??
      []) as DateScheduleOverride[],
    version: Number(d.version ?? 1),
    updatedByEmail: String(d.updatedByEmail ?? ''),
    updatedByName: String(d.updatedByName ?? ''),
  };
}

function parseMonthDoc(
  monthKey: string,
  d: Record<string, unknown>
): MonthDocData {
  return {
    monthKey: String(d.monthKey ?? monthKey),
    schedules: (d.schedules ?? {}) as MonthDocData['schedules'],
    staffMonthMeta: (d.staffMonthMeta ?? {}) as MonthDocData['staffMonthMeta'],
    monthRemarks: String(d.monthRemarks ?? ''),
    version: Number(d.version ?? 1),
    updatedByEmail: String(d.updatedByEmail ?? ''),
    updatedByName: String(d.updatedByName ?? ''),
  };
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authCheckingRole, setAuthCheckingRole] = useState(false);
  const [serverRole, setServerRole] = useState<UserRole | null>(null);
  const [previewAsStaff, setPreviewAsStaff] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState<string>('2026-11');
  const [period, setPeriod] = useState<ReportingPeriod>(() =>
    makeCalendarMonthPeriod('2026-11')
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('timetable');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Shared Firestore state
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
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUserEntry[]>(
    []
  );
  // Manager-only separated sensitive documents (never subscribed to by staff accounts)
  const [privatePayroll, setPrivatePayroll] = useState<{
    staffSalaries: Record<string, number | null>;
    balancingPeriods: BalancingPeriodException[];
    dateScheduleOverrides: DateScheduleOverride[];
    version: number;
  }>({
    staffSalaries: {},
    balancingPeriods: [],
    dateScheduleOverrides: [],
    version: 0,
  });
  const [privateMonthMetaMap, setPrivateMonthMetaMap] = useState<
    Record<
      string,
      {
        staffMonthMeta: Record<string, StaffMonthMeta>;
        monthRemarks: string;
        version: number;
      }
    >
  >({});

  // Sync month docs needed for the active period, Sun–Sat boundary weeks, and prior RL takenDate reconciliation
  const neededMonthKeys = useMemo(() => {
    const keys = new Set(
      getMonthKeysForRange(period.startDate, period.endDate, true)
    );
    keys.add(selectedMonth);
    for (const link of configData.replacementLeaveLinks ?? []) {
      if (link.takenDate && link.takenDate <= period.endDate && /^\d{4}-\d{2}-\d{2}$/.test(link.takenDate)) {
        keys.add(link.takenDate.slice(0, 7));
      }
    }
    return Array.from(keys).sort().slice(-12); // Cap live listeners safely
  }, [period.startDate, period.endDate, selectedMonth, configData.replacementLeaveLinks]);
  const neededMonthKeysKey = neededMonthKeys.join(',');

  const activeMetaMonthKey =
    period.mode === 'calendar_month' ? period.periodKey : selectedMonth;

  const activeMonthData = useMemo(
    () =>
      monthDocsMap[activeMetaMonthKey] ?? makeEmptyMonthDoc(activeMetaMonthKey),
    [monthDocsMap, activeMetaMonthKey]
  );

  // Merged view for managers only; staff always get stripped roster-only state
  const mergedConfigData = useMemo<WorkspaceConfigData>(() => {
    if (serverRole !== 'manager') {
      return {
        ...configData,
        staff: stripPrivateFieldsFromStaff(configData.staff),
        balancingPeriods: [],
        dateScheduleOverrides: [],
      };
    }
    return {
      ...configData,
      staff: configData.staff.map((s) => {
        const privSalary = privatePayroll.staffSalaries[s.id];
        if (privSalary !== undefined) {
          return { ...s, basicMonthlySalary: privSalary };
        }
        return s;
      }),
      balancingPeriods:
        privatePayroll.balancingPeriods.length > 0
          ? privatePayroll.balancingPeriods
          : (configData.balancingPeriods ?? []),
      dateScheduleOverrides:
        privatePayroll.dateScheduleOverrides.length > 0
          ? privatePayroll.dateScheduleOverrides
          : (configData.dateScheduleOverrides ?? []),
    };
  }, [configData, privatePayroll, serverRole]);

  const activePrivateMeta = useMemo(() => {
    if (serverRole !== 'manager') {
      return {
        staffMonthMeta: {} as Record<string, StaffMonthMeta>,
        monthRemarks: '',
        version: 0,
      };
    }
    const priv = privateMonthMetaMap[activeMetaMonthKey];
    if (priv && (priv.version > 0 || Object.keys(priv.staffMonthMeta).length > 0 || priv.monthRemarks.length > 0)) {
      return priv;
    }
    return {
      staffMonthMeta: activeMonthData.staffMonthMeta,
      monthRemarks: activeMonthData.monthRemarks,
      version: priv?.version ?? 0,
    };
  }, [serverRole, privateMonthMetaMap, activeMetaMonthKey, activeMonthData]);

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
  const [workspaceReady, setWorkspaceReady] = useState(false);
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

  // Startup Firestore connectivity check
  useEffect(() => {
    testConnection();
  }, []);

  // Verify signed-in user and resolve server role from Firestore
  const evaluateUser = useCallback(async (firebaseUser: User | null) => {
    setUser(firebaseUser);
    setAuthError(null);
    setPreviewAsStaff(false);

    if (!firebaseUser) {
      setServerRole(null);
      setWorkspaceReady(false);
      setAuthReady(true);
      return;
    }

    setAuthCheckingRole(true);
    try {
      const res = await resolveUserRole(firebaseUser);
      if (!res.approved || !res.role) {
        setServerRole(null);
        setWorkspaceReady(false);
      } else {
        if (res.role === 'manager') {
          await bootstrapManagerWorkspaceIfNeeded(firebaseUser);
        }
        setServerRole(res.role);
        setWorkspaceReady(true);
      }
    } catch (err) {
      setFatalError(
        err instanceof Error ? err : new Error('Failed to verify authorization.')
      );
    } finally {
      setAuthCheckingRole(false);
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      evaluateUser(firebaseUser);
    });
    return () => unsub();
  }, [evaluateUser]);

  // Efficient listener 1: workspace/config (single document)
  useEffect(() => {
    if (!user || !serverRole || !workspaceReady) return;

    const unsub = onSnapshot(
      doc(db, 'workspace', 'config'),
      (snap) => {
        if (syncPausedRef.current) return;
        if (snap.exists()) {
          setConfigData(
            parseWorkspaceConfigDoc(snap.data() as Record<string, unknown>)
          );
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'workspace/config');
        } catch (err) {
          setFatalError(err as Error);
        }
      }
    );

    return () => unsub();
  }, [user, serverRole, workspaceReady]);

  // Efficient listener 2: only the month docs overlapping the active period + boundary weeks (1-3 docs)
  useEffect(() => {
    if (!user || !serverRole || !workspaceReady) return;
    const keys = neededMonthKeysKey ? neededMonthKeysKey.split(',') : [];
    const unsubs = keys.map((monthKey) =>
      onSnapshot(
        doc(db, 'months', monthKey),
        (snap) => {
          if (syncPausedRef.current) return;
          setMonthDocsMap((prev) => ({
            ...prev,
            [monthKey]: snap.exists()
              ? parseMonthDoc(
                  monthKey,
                  snap.data() as Record<string, unknown>
                )
              : makeEmptyMonthDoc(monthKey),
          }));
        },
        (error) => {
          try {
            handleFirestoreError(
              error,
              OperationType.GET,
              `months/${monthKey}`
            );
          } catch (err) {
            setFatalError(err as Error);
          }
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user, serverRole, workspaceReady, neededMonthKeysKey]);

  // Efficient listener 3 (Managers only): workspace/accessDirectory (single document)
  useEffect(() => {
    if (!user || serverRole !== 'manager' || !workspaceReady) return;

    const unsub = onSnapshot(
      doc(db, 'workspace', 'accessDirectory'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setAuthorizedUsers((d.users ?? []) as AuthorizedUserEntry[]);
        }
      },
      (error) => {
        try {
          handleFirestoreError(
            error,
            OperationType.GET,
            'workspace/accessDirectory'
          );
        } catch (err) {
          setFatalError(err as Error);
        }
      }
    );

    return () => unsub();
  }, [user, serverRole, workspaceReady]);

  // Efficient listener 4 (Managers only): workspace/privatePayroll (salaries, balancing exceptions, schedule overrides)
  useEffect(() => {
    if (!user || serverRole !== 'manager' || !workspaceReady) return;

    const unsub = onSnapshot(
      doc(db, 'workspace', 'privatePayroll'),
      (snap) => {
        if (syncPausedRef.current) return;
        if (snap.exists()) {
          const d = snap.data();
          setPrivatePayroll({
            staffSalaries: (d.staffSalaries ?? {}) as Record<string, number | null>,
            balancingPeriods: (d.balancingPeriods ?? []) as BalancingPeriodException[],
            dateScheduleOverrides: (d.dateScheduleOverrides ?? []) as DateScheduleOverride[],
            version: Number(d.version ?? 1),
          });
        }
      },
      (error) => {
        try {
          handleFirestoreError(
            error,
            OperationType.GET,
            'workspace/privatePayroll'
          );
        } catch (err) {
          setFatalError(err as Error);
        }
      }
    );

    return () => unsub();
  }, [user, serverRole, workspaceReady]);

  // Efficient listener 5 (Managers only): months/{monthKey}/private/meta (confidential remarks, lateness, overrides, snapshots, approvals)
  useEffect(() => {
    if (!user || serverRole !== 'manager' || !workspaceReady) return;
    const keys = neededMonthKeysKey ? neededMonthKeysKey.split(',') : [];
    const unsubs = keys.map((monthKey) =>
      onSnapshot(
        doc(db, 'months', monthKey, 'private', 'meta'),
        (snap) => {
          if (syncPausedRef.current) return;
          if (snap.exists()) {
            const d = snap.data();
            setPrivateMonthMetaMap((prev) => ({
              ...prev,
              [monthKey]: {
                staffMonthMeta: (d.staffMonthMeta ?? {}) as Record<string, StaffMonthMeta>,
                monthRemarks: String(d.monthRemarks ?? ''),
                version: Number(d.version ?? 1),
              },
            }));
          } else {
            setPrivateMonthMetaMap((prev) => ({
              ...prev,
              [monthKey]: { staffMonthMeta: {}, monthRemarks: '', version: 0 },
            }));
          }
        },
        (error) => {
          try {
            handleFirestoreError(
              error,
              OperationType.GET,
              `months/${monthKey}/private/meta`
            );
          } catch (err) {
            setFatalError(err as Error);
          }
        }
      )
    );

    // One-time safe migration if any loaded shared month doc still holds legacy private meta
    keys.forEach((monthKey) => {
      const md = monthDocsMap[monthKey];
      if (
        md &&
        (Object.keys(md.staffMonthMeta ?? {}).length > 0 ||
          (md.monthRemarks ?? '').length > 0)
      ) {
        migrateLegacyMonthMetaIfNeeded(monthKey, user).catch(() => {});
      }
    });

    return () => {
      unsubs.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, serverRole, workspaceReady, neededMonthKeysKey]);

  const refreshLatestFromServer = async () => {
    setSyncPaused(false);
    syncPausedRef.current = false;
    try {
      const [cfgSnap, ...mSnaps] = await Promise.all([
        getDoc(doc(db, 'workspace', 'config')),
        ...neededMonthKeys.map((mk) => getDoc(doc(db, 'months', mk))),
      ]);
      if (cfgSnap.exists()) {
        setConfigData(
          parseWorkspaceConfigDoc(cfgSnap.data() as Record<string, unknown>)
        );
      }
      setMonthDocsMap((prev) => {
        const next = { ...prev };
        neededMonthKeys.forEach((mk, idx) => {
          const snap = mSnaps[idx];
          next[mk] = snap.exists()
            ? parseMonthDoc(mk, snap.data() as Record<string, unknown>)
            : makeEmptyMonthDoc(mk);
        });
        return next;
      });
      if (serverRole === 'manager') {
        const [privPaySnap, ...privMetaSnaps] = await Promise.all([
          getDoc(doc(db, 'workspace', 'privatePayroll')),
          ...neededMonthKeys.map((mk) =>
            getDoc(doc(db, 'months', mk, 'private', 'meta'))
          ),
        ]);
        if (privPaySnap.exists()) {
          const d = privPaySnap.data();
          setPrivatePayroll({
            staffSalaries: (d.staffSalaries ?? {}) as Record<string, number | null>,
            balancingPeriods: (d.balancingPeriods ?? []) as BalancingPeriodException[],
            dateScheduleOverrides: (d.dateScheduleOverrides ?? []) as DateScheduleOverride[],
            version: Number(d.version ?? 1),
          });
        }
        setPrivateMonthMetaMap((prev) => {
          const next = { ...prev };
          neededMonthKeys.forEach((mk, idx) => {
            const snap = privMetaSnaps[idx];
            if (snap.exists()) {
              const d = snap.data();
              next[mk] = {
                staffMonthMeta: (d.staffMonthMeta ?? {}) as Record<string, StaffMonthMeta>,
                monthRemarks: String(d.monthRemarks ?? ''),
                version: Number(d.version ?? 1),
              };
            }
          });
          return next;
        });
      }
    } catch (err) {
      setFatalError(err as Error);
    }
  };

  const handleToggleSyncPaused = async () => {
    if (syncPaused) {
      await refreshLatestFromServer();
      setSyncNotice('Live sync resumed and refreshed from server.');
    } else {
      setSyncPaused(true);
      setSyncNotice(
        'Live sync paused on this PC. Edit the same cell on another PC/tab, then edit here to test conflict detection.'
      );
    }
  };

  // Effective UI role: non-managers can NEVER switch to manager mode
  const effectiveRole: UserRole =
    serverRole === 'manager' && !previewAsStaff ? 'manager' : 'staff';

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in failed.'
      );
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleAssignShift = async (
    staffId: string,
    dateIso: string,
    newCode: ShiftCode | ''
  ) => {
    if (!user || serverRole !== 'manager') return;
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
      const result = await saveShiftCellTransaction({
        monthKey,
        staffId,
        dayStr: dateIso,
        newCode,
        localExpectedValue,
        expectedVersion: targetDoc.version,
        user,
      });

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
      if (syncPaused) {
        await refreshLatestFromServer();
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
            await saveShiftCellTransaction({
              monthKey,
              staffId,
              dayStr: dateIso,
              newCode,
              localExpectedValue,
              expectedVersion: err.serverVersion,
              user,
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
    if (!user || serverRole !== 'manager' || updates.length === 0) return;

    // Group updates by YYYY-MM so cross-month custom-period pastes run 1 transaction per month doc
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
        const result = await saveShiftBatchTransaction({
          monthKey,
          patches,
          expectedVersion: targetDoc.version,
          user,
        });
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
              await saveShiftBatchTransaction({
                monthKey,
                patches,
                expectedVersion: err.serverVersion,
                user,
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

    if (syncPaused) {
      await refreshLatestFromServer();
    }
  };

  const handleUpdateStaffMetaPatch = async (
    staffId: string,
    patch: Partial<StaffMonthMeta>
  ) => {
    if (!user || serverRole !== 'manager') return;
    const staffMember = configData.staff.find((s) => s.id === staffId);
    const label = `${staffMember?.nickName ?? staffId} (${activeMetaMonthKey})`;
    setSyncNotice(null);

    try {
      const result = await saveStaffMetaPatchTransaction({
        monthKey: activeMetaMonthKey,
        staffId,
        patch,
        expectedVersion: activePrivateMeta.version,
        user,
      });
      if (result.mergedFromOtherPc) {
        setSyncNotice(
          `Saved ${label}. Merged with recent changes from ${result.mergedByEmail} (v${result.newVersion}).`
        );
      }
      if (syncPaused) {
        await refreshLatestFromServer();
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
            await saveStaffMetaPatchTransaction({
              monthKey: activeMetaMonthKey,
              staffId,
              patch,
              expectedVersion: err.serverVersion,
              user,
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
    if (!user || serverRole !== 'manager') return;
    const localExpectedRemarks = activePrivateMeta.monthRemarks;
    setSyncNotice(null);

    try {
      const result = await saveMonthRemarksTransaction({
        monthKey: activeMetaMonthKey,
        newRemarks,
        localExpectedRemarks,
        expectedVersion: activePrivateMeta.version,
        user,
      });
      if (result.mergedFromOtherPc) {
        setSyncNotice(
          `Saved monthly remarks. Merged with recent edits from ${result.mergedByEmail} (v${result.newVersion}).`
        );
      }
      if (syncPaused) {
        await refreshLatestFromServer();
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
            await saveMonthRemarksTransaction({
              monthKey: activeMetaMonthKey,
              newRemarks,
              localExpectedRemarks,
              expectedVersion: err.serverVersion,
              user,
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
    if (!user) return;
    let totalFlagged = 0;
    for (const mk of neededMonthKeys) {
      const pm = privateMonthMetaMap[mk];
      const md = monthDocsMap[mk];
      const metaMap = pm?.staffMonthMeta ?? md?.staffMonthMeta ?? {};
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
      totalFlagged += await flagMonthApprovedReportsNeedsReview({
        monthKey: mk,
        reason,
        user,
      });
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
    if (!user || serverRole !== 'manager') return;
    const localExpectedCalculationSettings =
      patch.calculationSettings !== undefined
        ? configData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
        : undefined;
    setSyncNotice(null);
    try {
      await saveWorkspaceConfigTransaction({
        patch,
        localExpectedCalculationSettings,
        expectedVersion: configData.version,
        user,
      });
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
            await saveWorkspaceConfigTransaction({
              patch,
              localExpectedCalculationSettings,
              expectedVersion: err.serverVersion,
              user,
              forceOverwrite: true,
            });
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
      { staff: [...mergedConfigData.staff, { ...member, id: newId }] },
      'Staff List'
    );
  };

  const handleUpdateStaff = (id: string, patch: Partial<StaffMember>) => {
    const nextStaff = mergedConfigData.staff.map((s) =>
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

  // --- Gate 1: Auth Loading ---
  if (!authReady || authCheckingRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-5 text-sm text-slate-700">
          Verifying Sekama Pharmacy sign-in and permissions...
        </div>
      </div>
    );
  }

  // --- Gate 2: Signed Out ---
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Sekama Pharmacy — Staff Timetable
            </h1>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Sign in with an approved Google account to view or manage the monthly timetable across your pharmacy computers.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1 text-[11px] text-slate-600">
            <div>
              <strong className="text-slate-800">Firebase Project:</strong>{' '}
              <span className="font-mono">{FIREBASE_PROJECT_ID}</span>
            </div>
            <div>
              <strong className="text-slate-800">Dataset Mode:</strong>{' '}
              Fictional sample staff & schedules only
            </div>
          </div>

          {authError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <LogIn className="h-4 w-4" />
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  // --- Gate 3: Signed In, Not Approved on Server ---
  if (!serverRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                Access Pending Manager Approval
              </h1>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                You are signed in as{' '}
                <strong className="font-mono text-slate-900">
                  {user.email}
                </strong>
                , which is not yet on the approved Sekama Pharmacy timetable access list in Firestore.
              </p>
              <p className="mt-2 text-xs text-slate-600">
                Ask an approved manager to add your Google email in the{' '}
                <strong>Access Control</strong> tab, then click Re-check Access.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => evaluateUser(user)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-check Access
            </button>
          </div>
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
    ...(serverRole === 'manager'
      ? [{ id: 'access' as const, label: 'Access Control', icon: Shield }]
      : []),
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

        <div className="border-t border-slate-200 p-4 space-y-1.5 text-[11px] text-slate-500">
          <div className="font-semibold text-slate-700 truncate">
            {user.email}
          </div>
          <div>
            Server role:{' '}
            <strong className="text-slate-800">
              {serverRole === 'manager' ? 'Manager (Edit)' : 'Staff (Read-Only)'}
            </strong>
          </div>
          <div className="font-mono text-[10px] text-slate-400 truncate" title={FIRESTORE_DATABASE_ID}>
            {FIREBASE_PROJECT_ID}
          </div>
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

          <div className="flex items-center gap-2 shrink-0">
            {serverRole === 'manager' ? (
              <div
                className="inline-flex items-center rounded-lg bg-slate-100 p-1"
                role="group"
                aria-label="Manager UI preview toggle"
                title="Preview convenience only — server permissions are enforced by Firestore"
              >
                <button
                  type="button"
                  onClick={() => setPreviewAsStaff(false)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    !previewAsStaff
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Manager
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAsStaff(true)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    previewAsStaff
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Preview Staff
                </button>
              </div>
            ) : (
              <span className="text-xs font-medium text-slate-600 whitespace-nowrap px-2">
                Staff (Read-Only)
              </span>
            )}

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {activeTab === 'timetable' && (
            <TimetableView
              selectedMonth={selectedMonth}
              onSelectMonth={setSelectedMonth}
              period={period}
              onChangePeriod={setPeriod}
              staff={
                effectiveRole === 'manager'
                  ? mergedConfigData.staff
                  : stripPrivateFieldsFromStaff(mergedConfigData.staff)
              }
              shiftConfigs={mergedConfigData.shiftConfigs}
              schedulesByStaffAndIso={schedulesByStaffAndIso}
              loadedMonthKeys={loadedMonthKeys}
              staffMonthMeta={
                effectiveRole === 'manager' ? activePrivateMeta.staffMonthMeta : {}
              }
              monthRemarks={
                effectiveRole === 'manager' ? activePrivateMeta.monthRemarks : ''
              }
              holidays={mergedConfigData.holidays}
              calculationSettings={
                mergedConfigData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
              }
              balancingPeriods={
                effectiveRole === 'manager' ? (mergedConfigData.balancingPeriods ?? []) : []
              }
              replacementLeaveLinks={mergedConfigData.replacementLeaveLinks ?? []}
              dateScheduleOverrides={
                effectiveRole === 'manager'
                  ? (mergedConfigData.dateScheduleOverrides ?? [])
                  : []
              }
              configVersion={mergedConfigData.version}
              currentUserEmail={user.email ?? ''}
              role={effectiveRole}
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
              shiftConfigs={mergedConfigData.shiftConfigs}
              role={effectiveRole}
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
              staff={
                effectiveRole === 'manager'
                  ? mergedConfigData.staff
                  : stripPrivateFieldsFromStaff(mergedConfigData.staff)
              }
              shiftConfigs={mergedConfigData.shiftConfigs}
              schedulesByStaffAndIso={schedulesByStaffAndIso}
              loadedMonthKeys={loadedMonthKeys}
              staffMonthMeta={
                effectiveRole === 'manager' ? activePrivateMeta.staffMonthMeta : {}
              }
              holidays={mergedConfigData.holidays}
              calculationSettings={
                mergedConfigData.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS
              }
              balancingPeriods={
                effectiveRole === 'manager' ? (mergedConfigData.balancingPeriods ?? []) : []
              }
              replacementLeaveLinks={mergedConfigData.replacementLeaveLinks ?? []}
              dateScheduleOverrides={
                effectiveRole === 'manager'
                  ? (mergedConfigData.dateScheduleOverrides ?? [])
                  : []
              }
              configVersion={mergedConfigData.version}
              currentUserEmail={user.email ?? ''}
              role={effectiveRole}
              onUpdateStaffMetaPatch={handleUpdateStaffMetaPatch}
              onSaveCalculationSettings={handleSaveCalculationSettings}
              onSaveBalancingPeriods={handleSaveBalancingPeriods}
              onSaveReplacementLeaveLinks={handleSaveReplacementLeaveLinks}
              onSaveDateScheduleOverrides={handleSaveDateScheduleOverrides}
            />
          )}

          {activeTab === 'staff' && (
            <StaffView
              staff={
                effectiveRole === 'manager'
                  ? mergedConfigData.staff
                  : stripPrivateFieldsFromStaff(mergedConfigData.staff)
              }
              role={effectiveRole}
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
              role={effectiveRole}
              onAddHoliday={handleAddHoliday}
              onRemoveHoliday={handleRemoveHoliday}
            />
          )}

          {activeTab === 'access' && serverRole === 'manager' && (
            <AccessControlView
              users={authorizedUsers}
              currentUserEmail={user.email ?? ''}
              onSaveUser={async (params) => {
                await upsertAuthorizedUser({
                  ...params,
                  currentUser: user,
                });
              }}
              onRemoveUser={async (emailKey) => {
                await removeAuthorizedUser({
                  emailKey,
                  currentUser: user,
                });
              }}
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
