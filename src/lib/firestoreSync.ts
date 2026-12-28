import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  createInitialAppState,
  DEFAULT_CALCULATION_SETTINGS,
} from '../data/sampleData';
import {
  ApprovalState,
  AuthorizedUserEntry,
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
  PeriodApprovalRecord,
  PublicHoliday,
  ReplacementLeaveLink,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  UserRole,
} from '../types/timetable';
import {
  BOOTSTRAP_OWNER_EMAIL,
  db,
  emailToDocKey,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  resolveCalculationSettingsMerge,
  resolveShiftBatchUpdate,
  resolveShiftCellUpdate,
  ShiftCellPatch,
} from './conflictMerge';

export class TransactionConflictError extends Error {
  public readonly yourValue: string;
  public readonly serverValue: string;
  public readonly serverVersion: number;
  public readonly updatedByEmail: string;

  constructor(params: {
    message: string;
    yourValue: string;
    serverValue: string;
    serverVersion: number;
    updatedByEmail: string;
  }) {
    super(params.message);
    this.name = 'TransactionConflictError';
    this.yourValue = params.yourValue;
    this.serverValue = params.serverValue;
    this.serverVersion = params.serverVersion;
    this.updatedByEmail = params.updatedByEmail;
  }
}

export async function resolveUserRole(user: User): Promise<{
  approved: boolean;
  role: UserRole | null;
}> {
  const email = user.email?.trim().toLowerCase() ?? '';
  if (!email || !user.emailVerified) {
    return { approved: false, role: null };
  }

  const key = emailToDocKey(email);
  const userPath = `authorizedUsers/${key}`;

  try {
    const snap = await getDoc(doc(db, 'authorizedUsers', key));
    if (snap.exists()) {
      const data = snap.data();
      if (
        data.active === true &&
        (data.role === 'manager' || data.role === 'staff')
      ) {
        return { approved: true, role: data.role as UserRole };
      }
      return { approved: false, role: null };
    }

    if (email === BOOTSTRAP_OWNER_EMAIL) {
      return { approved: true, role: 'manager' };
    }

    return { approved: false, role: null };
  } catch (error) {
    if (email === BOOTSTRAP_OWNER_EMAIL) {
      return { approved: true, role: 'manager' };
    }
    handleFirestoreError(error, OperationType.GET, userPath);
  }
}

