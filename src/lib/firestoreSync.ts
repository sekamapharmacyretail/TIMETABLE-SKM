import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { createInitialAppState } from '../data/sampleData';
import {
  ApprovalState,
  AuthorizedUserEntry,
  PublicHoliday,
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
      if (data.active === true && (data.role === 'manager' || data.role === 'staff')) {
        return { approved: true, role: data.role as UserRole };
      }
      return { approved: false, role: null };
    }

    // Bootstrapped primary owner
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

  // 1. Ensure bootstrapped owner has an explicit record in authorizedUsers + accessDirectory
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
      handleFirestoreError(error, OperationType.WRITE, 'workspace/accessDirectory');
    }
  }

  // 2. Seed fictional workspace/config if empty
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

  // 3. Seed fictional OCT26, NOV26, DEC26 sample months if not created yet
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
        const schedules = {
          [staffId]: {
            [dayStr]: newCode,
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
        return { newVersion: 1, mergedFromOtherPc: false };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverSchedules = (data.schedules ?? {}) as Record<
        string,
        Record<string, ShiftCode | ''>
      >;
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      const outcome = resolveShiftCellUpdate({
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

      tx.update(monthRef, {
        schedules: outcome.nextSchedules,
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
          schedules[p.staffId] = {
            ...(schedules[p.staffId] ?? {}),
            [p.dayStr]: p.newCode,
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
        return { newVersion: 1, mergedFromOtherPc: false };
      }

      const data = snap.data();
      const serverVersion = Number(data.version ?? 1);
      const serverSchedules = (data.schedules ?? {}) as Record<
        string,
        Record<string, ShiftCode | ''>
      >;
      const updatedByEmail = String(data.updatedByEmail ?? 'another PC');

      const outcome = resolveShiftBatchUpdate({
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

      tx.update(monthRef, {
        schedules: outcome.nextSchedules,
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
      };
    });
  } catch (error) {
    if (error instanceof TransactionConflictError) {
      throw error;
    }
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
          approval: field === 'approval' ? (newValue as ApprovalState) : 'Pending',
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
      if (!forceOverwrite && expectedVersion > 0 && serverVersion !== expectedVersion) {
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
      if (!forceOverwrite && expectedVersion > 0 && serverVersion !== expectedVersion) {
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

export async function saveWorkspaceConfigTransaction(params: {
  patch: Partial<{
    staff: StaffMember[];
    shiftConfigs: ShiftCodeConfig[];
    holidays: PublicHoliday[];
  }>;
  expectedVersion: number;
  user: User;
  forceOverwrite?: boolean;
}): Promise<number> {
  const { patch, expectedVersion, user, forceOverwrite = false } = params;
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

      if (!forceOverwrite && expectedVersion > 0 && serverVersion !== expectedVersion) {
        throw new TransactionConflictError({
          message:
            'Another PC updated Staff, Shift Codes, or Public Holidays since you opened this view.',
          yourValue: 'Your pending configuration update',
          serverValue: `Updated workspace config (v${serverVersion})`,
          serverVersion,
          updatedByEmail,
        });
      }

      const nextVersion = serverVersion + 1;
      tx.update(configRef, {
        staff: patch.staff ?? data.staff,
        shiftConfigs: patch.shiftConfigs ?? data.shiftConfigs,
        holidays: patch.holidays ?? data.holidays,
        version: nextVersion,
        updatedAt: serverTimestamp(),
        updatedByUid: user.uid,
        updatedByEmail: email,
        updatedByName: displayName,
      });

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
      const dirVersion = dirSnap.exists() ? Number(dirSnap.data().version ?? 1) : 0;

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
        const existingUsers = (dirSnap.data().users ?? []) as AuthorizedUserEntry[];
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
