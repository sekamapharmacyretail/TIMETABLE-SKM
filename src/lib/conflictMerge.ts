import { ShiftCode } from '../types/timetable';
import { normalizeMonthSchedulesToIso, readScheduleCell } from '../utils/dateHelpers';

export interface ShiftCellPatch {
  staffId: string;
  dayStr: string; // Full ISO date YYYY-MM-DD (legacy day numbers also accepted)
  newCode: ShiftCode | '';
  localExpectedValue: ShiftCode | '';
}

export interface ShiftCellMergeParams {
  monthKey?: string;
  serverSchedules: Record<string, Record<string, ShiftCode | ''>>;
  serverVersion: number;
  updatedByEmail: string;
  staffId: string;
  dayStr: string;
  newCode: ShiftCode | '';
  localExpectedValue: ShiftCode | '';
  expectedVersion: number;
  forceOverwrite?: boolean;
}

export interface ShiftBatchMergeParams {
  monthKey?: string;
  serverSchedules: Record<string, Record<string, ShiftCode | ''>>;
  serverVersion: number;
  updatedByEmail: string;
  patches: ShiftCellPatch[];
  expectedVersion: number;
  forceOverwrite?: boolean;
}

export type ShiftCellMergeResult =
  | {
      status: 'ok';
      nextSchedules: Record<string, Record<string, ShiftCode | ''>>;
      nextVersion: number;
      mergedFromOtherPc: boolean;
      mergedByEmail?: string;
      affectedStaffIds: string[];
    }
  | {
      status: 'conflict';
      yourValue: string;
      serverValue: string;
      serverVersion: number;
      updatedByEmail: string;
      conflictCount: number;
    };

function resolveTargetKey(monthKey: string | undefined, dayStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    return dayStr;
  }
  if (monthKey && /^\d{1,2}$/.test(dayStr)) {
    return `${monthKey}-${String(Number(dayStr)).padStart(2, '0')}`;
  }
  return dayStr;
}

export function resolveShiftBatchUpdate(
  params: ShiftBatchMergeParams
): ShiftCellMergeResult {
  const {
    monthKey,
    serverSchedules,
    serverVersion,
    updatedByEmail,
    patches,
    expectedVersion,
    forceOverwrite = false,
  } = params;

  const conflicts: {
    staffId: string;
    dayStr: string;
    yourValue: string;
    serverValue: string;
  }[] = [];

  let mergedFromOtherPc = false;

  if (!forceOverwrite && expectedVersion > 0 && serverVersion !== expectedVersion) {
    for (const patch of patches) {
      const targetKey = resolveTargetKey(monthKey, patch.dayStr);
      const serverCellVal = /^\d{4}-\d{2}-\d{2}$/.test(targetKey)
        ? readScheduleCell(serverSchedules[patch.staffId], targetKey)
        : (serverSchedules[patch.staffId]?.[targetKey] ?? '');

      if (serverCellVal !== patch.localExpectedValue) {
        conflicts.push({
          staffId: patch.staffId,
          dayStr: targetKey,
          yourValue: patch.newCode || '(Empty)',
          serverValue: serverCellVal || '(Empty)',
        });
      }
    }

    if (conflicts.length > 0) {
      const first = conflicts[0];
      return {
        status: 'conflict',
        yourValue:
          conflicts.length === 1
            ? first.yourValue
            : `${conflicts.length} cells (first: ${first.yourValue})`,
        serverValue:
          conflicts.length === 1
            ? first.serverValue
            : `${conflicts.length} cells modified (first: ${first.serverValue})`,
        serverVersion,
        updatedByEmail,
        conflictCount: conflicts.length,
      };
    }

    mergedFromOtherPc = true;
  }

  // Normalize affected rows to full ISO dates when monthKey is provided
  const nextSchedules: Record<string, Record<string, ShiftCode | ''>> = {
    ...serverSchedules,
  };
  const affectedSet = new Set<string>();

  for (const patch of patches) {
    affectedSet.add(patch.staffId);
  }

  for (const staffId of affectedSet) {
    if (monthKey && nextSchedules[staffId]) {
      const { normalized } = normalizeMonthSchedulesToIso(monthKey, {
        [staffId]: nextSchedules[staffId],
      });
      nextSchedules[staffId] = { ...normalized[staffId] };
    } else {
      nextSchedules[staffId] = { ...(nextSchedules[staffId] ?? {}) };
    }
  }

  for (const patch of patches) {
    const targetKey = resolveTargetKey(monthKey, patch.dayStr);
    nextSchedules[patch.staffId][targetKey] = patch.newCode;
  }

  return {
    status: 'ok',
    nextSchedules,
    nextVersion: serverVersion + 1,
    mergedFromOtherPc,
    mergedByEmail: mergedFromOtherPc ? updatedByEmail : undefined,
    affectedStaffIds: Array.from(affectedSet),
  };
}

