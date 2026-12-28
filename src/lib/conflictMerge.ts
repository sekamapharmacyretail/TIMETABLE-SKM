import { ShiftCode } from '../types/timetable';

export interface ShiftCellPatch {
  staffId: string;
  dayStr: string;
  newCode: ShiftCode | '';
  localExpectedValue: ShiftCode | '';
}

export interface ShiftCellMergeParams {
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
    }
  | {
      status: 'conflict';
      yourValue: string;
      serverValue: string;
      serverVersion: number;
      updatedByEmail: string;
      conflictCount: number;
    };

export function resolveShiftBatchUpdate(
  params: ShiftBatchMergeParams
): ShiftCellMergeResult {
  const {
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
      const serverCellVal = serverSchedules[patch.staffId]?.[patch.dayStr] ?? '';
      if (serverCellVal !== patch.localExpectedValue) {
        conflicts.push({
          staffId: patch.staffId,
          dayStr: patch.dayStr,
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

  // Clone only affected staff rows
  const nextSchedules: Record<string, Record<string, ShiftCode | ''>> = {
    ...serverSchedules,
  };

  for (const patch of patches) {
    nextSchedules[patch.staffId] = {
      ...(nextSchedules[patch.staffId] ?? {}),
      [patch.dayStr]: patch.newCode,
    };
  }

  return {
    status: 'ok',
    nextSchedules,
    nextVersion: serverVersion + 1,
    mergedFromOtherPc,
    mergedByEmail: mergedFromOtherPc ? updatedByEmail : undefined,
  };
}

export function resolveShiftCellUpdate(
  params: ShiftCellMergeParams
): ShiftCellMergeResult {
  return resolveShiftBatchUpdate({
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
