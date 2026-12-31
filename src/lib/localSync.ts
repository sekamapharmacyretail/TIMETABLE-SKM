import type {
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
  MonthDocData,
  PublicHoliday,
  ReplacementLeaveLink,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  WorkspaceConfigData,
} from '../types/timetable';
import type { ShiftCellPatch } from './conflictMerge';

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

export interface LocalServerInfo {
  mode: string;
  port: number;
  lanUrls: string[];
  dbFile: string;
  dbPath: string;
  logsDir?: string;
  backupsDir?: string;
  backupCount?: number;
  lastDailyBackup?: string | null;
  savedMonthCount: number;
  savedMonths: string[];
  connectedClients: number;
}

export interface ServerHealthStatus {
  ok: boolean;
  status: 'Running' | 'Stopped';
  mode?: string;
  pid?: number;
  port?: number;
  startedAt?: string;
  uptimeSeconds?: number;
}

export interface ServerBackupFile {
  filename: string;
  kind: 'daily' | 'manual' | 'pre-restore';
  format: 'json' | 'sqlite';
  sizeBytes: number;
  createdAt: string;
}

const DEVICE_LABEL_STORAGE_KEY = 'sekama_local_device_label';

export function getSavedDeviceLabel(): string {
  try {
    const val = window.localStorage.getItem(DEVICE_LABEL_STORAGE_KEY)?.trim();
    return val || 'Office PC';
  } catch {
    return 'Office PC';
  }
}

export function setSavedDeviceLabel(label: string): string {
  const cleaned = label.trim().slice(0, 80) || 'Office PC';
  try {
    window.localStorage.setItem(DEVICE_LABEL_STORAGE_KEY, cleaned);
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 409) {
    throw new TransactionConflictError({
      message: String(data.error ?? 'Conflict detected.'),
      yourValue: String(data.yourValue ?? 'Your edit'),
      serverValue: String(data.serverValue ?? 'Server edit'),
      serverVersion: Number(data.serverVersion ?? 1),
      updatedByEmail: String(data.updatedByEmail ?? 'another PC'),
    });
  }
  if (!res.ok) {
    throw new Error(
      String(data.error ?? `Request failed (${res.status}).`)
    );
  }
  return data as T;
}

export async function fetchServerHealth(): Promise<ServerHealthStatus> {
  const res = await fetch('/api/health', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Health check failed (${res.status})`);
  }
  const data = (await res.json()) as Partial<ServerHealthStatus>;
  return {
    ok: Boolean(data.ok),
    status: data.ok ? 'Running' : 'Stopped',
    mode: data.mode,
    pid: data.pid,
    port: data.port,
    startedAt: data.startedAt,
    uptimeSeconds: data.uptimeSeconds,
  };
}

export async function fetchServerInfo(): Promise<LocalServerInfo> {
  const res = await fetch('/api/server-info');
  return parseJsonOrThrow<LocalServerInfo>(res);
}

export async function fetchWorkspaceConfig(): Promise<WorkspaceConfigData> {
  const res = await fetch('/api/config');
  return parseJsonOrThrow<WorkspaceConfigData>(res);
}

export async function saveWorkspaceConfig(params: {
  patch: WorkspaceConfigPatch;
  localExpectedCalculationSettings?: CalculationSettings;
  expectedVersion: number;
  updatedBy: string;
  forceOverwrite?: boolean;
}): Promise<WorkspaceConfigData> {
  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<WorkspaceConfigData>(res);
}

export async function fetchMonthDoc(monthKey: string): Promise<MonthDocData> {
  const res = await fetch(`/api/months/${encodeURIComponent(monthKey)}`);
  return parseJsonOrThrow<MonthDocData>(res);
}

export async function saveShiftCell(params: {
  monthKey: string;
  staffId: string;
  dayStr: string;
  newCode: ShiftCode | '';
  localExpectedValue: ShiftCode | '';
  expectedVersion: number;
  updatedBy: string;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
  flaggedForReviewCount: number;
}> {
  return saveShiftBatch({
    monthKey: params.monthKey,
    patches: [
      {
        staffId: params.staffId,
        dayStr: params.dayStr,
        newCode: params.newCode,
        localExpectedValue: params.localExpectedValue,
      },
    ],
    expectedVersion: params.expectedVersion,
    updatedBy: params.updatedBy,
    forceOverwrite: params.forceOverwrite,
  });
}

export async function saveShiftBatch(params: {
  monthKey: string;
  patches: ShiftCellPatch[];
  expectedVersion: number;
  updatedBy: string;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
  flaggedForReviewCount: number;
}> {
  const res = await fetch(
    `/api/months/${encodeURIComponent(params.monthKey)}/shifts`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patches: params.patches,
        expectedVersion: params.expectedVersion,
        updatedBy: params.updatedBy,
        forceOverwrite: params.forceOverwrite,
      }),
    }
  );
  return parseJsonOrThrow(res);
}

export async function saveStaffMetaPatch(params: {
  monthKey: string;
  staffId: string;
  patch: Partial<StaffMonthMeta>;
  expectedVersion: number;
  updatedBy: string;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
}> {
  const res = await fetch(
    `/api/months/${encodeURIComponent(params.monthKey)}/staff-meta/${encodeURIComponent(params.staffId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patch: params.patch,
        expectedVersion: params.expectedVersion,
        updatedBy: params.updatedBy,
        forceOverwrite: params.forceOverwrite,
      }),
    }
  );
  return parseJsonOrThrow(res);
}