export function resolveShiftCellUpdate(
  params: ShiftCellMergeParams
): ShiftCellMergeResult {
  return resolveShiftBatchUpdate({
    monthKey: params.monthKey,
    serverSchedules: params.serverSchedules,
    serverVersion: params.serverVersion,
    updatedByEmail: params.updatedByEmail,
    expectedVersion: params.expectedVersion,
    forceOverwrite: params.forceOverwrite,
    patches: [
      {
        staffId: params.staffId,
        dayStr: params.dayStr,
        newCode: params.newCode,
        localExpectedValue: params.localExpectedValue,
      },
    ],
  });
}

export interface CalculationSettingsMergeParams {
  serverSettings: Record<string, unknown>;
  localExpectedSettings: Record<string, unknown>;
  localNextSettings: Record<string, unknown>;
  serverVersion: number;
  expectedVersion: number;
  updatedByEmail: string;
  forceOverwrite?: boolean;
}

export type CalculationSettingsMergeResult =
  | {
      status: 'ok';
      mergedSettings: Record<string, unknown>;
      nextVersion: number;
      mergedFromOtherPc: boolean;
      changedFields: string[];
    }
  | {
      status: 'conflict';
      conflictingFields: string[];
      yourValue: string;
      serverValue: string;
      serverVersion: number;
      updatedByEmail: string;
    };

/**
 * Field-level 3-way merge for CalculationSettings across two PCs.
 * - Edits to DIFFERENT fields auto-merge without data loss.
 * - Concurrent edits to the SAME field trigger a conflict showing both values.
 */
export function resolveCalculationSettingsMerge(
  params: CalculationSettingsMergeParams
): CalculationSettingsMergeResult {
  const {
    serverSettings,
    localExpectedSettings,
    localNextSettings,
    serverVersion,
    expectedVersion,
    updatedByEmail,
    forceOverwrite = false,
  } = params;

  const allKeys = Array.from(
    new Set([
      ...Object.keys(serverSettings ?? {}),
      ...Object.keys(localExpectedSettings ?? {}),
      ...Object.keys(localNextSettings ?? {}),
    ])
  );

  const localChangedKeys = allKeys.filter(
    (k) => (localNextSettings[k] ?? null) !== (localExpectedSettings[k] ?? null)
  );

  if (forceOverwrite || expectedVersion <= 0 || serverVersion === expectedVersion) {
    return {
      status: 'ok',
      mergedSettings: { ...serverSettings, ...localNextSettings },
      nextVersion: serverVersion + 1,
      mergedFromOtherPc: false,
      changedFields: localChangedKeys,
    };
  }

  // Server moved ahead — check per-field 3-way conflicts
  const conflictingFields: string[] = [];
  const mergedSettings: Record<string, unknown> = { ...serverSettings };

  for (const key of localChangedKeys) {
    const serverVal = serverSettings[key] ?? null;
    const baseVal = localExpectedSettings[key] ?? null;
    const localVal = localNextSettings[key] ?? null;

    if (serverVal !== baseVal && serverVal !== localVal) {
      conflictingFields.push(key);
    } else {
      mergedSettings[key] = localNextSettings[key];
    }
  }

  if (conflictingFields.length > 0) {
    return {
      status: 'conflict',
      conflictingFields,
      yourValue: conflictingFields
        .map((k) => `${k}: ${String(localNextSettings[k] ?? '(unset)')}`)
        .join(', '),
      serverValue: conflictingFields
        .map((k) => `${k}: ${String(serverSettings[k] ?? '(unset)')}`)
        .join(', '),
      serverVersion,
      updatedByEmail,
    };
  }

  return {
    status: 'ok',
    mergedSettings,
    nextVersion: serverVersion + 1,
    mergedFromOtherPc: true,
    changedFields: localChangedKeys,
  };
}