export async function bootstrapManagerWorkspaceIfNeeded(
  user: User
): Promise<void> {
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const key = emailToDocKey(email);
  const sample = createInitialAppState();

  if (email === BOOTSTRAP_OWNER_EMAIL) {
    const ownerRef = doc(db, 'authorizedUsers', key);
    const dirRef = doc(db, 'workspace', 'accessDirectory');

    try {
      const [ownerSnap, dirSnap] = await Promise.all([
        getDoc(ownerRef),
        getDoc(dirRef),
      ]);

      if (!ownerSnap.exists() || !dirSnap.exists()) {
        const batch = writeBatch(db);
        const ownerEntry: AuthorizedUserEntry = {
          emailKey: key,
          email,
          displayName,
          role: 'manager',
          active: true,
        };

        if (!ownerSnap.exists()) {
          batch.set(ownerRef, {
            email,
            displayName,
            role: 'manager',
            active: true,
            addedByUid: user.uid,
            updatedByUid: user.uid,
            updatedByEmail: email,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        if (!dirSnap.exists()) {
          batch.set(dirRef, {
            users: [ownerEntry],
            version: 1,
            updatedAt: serverTimestamp(),
            updatedByUid: user.uid,
            updatedByEmail: email,
          });
        }

        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        'workspace/accessDirectory'
      );
    }
  }

  const configRef = doc(db, 'workspace', 'config');
  try {
    const configSnap = await getDoc(configRef);
    if (!configSnap.exists()) {
      await runTransaction(db, async (tx) => {
        const latest = await tx.get(configRef);
        if (!latest.exists()) {
          tx.set(configRef, {
            staff: sample.staff,
            shiftConfigs: sample.shiftConfigs,
            holidays: sample.holidays,
            calculationSettings: DEFAULT_CALCULATION_SETTINGS,
            calculationRuleHistory: [DEFAULT_CALCULATION_SETTINGS],
            balancingPeriods: [],
            replacementLeaveLinks: [],
            dateScheduleOverrides: [],
            version: 1,
            updatedAt: serverTimestamp(),
            updatedByUid: user.uid,
            updatedByEmail: email,
            updatedByName: displayName,
          });
        }
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'workspace/config');
  }

  for (const monthKey of ['2026-10', '2026-11', '2026-12']) {
    const monthRef = doc(db, 'months', monthKey);
    try {
      const mSnap = await getDoc(monthRef);
      if (!mSnap.exists()) {
        await runTransaction(db, async (tx) => {
          const latest = await tx.get(monthRef);
          if (!latest.exists()) {
            tx.set(monthRef, {
              monthKey,
              schedules: sample.schedules[monthKey] ?? {},
              staffMonthMeta: sample.staffMonthMeta[monthKey] ?? {},
              monthRemarks: sample.monthRemarks[monthKey] ?? '',
              version: 1,
              updatedAt: serverTimestamp(),
              updatedByUid: user.uid,
              updatedByEmail: email,
              updatedByName: displayName,
            });
          }
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `months/${monthKey}`);
    }
  }
}

function markApprovedRowsNeedsReview(
  metaMap: Record<string, StaffMonthMeta>,
  affectedStaffIds: string[],
  reason: string
): { nextMetaMap: Record<string, StaffMonthMeta>; flaggedCount: number } {
  const nextMetaMap: Record<string, StaffMonthMeta> = { ...metaMap };
  let flaggedCount = 0;

  for (const staffId of affectedStaffIds) {
    const existing = nextMetaMap[staffId];
    if (!existing) continue;

    let changed = false;
    const nextMeta: StaffMonthMeta = { ...existing };

    if (existing.approval === 'Approved') {
      nextMeta.approval = 'Needs Review';
      nextMeta.needsReviewReason = reason;
      changed = true;
    }

    if (existing.periodApprovals) {
      const nextPeriodApprovals: Record<string, PeriodApprovalRecord> = {
        ...existing.periodApprovals,
      };
      for (const [pKey, rec] of Object.entries(existing.periodApprovals)) {
        if (rec && rec.approval === 'Approved') {
          nextPeriodApprovals[pKey] = {
            ...rec,
            approval: 'Needs Review',
            needsReviewReason: reason,
            // Frozen approvedSnapshot preserved untouched!
          };
          changed = true;
        }
      }
      nextMeta.periodApprovals = nextPeriodApprovals;
    }

    if (changed) {
      nextMetaMap[staffId] = nextMeta;
      flaggedCount += 1;
    }
  }

  return { nextMetaMap, flaggedCount };
}

export async function saveShiftCellTransaction(params: {
  monthKey: string;
  staffId: string;
  dayStr: string;
  newCode: ShiftCode | '';
  localExpectedValue: ShiftCode | '';
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
  flaggedForReviewCount: number;
}> {
  const {
    monthKey,
    staffId,
    dayStr,
    newCode,
    localExpectedValue,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);

      if (!snap.exists()) {
        const key = /^\d{1,2}$/.test(dayStr)
          ? `${monthKey}-${String(Number(dayStr)).padStart(2, '0')}`
          : dayStr;
        const schedules = {
          [staffId]: {
            [key]: newCode,
          },
        };
        tx.set(monthRef, {
          monthKey,
          schedules,
          staffMonthMeta: {},
          monthRemarks: '',
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return {
          newVersion: 1,
          mergedFromOtherPc: false,
          flaggedForReviewCount: 0,
        };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverSchedules = (data.schedules ?? {}) as Record<
        string,
        Record<string, ShiftCode | ''>
      >;
      const serverMetaMap = (data.staffMonthMeta ?? {}) as Record<
        string,
        StaffMonthMeta
      >;
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      const outcome = resolveShiftCellUpdate({
        monthKey,
        serverSchedules,
        serverVersion,
        updatedByEmail,
        staffId,
        dayStr,
        newCode,
        localExpectedValue,
        expectedVersion,
        forceOverwrite,
      });

      if (outcome.status === 'conflict') {
        throw new TransactionConflictError({
          message: 'Another PC modified this exact cell.',
          yourValue: outcome.yourValue,
          serverValue: outcome.serverValue,
          serverVersion: outcome.serverVersion,
          updatedByEmail: outcome.updatedByEmail,
        });
      }

      const { nextMetaMap, flaggedCount } = markApprovedRowsNeedsReview(
        serverMetaMap,
        outcome.affectedStaffIds,
        `Schedule changed on ${dayStr} by ${email}`
      );

      tx.update(monthRef, {
        schedules: outcome.nextSchedules,
        ...(flaggedCount > 0 ? { staffMonthMeta: nextMetaMap } : {}),
        version: outcome.nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return {
        newVersion: outcome.nextVersion,
        mergedFromOtherPc: outcome.mergedFromOtherPc,
        mergedByEmail: outcome.mergedByEmail,
        flaggedForReviewCount: flaggedCount,
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export async function saveShiftBatchTransaction(params: {
  monthKey: string;
  patches: ShiftCellPatch[];
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
  flaggedForReviewCount: number;
}> {
  const {
    monthKey,
    patches,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);

      if (!snap.exists()) {
        const schedules: Record<string, Record<string, ShiftCode | ''>> = {};
        for (const p of patches) {
          const key = /^\d{1,2}$/.test(p.dayStr)
            ? `${monthKey}-${String(Number(p.dayStr)).padStart(2, '0')}`
            : p.dayStr;
          schedules[p.staffId] = {
            ...(schedules[p.staffId] ?? {}),
            [key]: p.newCode,
          };
        }
        tx.set(monthRef, {
          monthKey,
          schedules,
          staffMonthMeta: {},
          monthRemarks: '',
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return {
          newVersion: 1,
          mergedFromOtherPc: false,
          flaggedForReviewCount: 0,
        };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverSchedules = (data.schedules ?? {}) as Record<
        string,
        Record<string, ShiftCode | ''>
      >;
      const serverMetaMap = (data.staffMonthMeta ?? {}) as Record<
        string,
        StaffMonthMeta
      >;
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      const outcome = resolveShiftBatchUpdate({
        monthKey,
        serverSchedules,
        serverVersion,
        updatedByEmail,
        patches,
        expectedVersion,
        forceOverwrite,
      });

      if (outcome.status === 'conflict') {
        throw new TransactionConflictError({
          message:
            outcome.conflictCount === 1
              ? 'Another PC modified this exact cell.'
              : `Another PC modified ${outcome.conflictCount} of the target cells.`,
          yourValue: outcome.yourValue,
          serverValue: outcome.serverValue,
          serverVersion: outcome.serverVersion,
          updatedByEmail: outcome.updatedByEmail,
        });
      }

      const { nextMetaMap, flaggedCount } = markApprovedRowsNeedsReview(
        serverMetaMap,
        outcome.affectedStaffIds,
        `Schedule batch updated (${patches.length} cell(s)) by ${email}`
      );

      tx.update(monthRef, {
        schedules: outcome.nextSchedules,
        ...(flaggedCount > 0 ? { staffMonthMeta: nextMetaMap } : {}),
        version: outcome.nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return {
        newVersion: outcome.nextVersion,
        mergedFromOtherPc: outcome.mergedFromOtherPc,
        mergedByEmail: outcome.mergedByEmail,
        flaggedForReviewCount: flaggedCount,
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export async function saveStaffMetaPatchTransaction(params: {
  monthKey: string;
  staffId: string;
  patch: Partial<StaffMonthMeta>;
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
}> {
  const {
    monthKey,
    staffId,
    patch,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);

      if (!snap.exists()) {
        const meta: StaffMonthMeta = {
          approval: (patch.approval ?? 'Pending') as ApprovalState,
          remarks: patch.remarks ?? '',
          ...(patch.latenessMinutes !== undefined
            ? { latenessMinutes: Math.max(0, Math.round(patch.latenessMinutes)) }
            : {}),
          ...(patch.referenceOverride !== undefined
            ? { referenceOverride: patch.referenceOverride }
            : {}),
          ...(patch.approvedSnapshot !== undefined
            ? { approvedSnapshot: patch.approvedSnapshot }
            : {}),
          ...(patch.needsReviewReason !== undefined
            ? { needsReviewReason: patch.needsReviewReason }
            : {}),
          ...(patch.approvalOverride !== undefined
            ? { approvalOverride: patch.approvalOverride }
            : {}),
          ...(patch.periodApprovals !== undefined
            ? { periodApprovals: patch.periodApprovals }
            : {}),
        };
        tx.set(monthRef, {
          monthKey,
          schedules: {},
          staffMonthMeta: { [staffId]: meta },
          monthRemarks: '',
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return { newVersion: 1, mergedFromOtherPc: false };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverMetaMap = (data.staffMonthMeta ?? {}) as Record<
        string,
        StaffMonthMeta
      >;
      const existingRowMeta = serverMetaMap[staffId] ?? {
        approval: 'Pending' as ApprovalState,
        remarks: '',
      };
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      const mergedFromOtherPc =
        !forceOverwrite &&
        expectedVersion > 0 &&
        serverVersion !== expectedVersion;

      // Clean undefined keys because Firestore rejects undefined values
      const nextRowMeta: StaffMonthMeta = { ...existingRowMeta };
      if (patch.approval !== undefined) nextRowMeta.approval = patch.approval;
      if (patch.remarks !== undefined) nextRowMeta.remarks = patch.remarks;
      if (patch.latenessMinutes !== undefined) {
        nextRowMeta.latenessMinutes = Math.max(
          0,
          Math.round(patch.latenessMinutes)
        );
      }
      if (patch.referenceOverride !== undefined) {
        nextRowMeta.referenceOverride = patch.referenceOverride;
      }
      if (patch.approvedSnapshot !== undefined) {
        nextRowMeta.approvedSnapshot = patch.approvedSnapshot;
      }
      if (patch.needsReviewReason !== undefined) {
        nextRowMeta.needsReviewReason = patch.needsReviewReason;
      }
      if (patch.approvalOverride !== undefined) {
        nextRowMeta.approvalOverride = patch.approvalOverride;
      }
      if (patch.periodApprovals !== undefined) {
        // Merge periodApprovals by exact periodKey so custom periods NEVER overwrite other periods' approvals!
        nextRowMeta.periodApprovals = {
          ...(existingRowMeta.periodApprovals ?? {}),
          ...patch.periodApprovals,
        };
      }

      const nextMetaMap = {
        ...serverMetaMap,
        [staffId]: nextRowMeta,
      };

      const nextVersion = serverVersion + 1;
      tx.update(monthRef, {
        staffMonthMeta: nextMetaMap,
        version: nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return {
        newVersion: nextVersion,
        mergedFromOtherPc,
        mergedByEmail: mergedFromOtherPc ? updatedByEmail : undefined,
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export async function flagMonthApprovedReportsNeedsReview(params: {
  monthKey: string;
  reason: string;
  user: User;
}): Promise<number> {
  const { monthKey, reason, user } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);
      if (!snap.exists()) return 0;

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverMetaMap = (data.staffMonthMeta ?? {}) as Record<
        string,
        StaffMonthMeta
      >;
      const approvedIds = Object.entries(serverMetaMap)
        .filter(([, meta]) => {
          if (meta?.approval === 'Approved') return true;
          if (meta?.periodApprovals) {
            return Object.values(meta.periodApprovals).some(
              (rec) => rec?.approval === 'Approved'
            );
          }
          return false;
        })
        .map(([id]) => id);

      if (approvedIds.length === 0) return 0;

      const { nextMetaMap, flaggedCount } = markApprovedRowsNeedsReview(
        serverMetaMap,
        approvedIds,
        reason
      );
      if (flaggedCount === 0) return 0;

      tx.update(monthRef, {
        staffMonthMeta: nextMetaMap,
        version: serverVersion + 1,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return flaggedCount;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export async function saveStaffMetaTransaction(params: {
  monthKey: string;
  staffId: string;
  field: 'approval' | 'remarks';
  newValue: ApprovalState | string;
  localExpectedValue: ApprovalState | string;
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
}> {
  const {
    monthKey,
    staffId,
    field,
    newValue,
    localExpectedValue,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);

      if (!snap.exists()) {
        const meta: StaffMonthMeta = {
          approval:
            field === 'approval' ? (newValue as ApprovalState) : 'Pending',
          remarks: field === 'remarks' ? String(newValue) : '',
        };
        tx.set(monthRef, {
          monthKey,
          schedules: {},
          staffMonthMeta: { [staffId]: meta },
          monthRemarks: '',
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return { newVersion: 1, mergedFromOtherPc: false };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverMetaMap = (data.staffMonthMeta ?? {}) as Record<
        string,
        StaffMonthMeta
      >;
      const existingRowMeta = serverMetaMap[staffId] ?? {
        approval: 'Pending' as ApprovalState,
        remarks: '',
      };
      const serverVal = existingRowMeta[field];
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      let mergedFromOtherPc = false;
      if (
        !forceOverwrite &&
        expectedVersion > 0 &&
        serverVersion !== expectedVersion
      ) {
        if (serverVal !== localExpectedValue) {
          throw new TransactionConflictError({
            message: `Another PC modified ${field} for this staff row.`,
            yourValue: String(newValue) || '(Empty)',
            serverValue: String(serverVal) || '(Empty)',
            serverVersion,
            updatedByEmail,
          });
        }
        mergedFromOtherPc = true;
      }

      const nextMetaMap = {
        ...serverMetaMap,
        [staffId]: {
          ...existingRowMeta,
          [field]: newValue,
        },
      };

      const nextVersion = serverVersion + 1;
      tx.update(monthRef, {
        staffMonthMeta: nextMetaMap,
        version: nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return {
        newVersion: nextVersion,
        mergedFromOtherPc,
        mergedByEmail: mergedFromOtherPc ? updatedByEmail : undefined,
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export async function saveMonthRemarksTransaction(params: {
  monthKey: string;
  newRemarks: string;
  localExpectedRemarks: string;
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
}> {
  const {
    monthKey,
    newRemarks,
    localExpectedRemarks,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const monthRef = doc(db, 'months', monthKey);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(monthRef);

      if (!snap.exists()) {
        tx.set(monthRef, {
          monthKey,
          schedules: {},
          staffMonthMeta: {},
          monthRemarks: newRemarks,
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return { newVersion: 1, mergedFromOtherPc: false };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverRemarks = String(data.monthRemarks ?? '');
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      let mergedFromOtherPc = false;
      if (
        !forceOverwrite &&
        expectedVersion > 0 &&
        serverVersion !== expectedVersion
      ) {
        if (serverRemarks !== localExpectedRemarks) {
          throw new TransactionConflictError({
            message: 'Another PC updated the monthly roster remarks.',
            yourValue: newRemarks || '(Empty)',
            serverValue: serverRemarks || '(Empty)',
            serverVersion,
            updatedByEmail,
          });
        }
        mergedFromOtherPc = true;
      }

      const nextVersion = serverVersion + 1;
      tx.update(monthRef, {
        monthRemarks: newRemarks,
        version: nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

      return {
        newVersion: nextVersion,
        mergedFromOtherPc,
        mergedByEmail: mergedFromOtherPc ? updatedByEmail : undefined,
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `months/${monthKey}`);
  }
}

export interface WorkspaceConfigPatch {
  staff?: StaffMember[];
  shiftConfigs?: ShiftCodeConfig[];
  holidays?: PublicHoliday[];
  calculationSettings?: CalculationSettings;
  calculationRuleHistory?: CalculationSettings[];
  balancingPeriods?: BalancingPeriodException[];
  replacementLeaveLinks?: ReplacementLeaveLink[];
  dateScheduleOverrides?: DateScheduleOverride[];
}

export async function saveWorkspaceConfigTransaction(params: {
  patch: WorkspaceConfigPatch;
  localExpectedCalculationSettings?: CalculationSettings;
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<number> {
  const {
    patch,
    localExpectedCalculationSettings,
    expectedVersion,
    user,
    forceOverwrite = false,
  } = params;
  const email = user.email?.trim().toLowerCase() ?? '';
  const displayName = user.displayName || email;
  const configRef = doc(db, 'workspace', 'config');

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(configRef);
      const sample = createInitialAppState();

      if (!snap.exists()) {
        tx.set(configRef, {
          staff: patch.staff ?? sample.staff,
          shiftConfigs: patch.shiftConfigs ?? sample.shiftConfigs,
          holidays: patch.holidays ?? sample.holidays,
          calculationSettings:
            patch.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS,
          calculationRuleHistory: patch.calculationRuleHistory ?? [
            patch.calculationSettings ?? DEFAULT_CALCULATION_SETTINGS,
          ],
          balancingPeriods: patch.balancingPeriods ?? [],
          replacementLeaveLinks: patch.replacementLeaveLinks ?? [],
          dateScheduleOverrides: patch.dateScheduleOverrides ?? [],
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: user.uid,
          updatedByEmail: email,
          updatedByName: displayName,
        });
        return 1;
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      let resolvedCalculationSettings = patch.calculationSettings;

      const patchKeys = Object.keys(patch).filter(
        (k) => (patch as Record<string, unknown>)[k] !== undefined
      );
      const isSettingsOnlyUpdate =
        patch.calculationSettings !== undefined &&
        patchKeys.every(
          (k) => k === 'calculationSettings' || k === 'calculationRuleHistory'
        );

      if (
        !forceOverwrite &&
        expectedVersion > 0 &&
        serverVersion !== expectedVersion
      ) {
        if (isSettingsOnlyUpdate && localExpectedCalculationSettings && patch.calculationSettings) {
          const mergeRes = resolveCalculationSettingsMerge({
            serverSettings: (data.calculationSettings ??
              DEFAULT_CALCULATION_SETTINGS) as unknown as Record<string, unknown>,
            localExpectedSettings:
              localExpectedCalculationSettings as unknown as Record<string, unknown>,
            localNextSettings:
              patch.calculationSettings as unknown as Record<string, unknown>,
            serverVersion,
            expectedVersion,
            updatedByEmail,
            forceOverwrite,
          });
          if (mergeRes.status === 'conflict') {
            throw new TransactionConflictError({
              message: `Another PC modified the same calculation rule field(s): ${mergeRes.conflictingFields.join(', ')}.`,
              yourValue: mergeRes.yourValue,
              serverValue: mergeRes.serverValue,
              serverVersion: mergeRes.serverVersion,
              updatedByEmail: mergeRes.updatedByEmail,
            });
          }
          resolvedCalculationSettings =
            mergeRes.mergedSettings as unknown as CalculationSettings;
        } else {
          throw new TransactionConflictError({
            message:
              'Another PC updated Staff, Shift Codes, Holidays, or Calculation Rules since you opened this view.',
            yourValue: 'Your pending configuration update',
            serverValue: `Updated workspace config (v${serverVersion})`,
            serverVersion,
            updatedByEmail,
          });
        }
      }

      const nextVersion = serverVersion + 1;
      const updatePayload: Record<string, unknown> = {
        staff: patch.staff ?? data.staff,
        shiftConfigs: patch.shiftConfigs ?? data.shiftConfigs,
        holidays: patch.holidays ?? data.holidays,
        version: nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      };

      if (resolvedCalculationSettings !== undefined) {
        updatePayload.calculationSettings = resolvedCalculationSettings;
      }
      if (patch.calculationRuleHistory !== undefined) {
        updatePayload.calculationRuleHistory = patch.calculationRuleHistory;
      }
      if (patch.balancingPeriods !== undefined) {
        updatePayload.balancingPeriods = patch.balancingPeriods;
      }
      if (patch.replacementLeaveLinks !== undefined) {
        updatePayload.replacementLeaveLinks = patch.replacementLeaveLinks;
      }
      if (patch.dateScheduleOverrides !== undefined) {
        updatePayload.dateScheduleOverrides = patch.dateScheduleOverrides;
      }

      tx.update(configRef, updatePayload);
      return nextVersion;
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, 'workspace/config');
  }
}

export async function upsertAuthorizedUser(params: {
  targetEmail: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  currentUser: User;
}): Promise<void> {
  const cleanEmail = params.targetEmail.trim().toLowerCase();
  const key = emailToDocKey(cleanEmail);
  const currentEmail = params.currentUser.email?.trim().toLowerCase() ?? '';
  const userRef = doc(db, 'authorizedUsers', key);
  const dirRef = doc(db, 'workspace', 'accessDirectory');

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, dirSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(dirRef),
      ]);

      const existingUsers: AuthorizedUserEntry[] = dirSnap.exists()
        ? ((dirSnap.data().users ?? []) as AuthorizedUserEntry[])
        : [];
      const dirVersion = dirSnap.exists()
        ? Number(dirSnap.data().version ?? 1)
        : 0;

      const entry: AuthorizedUserEntry = {
        emailKey: key,
        email: cleanEmail,
        displayName: params.displayName.trim() || cleanEmail,
        role: params.role,
        active: params.active,
      };

      const idx = existingUsers.findIndex((u) => u.emailKey === key);
      const nextUsers =
        idx >= 0
          ? existingUsers.map((u, i) => (i === idx ? entry : u))
          : [...existingUsers, entry];

      if (userSnap.exists()) {
        tx.update(userRef, {
          role: params.role,
          active: params.active,
          displayName: entry.displayName,
          updatedAt: serverTimestamp(),
          updatedByUid: params.currentUser.uid,
          updatedByEmail: currentEmail,
        });
      } else {
        tx.set(userRef, {
          email: cleanEmail,
          displayName: entry.displayName,
          role: params.role,
          active: params.active,
          addedByUid: params.currentUser.uid,
          updatedByUid: params.currentUser.uid,
          updatedByEmail: currentEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (dirSnap.exists()) {
        tx.update(dirRef, {
          users: nextUsers,
          version: dirVersion + 1,
          updatedAt: serverTimestamp(),
          updatedByUid: params.currentUser.uid,
          updatedByEmail: currentEmail,
        });
      } else {
        tx.set(dirRef, {
          users: nextUsers,
          version: 1,
          updatedAt: serverTimestamp(),
          updatedByUid: params.currentUser.uid,
          updatedByEmail: currentEmail,
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `authorizedUsers/${key}`);
  }
}

export async function removeAuthorizedUser(params: {
  emailKey: string;
  currentUser: User;
}): Promise<void> {
  const currentEmail = params.currentUser.email?.trim().toLowerCase() ?? '';
  const userRef = doc(db, 'authorizedUsers', params.emailKey);
  const dirRef = doc(db, 'workspace', 'accessDirectory');

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, dirSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(dirRef),
      ]);

      if (userSnap.exists()) {
        tx.delete(userRef);
      }

      if (dirSnap.exists()) {
        const existingUsers = (dirSnap.data().users ??
          []) as AuthorizedUserEntry[];
        const dirVersion = Number(dirSnap.data().version ?? 1);
        const nextUsers = existingUsers.filter(
          (u) => u.emailKey !== params.emailKey
        );

        tx.update(dirRef, {
          users: nextUsers,
          version: dirVersion + 1,
          updatedAt: serverTimestamp(),
          updatedByUid: params.currentUser.uid,
          updatedByEmail: currentEmail,
        });
      }
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `authorizedUsers/${params.emailKey}`
    );
  }
}