export async function saveMonthRemarks(params: {
  monthKey: string;
  newRemarks: string;
  localExpectedRemarks: string;
  expectedVersion: number;
  updatedBy: string;
  forceOverwrite?: boolean;
}): Promise<{
  newVersion: number;
  mergedFromOtherPc: boolean;
  mergedByEmail?: string;
}> {
  const res = await fetch(
    `/api/months/${encodeURIComponent(params.monthKey)}/remarks`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newRemarks: params.newRemarks,
        localExpectedRemarks: params.localExpectedRemarks,
        expectedVersion: params.expectedVersion,
        updatedBy: params.updatedBy,
        forceOverwrite: params.forceOverwrite,
      }),
    }
  );
  return parseJsonOrThrow(res);
}

export async function flagMonthNeedsReview(params: {
  monthKey: string;
  reason: string;
  updatedBy: string;
}): Promise<number> {
  const res = await fetch(
    `/api/months/${encodeURIComponent(params.monthKey)}/flag-review`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: params.reason,
        updatedBy: params.updatedBy,
      }),
    }
  );
  const data = await parseJsonOrThrow<{ flaggedCount: number }>(res);
  return data.flaggedCount ?? 0;
}

export async function importBackupJson(
  payload: Record<string, unknown>,
  updatedBy: string
): Promise<{ ok: boolean; restoredMonths: number }> {
  const res = await fetch('/api/backup/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      updatedBy,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchServerBackups(): Promise<{
  backupsDir: string;
  backups: ServerBackupFile[];
}> {
  const res = await fetch('/api/backups');
  return parseJsonOrThrow(res);
}

export async function runManualServerBackup(): Promise<{
  ok: boolean;
  jsonFile: string;
  sqliteFile: string;
  backups: ServerBackupFile[];
}> {
  const res = await fetch('/api/backups/run', { method: 'POST' });
  return parseJsonOrThrow(res);
}

export async function restoreServerBackup(
  filename: string,
  updatedBy: string
): Promise<{
  ok: boolean;
  restoredMonths: number;
  backups: ServerBackupFile[];
}> {
  const res = await fetch(
    `/api/backups/restore/${encodeURIComponent(filename)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updatedBy }),
    }
  );
  return parseJsonOrThrow(res);
}
