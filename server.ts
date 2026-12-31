import 'dotenv/config';
import express, { type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  createInitialAppState,
  DEFAULT_CALCULATION_SETTINGS,
} from './src/data/sampleData';
import {
  resolveCalculationSettingsMerge,
  resolveShiftBatchUpdate,
  type ShiftCellPatch,
} from './src/lib/conflictMerge';
import type {
  ApprovalState,
  BalancingPeriodException,
  CalculationSettings,
  DateScheduleOverride,
  MonthDocData,
  PeriodApprovalRecord,
  PublicHoliday,
  ReplacementLeaveLink,
  ShiftCode,
  ShiftCodeConfig,
  StaffMember,
  StaffMonthMeta,
  WorkspaceConfigData,
} from './src/types/timetable';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_STAFF_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Resolve SQLite database path safely inside data/ unless explicitly overridden by SQLITE_DB_PATH
const DEFAULT_DATA_DIR = path.resolve(__dirname, 'data');
const configuredDbPath = process.env.SQLITE_DB_PATH?.trim();
const DB_PATH = configuredDbPath
  ? path.resolve(configuredDbPath)
  : path.resolve(DEFAULT_DATA_DIR, 'timetable.sqlite');
const DB_DIR = path.dirname(DB_PATH);
const BACKUPS_DIR = path.resolve(DB_DIR, 'backups');
const LOGS_DIR = process.env.LOG_DIR?.trim()
  ? path.resolve(process.env.LOG_DIR.trim())
  : path.resolve(__dirname, 'logs');
const PID_FILE = path.resolve(LOGS_DIR, 'server.pid');
const SAFE_BACKUP_NAME_RE = /^[a-zA-Z0-9._-]+\.(json|sqlite)$/;
const MAX_DAILY_BACKUPS = 30;
const MAX_LOG_FILES = 30;
const SERVER_STARTED_AT = new Date().toISOString();

fs.mkdirSync(DB_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });

function localDateForLog(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function writeServerLog(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  const line = `[${new Date().toISOString()}] [${level}] [PID ${process.pid}] ${message}\n`;
  try {
    const logPath = path.resolve(LOGS_DIR, `server-${localDateForLog()}.log`);
    fs.appendFileSync(logPath, line, 'utf-8');
  } catch {
    // never crash on logging errors
  }
  if (level === 'ERROR') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

function pruneOldLogs(): void {
  try {
    const files = fs
      .readdirSync(LOGS_DIR)
      .filter((f) => /^server-\d{4}-\d{2}-\d{2}\.log$/.test(f))
      .sort();
    if (files.length <= MAX_LOG_FILES) return;
    for (const file of files.slice(0, files.length - MAX_LOG_FILES)) {
      const full = path.resolve(LOGS_DIR, file);
      if (full.startsWith(LOGS_DIR + path.sep) && fs.existsSync(full)) {
        fs.unlinkSync(full);
      }
    }
  } catch {
    // ignore log prune errors
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function isOurHealthEndpointResponding(): Promise<{
  alive: boolean;
  pid?: number;
}> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return { alive: false };
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; mode?: string; pid?: number }
      | null;
    if (data?.ok === true && data.mode === 'local-sqlite') {
      return { alive: true, pid: data.pid };
    }
  } catch {
    // not responding yet
  }
  return { alive: false };
}

function writePidFile(): void {
  try {
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf-8');
  } catch (err) {
    writeServerLog('WARN', `Could not write PID file: ${String(err)}`);
  }
}

function removeOwnPidFile(): void {
  try {
    if (!fs.existsSync(PID_FILE)) return;
    const content = fs.readFileSync(PID_FILE, 'utf-8').trim();
    if (content === String(process.pid)) {
      fs.unlinkSync(PID_FILE);
    }
  } catch {
    // ignore cleanup error
  }
}

async function ensureSingleInstanceBeforeDbOpen(): Promise<void> {
  // Check PID file first
  if (fs.existsSync(PID_FILE)) {
    const rawPid = Number(fs.readFileSync(PID_FILE, 'utf-8').trim());
    if (rawPid && rawPid !== process.pid && isProcessAlive(rawPid)) {
      const health = await isOurHealthEndpointResponding();
      if (health.alive) {
        writeServerLog(
          'INFO',
          `Duplicate startup prevented: server is already running (PID ${health.pid ?? rawPid}) on port ${PORT}.`
        );
        process.exit(0);
      }
    }
  }

  // Fallback health probe in case PID file was deleted while server is still running
  const health = await isOurHealthEndpointResponding();
  if (health.alive) {
    writeServerLog(
      'INFO',
      `Duplicate startup prevented: existing instance responded on port ${PORT} (PID ${health.pid ?? 'unknown'}).`
    );
    process.exit(0);
  }
}

await ensureSingleInstanceBeforeDbOpen();
pruneOldLogs();
writePidFile();
writeServerLog('INFO', `Starting TIMETABLE-SKM server (DB: ${DB_PATH})`);

process.on('uncaughtException', (err) => {
  writeServerLog('ERROR', `Uncaught exception: ${err.stack ?? err.message}`);
  removeOwnPidFile();
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  writeServerLog('ERROR', `Unhandled rejection: ${String(reason)}`);
});

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS workspace_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data_json TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT 'Office PC'
  );

  CREATE TABLE IF NOT EXISTS months (
    month_key TEXT PRIMARY KEY,
    schedules_json TEXT NOT NULL,
    staff_month_meta_json TEXT NOT NULL,
    month_remarks TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT 'Office PC'
  );
`);

function nowIso(): string {
  return new Date().toISOString();
}

function sanitizeLabel(input: unknown, fallback = 'Office PC'): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.trim().slice(0, 80);
  return cleaned || fallback;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

function seedIfEmpty(): void {
  const existing = db
    .prepare('SELECT id FROM workspace_config WHERE id = 1')
    .get() as { id: number } | undefined;

  if (existing) return;

  const sample = createInitialAppState();
  const ts = nowIso();
  const initialConfig: Omit<WorkspaceConfigData, 'version' | 'updatedByEmail' | 'updatedByName'> = {
    staff: sample.staff,
    shiftConfigs: sample.shiftConfigs,
    holidays: sample.holidays,
    calculationSettings: DEFAULT_CALCULATION_SETTINGS,
    calculationRuleHistory: [DEFAULT_CALCULATION_SETTINGS],
    balancingPeriods: [],
    replacementLeaveLinks: [],
    dateScheduleOverrides: [],
  };

  runInTransaction(() => {
    db.prepare(
      `INSERT INTO workspace_config (id, data_json, version, updated_at, updated_by)
       VALUES (1, ?, 1, ?, ?)`
    ).run(JSON.stringify(initialConfig), ts, 'Initial Sample Seed');

    const insertMonth = db.prepare(
      `INSERT OR IGNORE INTO months (month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    );

    for (const monthKey of ['2026-10', '2026-11', '2026-12']) {
      insertMonth.run(
        monthKey,
        JSON.stringify(sample.schedules[monthKey] ?? {}),
        JSON.stringify(sample.staffMonthMeta[monthKey] ?? {}),
        sample.monthRemarks[monthKey] ?? '',
        ts,
        'Initial Sample Seed'
      );
    }
  });
}

seedIfEmpty();

function readConfig(): WorkspaceConfigData {
  const row = db
    .prepare(
      'SELECT data_json, version, updated_at, updated_by FROM workspace_config WHERE id = 1'
    )
    .get() as
    | { data_json: string; version: number; updated_at: string; updated_by: string }
    | undefined;

  if (!row) {
    seedIfEmpty();
    return readConfig();
  }

  const parsed = JSON.parse(row.data_json) as Partial<WorkspaceConfigData>;
  return {
    staff: Array.isArray(parsed.staff) ? (parsed.staff as StaffMember[]) : [],
    shiftConfigs: Array.isArray(parsed.shiftConfigs)
      ? (parsed.shiftConfigs as ShiftCodeConfig[])
      : [],
    holidays: Array.isArray(parsed.holidays)
      ? (parsed.holidays as PublicHoliday[])
      : [],
    calculationSettings: (parsed.calculationSettings ??
      DEFAULT_CALCULATION_SETTINGS) as CalculationSettings,
    calculationRuleHistory: Array.isArray(parsed.calculationRuleHistory)
      ? (parsed.calculationRuleHistory as CalculationSettings[])
      : [DEFAULT_CALCULATION_SETTINGS],
    balancingPeriods: Array.isArray(parsed.balancingPeriods)
      ? (parsed.balancingPeriods as BalancingPeriodException[])
      : [],
    replacementLeaveLinks: Array.isArray(parsed.replacementLeaveLinks)
      ? (parsed.replacementLeaveLinks as ReplacementLeaveLink[])
      : [],
    dateScheduleOverrides: Array.isArray(parsed.dateScheduleOverrides)
      ? (parsed.dateScheduleOverrides as DateScheduleOverride[])
      : [],
    version: Number(row.version),
    updatedByEmail: row.updated_by,
    updatedByName: row.updated_by,
  };
}

function readMonth(monthKey: string): MonthDocData {
  const row = db
    .prepare(
      `SELECT month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_by
       FROM months WHERE month_key = ?`
    )
    .get(monthKey) as
    | {
        month_key: string;
        schedules_json: string;
        staff_month_meta_json: string;
        month_remarks: string;
        version: number;
        updated_by: string;
      }
    | undefined;

  if (!row) {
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

  return {
    monthKey: row.month_key,
    schedules: JSON.parse(row.schedules_json) as MonthDocData['schedules'],
    staffMonthMeta: JSON.parse(
      row.staff_month_meta_json
    ) as MonthDocData['staffMonthMeta'],
    monthRemarks: row.month_remarks ?? '',
    version: Number(row.version),
    updatedByEmail: row.updated_by,
    updatedByName: row.updated_by,
  };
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

function getLocalLanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const iface of Object.values(nets)) {
    if (!iface) continue;
    for (const addr of iface) {
      if (
        addr.family === 'IPv4' &&
        !addr.internal &&
        !addr.address.startsWith('169.254.')
      ) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}

// --- Real-time SSE broadcast for instant same-Wi-Fi updates ---
const sseClients = new Set<Response>();

function broadcastEvent(event: string, payload: Record<string, unknown>): void {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Keep SSE connections alive through proxies/routers
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000).unref();

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'Running',
    mode: 'local-sqlite',
    pid: process.pid,
    port: PORT,
    startedAt: SERVER_STARTED_AT,
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

app.get('/api/server-info', (_req, res) => {
  const monthRows = db
    .prepare('SELECT month_key FROM months ORDER BY month_key ASC')
    .all() as { month_key: string }[];
  const backups = listServerBackups();
  const dailyBackups = backups.filter((b) => b.kind === 'daily' && b.filename.endsWith('.json'));
  res.json({
    mode: 'local-sqlite',
    port: PORT,
    lanUrls: getLocalLanUrls(PORT),
    dbFile: path.basename(DB_PATH),
    dbPath: DB_PATH,
    logsDir: LOGS_DIR,
    backupsDir: BACKUPS_DIR,
    backupCount: backups.length,
    lastDailyBackup: dailyBackups[0]?.createdAt ?? null,
    savedMonthCount: monthRows.length,
    savedMonths: monthRows.map((r) => r.month_key),
    connectedClients: sseClients.size,
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  sseClients.add(res);
  req.on('close', () => {
    sseClients.delete(res);
  });
});

app.get('/api/config', (_req, res) => {
  try {
    res.json(readConfig());
  } catch (err) {
    console.error('GET /api/config error:', err);
    res.status(500).json({ error: 'Failed to load workspace configuration.' });
  }
});

app.put('/api/config', (req, res) => {
  const body = req.body as Record<string, unknown>;
  if (!isPlainObject(body) || !isPlainObject(body.patch)) {
    res.status(400).json({ error: 'Invalid config update payload.' });
    return;
  }

  const patch = body.patch as Record<string, unknown>;
  const expectedVersion = Number(body.expectedVersion ?? 0);
  const forceOverwrite = Boolean(body.forceOverwrite);
  const updatedBy = sanitizeLabel(body.updatedBy);
  const localExpectedCalculationSettings = isPlainObject(
    body.localExpectedCalculationSettings
  )
    ? body.localExpectedCalculationSettings
    : undefined;

  try {
    const result = runInTransaction(() => {
      const current = readConfig();
      const serverVersion = current.version;
      const updatedByEmail = current.updatedByEmail || 'another PC';

      let resolvedCalculationSettings = patch.calculationSettings as
        | CalculationSettings
        | undefined;

      const patchKeys = Object.keys(patch).filter((k) => patch[k] !== undefined);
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
        if (
          isSettingsOnlyUpdate &&
          localExpectedCalculationSettings &&
          isPlainObject(patch.calculationSettings)
        ) {
          const mergeRes = resolveCalculationSettingsMerge({
            serverSettings: (current.calculationSettings ??
              DEFAULT_CALCULATION_SETTINGS) as unknown as Record<string, unknown>,
            localExpectedSettings: localExpectedCalculationSettings,
            localNextSettings: patch.calculationSettings,
            serverVersion,
            expectedVersion,
            updatedByEmail,
            forceOverwrite,
          });
          if (mergeRes.status === 'conflict') {
            return {
              conflict: true as const,
              payload: {
                error: `Another PC modified the same calculation rule field(s): ${mergeRes.conflictingFields.join(', ')}.`,
                yourValue: mergeRes.yourValue,
                serverValue: mergeRes.serverValue,
                serverVersion: mergeRes.serverVersion,
                updatedByEmail: mergeRes.updatedByEmail,
              },
            };
          }
          resolvedCalculationSettings =
            mergeRes.mergedSettings as unknown as CalculationSettings;
        } else {
          return {
            conflict: true as const,
            payload: {
              error:
                'Another PC updated Staff, Shift Codes, Holidays, or Calculation Rules since you opened this view.',
              yourValue: 'Your pending configuration update',
              serverValue: `Updated workspace config (v${serverVersion})`,
              serverVersion,
              updatedByEmail,
            },
          };
        }
      }

      const nextData = {
        staff: Array.isArray(patch.staff)
          ? (patch.staff as StaffMember[])
          : current.staff,
        shiftConfigs: Array.isArray(patch.shiftConfigs)
          ? (patch.shiftConfigs as ShiftCodeConfig[])
          : current.shiftConfigs,
        holidays: Array.isArray(patch.holidays)
          ? (patch.holidays as PublicHoliday[])
          : current.holidays,
        calculationSettings:
          resolvedCalculationSettings ?? current.calculationSettings,
        calculationRuleHistory: Array.isArray(patch.calculationRuleHistory)
          ? (patch.calculationRuleHistory as CalculationSettings[]).slice(-30)
          : current.calculationRuleHistory,
        balancingPeriods: Array.isArray(patch.balancingPeriods)
          ? (patch.balancingPeriods as BalancingPeriodException[])
          : current.balancingPeriods,
        replacementLeaveLinks: Array.isArray(patch.replacementLeaveLinks)
          ? (patch.replacementLeaveLinks as ReplacementLeaveLink[])
          : current.replacementLeaveLinks,
        dateScheduleOverrides: Array.isArray(patch.dateScheduleOverrides)
          ? (patch.dateScheduleOverrides as DateScheduleOverride[])
          : current.dateScheduleOverrides,
      };

      const nextVersion = serverVersion + 1;
      const ts = nowIso();
      db.prepare(
        `UPDATE workspace_config
         SET data_json = ?, version = ?, updated_at = ?, updated_by = ?
         WHERE id = 1`
      ).run(JSON.stringify(nextData), nextVersion, ts, updatedBy);

      return {
        conflict: false as const,
        config: {
          ...nextData,
          version: nextVersion,
          updatedByEmail: updatedBy,
          updatedByName: updatedBy,
        } satisfies WorkspaceConfigData,
      };
    });

    if (result.conflict) {
      res.status(409).json(result.payload);
      return;
    }

    broadcastEvent('config_updated', {
      version: result.config.version,
      updatedBy,
    });
    res.json(result.config);
  } catch (err) {
    console.error('PUT /api/config error:', err);
    res.status(500).json({ error: 'Failed to save workspace configuration.' });
  }
});

app.get('/api/months/:monthKey', (req, res) => {
  const { monthKey } = req.params;
  if (!MONTH_KEY_RE.test(monthKey)) {
    res.status(400).json({ error: 'Invalid month key (expected YYYY-MM).' });
    return;
  }

  try {
    res.json(readMonth(monthKey));
  } catch (err) {
    console.error('GET /api/months/:monthKey error:', err);
    res.status(500).json({ error: 'Failed to load month schedule.' });
  }
});

app.post('/api/months/:monthKey/shifts', (req, res) => {
  const { monthKey } = req.params;
  if (!MONTH_KEY_RE.test(monthKey)) {
    res.status(400).json({ error: 'Invalid month key (expected YYYY-MM).' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  if (!isPlainObject(body) || !Array.isArray(body.patches) || body.patches.length === 0) {
    res.status(400).json({ error: 'Invalid shift patches payload.' });
    return;
  }

  const patches: ShiftCellPatch[] = [];
  for (const raw of body.patches) {
    if (!isPlainObject(raw)) {
      res.status(400).json({ error: 'Malformed shift patch entry.' });
      return;
    }
    const staffId = String(raw.staffId ?? '');
    const dayStr = String(raw.dayStr ?? '');
    if (
      !SAFE_STAFF_ID_RE.test(staffId) ||
      !(ISO_DATE_RE.test(dayStr) || /^\d{1,2}$/.test(dayStr))
    ) {
      res.status(400).json({ error: 'Invalid staffId or date in shift patch.' });
      return;
    }
    patches.push({
      staffId,
      dayStr,
      newCode: String(raw.newCode ?? '') as ShiftCode | '',
      localExpectedValue: String(raw.localExpectedValue ?? '') as ShiftCode | '',
    });
  }

  const expectedVersion = Number(body.expectedVersion ?? 0);
  const forceOverwrite = Boolean(body.forceOverwrite);
  const updatedBy = sanitizeLabel(body.updatedBy);

  try {
    const result = runInTransaction(() => {
      const current = readMonth(monthKey);
      const ts = nowIso();

      if (current.version === 0) {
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
        db.prepare(
          `INSERT INTO months (month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by)
           VALUES (?, ?, ?, '', 1, ?, ?)`
        ).run(monthKey, JSON.stringify(schedules), '{}', ts, updatedBy);

        return {
          conflict: false as const,
          newVersion: 1,
          mergedFromOtherPc: false,
          flaggedForReviewCount: 0,
        };
      }

      const outcome = resolveShiftBatchUpdate({
        monthKey,
        serverSchedules: current.schedules,
        serverVersion: current.version,
        updatedByEmail: current.updatedByEmail || 'another PC',
        patches,
        expectedVersion,
        forceOverwrite,
      });

      if (outcome.status === 'conflict') {
        return {
          conflict: true as const,
          payload: {
            error:
              outcome.conflictCount === 1
                ? 'Another PC modified this exact cell.'
                : `Another PC modified ${outcome.conflictCount} of the target cells.`,
            yourValue: outcome.yourValue,
            serverValue: outcome.serverValue,
            serverVersion: outcome.serverVersion,
            updatedByEmail: outcome.updatedByEmail,
          },
        };
      }

      const reason =
        patches.length === 1
          ? `Schedule changed on ${patches[0].dayStr} by ${updatedBy}`
          : `Schedule batch updated (${patches.length} cell(s)) by ${updatedBy}`;
      const { nextMetaMap, flaggedCount } = markApprovedRowsNeedsReview(
        current.staffMonthMeta,
        outcome.affectedStaffIds,
        reason
      );

      db.prepare(
        `UPDATE months
         SET schedules_json = ?, staff_month_meta_json = ?, version = ?, updated_at = ?, updated_by = ?
         WHERE month_key = ?`
      ).run(
        JSON.stringify(outcome.nextSchedules),
        JSON.stringify(nextMetaMap),
        outcome.nextVersion,
        ts,
        updatedBy,
        monthKey
      );

      return {
        conflict: false as const,
        newVersion: outcome.nextVersion,
        mergedFromOtherPc: outcome.mergedFromOtherPc,
        mergedByEmail: outcome.mergedByEmail,
        flaggedForReviewCount: flaggedCount,
      };
    });

    if (result.conflict) {
      res.status(409).json(result.payload);
      return;
    }

    broadcastEvent('month_updated', {
      monthKey,
      version: result.newVersion,
      updatedBy,
    });
    res.json(result);
  } catch (err) {
    console.error('POST /api/months/:monthKey/shifts error:', err);
    res.status(500).json({ error: 'Failed to save shift changes.' });
  }
});

app.patch('/api/months/:monthKey/staff-meta/:staffId', (req, res) => {
  const { monthKey, staffId } = req.params;
  if (!MONTH_KEY_RE.test(monthKey) || !SAFE_STAFF_ID_RE.test(staffId)) {
    res.status(400).json({ error: 'Invalid monthKey or staffId.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  if (!isPlainObject(body) || !isPlainObject(body.patch)) {
    res.status(400).json({ error: 'Invalid staff meta patch payload.' });
    return;
  }

  const patch = body.patch as Partial<StaffMonthMeta>;
  const expectedVersion = Number(body.expectedVersion ?? 0);
  const forceOverwrite = Boolean(body.forceOverwrite);
  const updatedBy = sanitizeLabel(body.updatedBy);

  try {
    const result = runInTransaction(() => {
      const current = readMonth(monthKey);
      const ts = nowIso();
      const existingRowMeta: StaffMonthMeta = current.staffMonthMeta[staffId] ?? {
        approval: 'Pending' as ApprovalState,
        remarks: '',
      };

      const mergedFromOtherPc =
        current.version > 0 &&
        !forceOverwrite &&
        expectedVersion > 0 &&
        current.version !== expectedVersion;

      const nextRowMeta: StaffMonthMeta = { ...existingRowMeta };
      if (patch.approval !== undefined) nextRowMeta.approval = patch.approval;
      if (patch.remarks !== undefined) nextRowMeta.remarks = String(patch.remarks);
      if (patch.latenessMinutes !== undefined) {
        nextRowMeta.latenessMinutes = Math.max(
          0,
          Math.round(Number(patch.latenessMinutes) || 0)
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
        nextRowMeta.periodApprovals = {
          ...(existingRowMeta.periodApprovals ?? {}),
          ...patch.periodApprovals,
        };
      }

      const nextMetaMap = {
        ...current.staffMonthMeta,
        [staffId]: nextRowMeta,
      };
      const nextVersion = current.version === 0 ? 1 : current.version + 1;

      if (current.version === 0) {
        db.prepare(
          `INSERT INTO months (month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by)
           VALUES (?, '{}', ?, '', 1, ?, ?)`
        ).run(monthKey, JSON.stringify(nextMetaMap), ts, updatedBy);
      } else {
        db.prepare(
          `UPDATE months
           SET staff_month_meta_json = ?, version = ?, updated_at = ?, updated_by = ?
           WHERE month_key = ?`
        ).run(JSON.stringify(nextMetaMap), nextVersion, ts, updatedBy, monthKey);
      }

      return {
        newVersion: nextVersion,
        mergedFromOtherPc,
        mergedByEmail: mergedFromOtherPc
          ? current.updatedByEmail || 'another PC'
          : undefined,
      };
    });

    broadcastEvent('month_updated', {
      monthKey,
      version: result.newVersion,
      updatedBy,
    });
    res.json(result);
  } catch (err) {
    console.error('PATCH /api/months/:monthKey/staff-meta error:', err);
    res.status(500).json({ error: 'Failed to save staff metadata.' });
  }
});

app.put('/api/months/:monthKey/remarks', (req, res) => {
  const { monthKey } = req.params;
  if (!MONTH_KEY_RE.test(monthKey)) {
    res.status(400).json({ error: 'Invalid month key (expected YYYY-MM).' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  if (!isPlainObject(body) || typeof body.newRemarks !== 'string') {
    res.status(400).json({ error: 'Invalid remarks payload.' });
    return;
  }

  const newRemarks = body.newRemarks.slice(0, 2000);
  const localExpectedRemarks = String(body.localExpectedRemarks ?? '');
  const expectedVersion = Number(body.expectedVersion ?? 0);
  const forceOverwrite = Boolean(body.forceOverwrite);
  const updatedBy = sanitizeLabel(body.updatedBy);

  try {
    const result = runInTransaction(() => {
      const current = readMonth(monthKey);
      const ts = nowIso();

      if (current.version === 0) {
        db.prepare(
          `INSERT INTO months (month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by)
           VALUES (?, '{}', '{}', ?, 1, ?, ?)`
        ).run(monthKey, newRemarks, ts, updatedBy);
        return {
          conflict: false as const,
          newVersion: 1,
          mergedFromOtherPc: false,
        };
      }

      let mergedFromOtherPc = false;
      if (
        !forceOverwrite &&
        expectedVersion > 0 &&
        current.version !== expectedVersion
      ) {
        if (current.monthRemarks !== localExpectedRemarks) {
          return {
            conflict: true as const,
            payload: {
              error: 'Another PC updated the monthly roster remarks.',
              yourValue: newRemarks || '(Empty)',
              serverValue: current.monthRemarks || '(Empty)',
              serverVersion: current.version,
              updatedByEmail: current.updatedByEmail || 'another PC',
            },
          };
        }
        mergedFromOtherPc = true;
      }

      const nextVersion = current.version + 1;
      db.prepare(
        `UPDATE months
         SET month_remarks = ?, version = ?, updated_at = ?, updated_by = ?
         WHERE month_key = ?`
      ).run(newRemarks, nextVersion, ts, updatedBy, monthKey);

      return {
        conflict: false as const,
        newVersion: nextVersion,
        mergedFromOtherPc,
        mergedByEmail: mergedFromOtherPc
          ? current.updatedByEmail || 'another PC'
          : undefined,
      };
    });

    if (result.conflict) {
      res.status(409).json(result.payload);
      return;
    }

    broadcastEvent('month_updated', {
      monthKey,
      version: result.newVersion,
      updatedBy,
    });
    res.json(result);
  } catch (err) {
    console.error('PUT /api/months/:monthKey/remarks error:', err);
    res.status(500).json({ error: 'Failed to save monthly remarks.' });
  }
});

app.post('/api/months/:monthKey/flag-review', (req, res) => {
  const { monthKey } = req.params;
  if (!MONTH_KEY_RE.test(monthKey)) {
    res.status(400).json({ error: 'Invalid month key (expected YYYY-MM).' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const reason = sanitizeLabel(body?.reason, 'Settings updated');
  const updatedBy = sanitizeLabel(body?.updatedBy);

  try {
    const flaggedCount = runInTransaction(() => {
      const current = readMonth(monthKey);
      if (current.version === 0) return 0;

      const approvedIds = Object.entries(current.staffMonthMeta)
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

      const { nextMetaMap, flaggedCount: count } = markApprovedRowsNeedsReview(
        current.staffMonthMeta,
        approvedIds,
        reason
      );
      if (count === 0) return 0;

      db.prepare(
        `UPDATE months
         SET staff_month_meta_json = ?, version = ?, updated_at = ?, updated_by = ?
         WHERE month_key = ?`
      ).run(
        JSON.stringify(nextMetaMap),
        current.version + 1,
        nowIso(),
        updatedBy,
        monthKey
      );
      return count;
    });

    if (flaggedCount > 0) {
      broadcastEvent('month_updated', { monthKey, updatedBy });
    }
    res.json({ flaggedCount });
  } catch (err) {
    console.error('POST /api/months/:monthKey/flag-review error:', err);
    res.status(500).json({ error: 'Failed to flag approved rows for review.' });
  }
});

function localDateStamp(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localTimestampStamp(d = new Date()): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${localDateStamp(d)}_${hh}-${mm}-${ss}`;
}

function buildBackupPayload() {
  const config = readConfig();
  const rows = db
    .prepare(
      `SELECT month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by
       FROM months ORDER BY month_key ASC`
    )
    .all() as {
    month_key: string;
    schedules_json: string;
    staff_month_meta_json: string;
    month_remarks: string;
    version: number;
    updated_at: string;
    updated_by: string;
  }[];

  const months: Record<string, MonthDocData> = {};
  for (const r of rows) {
    months[r.month_key] = {
      monthKey: r.month_key,
      schedules: JSON.parse(r.schedules_json) as MonthDocData['schedules'],
      staffMonthMeta: JSON.parse(
        r.staff_month_meta_json
      ) as MonthDocData['staffMonthMeta'],
      monthRemarks: r.month_remarks ?? '',
      version: Number(r.version),
      updatedByEmail: r.updated_by,
      updatedByName: r.updated_by,
    };
  }

  return {
    format: 'timetable-skm-backup-v1',
    exportedAt: nowIso(),
    config,
    months,
  };
}

function resolveBackupFilePath(filename: string): string | null {
  if (!SAFE_BACKUP_NAME_RE.test(filename)) return null;
  const resolved = path.resolve(BACKUPS_DIR, filename);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) return null;
  return resolved;
}

function createServerBackupPair(kind: 'daily' | 'manual' | 'pre-restore'): {
  jsonFile: string;
  sqliteFile: string;
} {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const stamp = kind === 'daily' ? localDateStamp() : localTimestampStamp();
  const baseName = `timetable-${kind}-${stamp}`;
  const jsonFile = `${baseName}.json`;
  const sqliteFile = `${baseName}.sqlite`;
  const jsonPath = path.resolve(BACKUPS_DIR, jsonFile);
  const sqlitePath = path.resolve(BACKUPS_DIR, sqliteFile);

  const payload = buildBackupPayload();
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf-8');

  if (fs.existsSync(sqlitePath)) {
    fs.unlinkSync(sqlitePath);
  }
  db.prepare('VACUUM INTO ?').run(sqlitePath);

  if (kind === 'daily') {
    pruneOldDailyBackups();
  }

  return { jsonFile, sqliteFile };
}

function pruneOldDailyBackups(): void {
  try {
    const entries = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.startsWith('timetable-daily-') && (f.endsWith('.json') || f.endsWith('.sqlite')));
    const dates = Array.from(
      new Set(
        entries
          .map((f) => f.match(/^timetable-daily-(\d{4}-\d{2}-\d{2})\./)?.[1])
          .filter((d): d is string => Boolean(d))
      )
    ).sort();

    if (dates.length <= MAX_DAILY_BACKUPS) return;
    const toRemove = new Set(dates.slice(0, dates.length - MAX_DAILY_BACKUPS));
    for (const file of entries) {
      const dateMatch = file.match(/^timetable-daily-(\d{4}-\d{2}-\d{2})\./)?.[1];
      if (dateMatch && toRemove.has(dateMatch)) {
        const full = resolveBackupFilePath(file);
        if (full && fs.existsSync(full)) fs.unlinkSync(full);
      }
    }
  } catch (err) {
    console.error('Failed to prune old daily backups:', err);
  }
}

function ensureDailyBackup(): void {
  try {
    const todayJson = path.resolve(
      BACKUPS_DIR,
      `timetable-daily-${localDateStamp()}.json`
    );
    const todaySqlite = path.resolve(
      BACKUPS_DIR,
      `timetable-daily-${localDateStamp()}.sqlite`
    );
    if (!fs.existsSync(todayJson) || !fs.existsSync(todaySqlite)) {
      const created = createServerBackupPair('daily');
      console.log(`Automatic daily backup created: ${created.jsonFile}, ${created.sqliteFile}`);
    }
  } catch (err) {
    console.error('Automatic daily backup failed:', err);
  }
}

function listServerBackups(): {
  filename: string;
  kind: 'daily' | 'manual' | 'pre-restore';
  format: 'json' | 'sqlite';
  sizeBytes: number;
  createdAt: string;
}[] {
  try {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    return fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => SAFE_BACKUP_NAME_RE.test(f))
      .map((filename) => {
        const full = resolveBackupFilePath(filename);
        const stat = full ? fs.statSync(full) : null;
        const kind: 'daily' | 'manual' | 'pre-restore' = filename.startsWith(
          'timetable-daily-'
        )
          ? 'daily'
          : filename.startsWith('timetable-pre-restore-')
            ? 'pre-restore'
            : 'manual';
        return {
          filename,
          kind,
          format: filename.endsWith('.sqlite') ? ('sqlite' as const) : ('json' as const),
          sizeBytes: stat?.size ?? 0,
          createdAt: stat?.mtime.toISOString() ?? nowIso(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

function restoreFromBackupPayload(
  incomingConfig: Record<string, unknown>,
  incomingMonths: Record<string, unknown>,
  updatedBy: string
): number {
  // Always snapshot current DB before restoring so nothing can be lost by mistake
  createServerBackupPair('pre-restore');

  return runInTransaction(() => {
    const currentConfig = readConfig();
    const ts = nowIso();
    const cleanConfig = {
      staff: incomingConfig.staff as StaffMember[],
      shiftConfigs: incomingConfig.shiftConfigs as ShiftCodeConfig[],
      holidays: incomingConfig.holidays as PublicHoliday[],
      calculationSettings: (incomingConfig.calculationSettings ??
        DEFAULT_CALCULATION_SETTINGS) as CalculationSettings,
      calculationRuleHistory: Array.isArray(incomingConfig.calculationRuleHistory)
        ? (incomingConfig.calculationRuleHistory as CalculationSettings[]).slice(-30)
        : [DEFAULT_CALCULATION_SETTINGS],
      balancingPeriods: Array.isArray(incomingConfig.balancingPeriods)
        ? (incomingConfig.balancingPeriods as BalancingPeriodException[])
        : [],
      replacementLeaveLinks: Array.isArray(incomingConfig.replacementLeaveLinks)
        ? (incomingConfig.replacementLeaveLinks as ReplacementLeaveLink[])
        : [],
      dateScheduleOverrides: Array.isArray(incomingConfig.dateScheduleOverrides)
        ? (incomingConfig.dateScheduleOverrides as DateScheduleOverride[])
        : [],
    };

    db.prepare(
      `UPDATE workspace_config
       SET data_json = ?, version = ?, updated_at = ?, updated_by = ?
       WHERE id = 1`
    ).run(JSON.stringify(cleanConfig), currentConfig.version + 1, ts, updatedBy);

    const upsertMonth = db.prepare(
      `INSERT INTO months (month_key, schedules_json, staff_month_meta_json, month_remarks, version, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(month_key) DO UPDATE SET
         schedules_json = excluded.schedules_json,
         staff_month_meta_json = excluded.staff_month_meta_json,
         month_remarks = excluded.month_remarks,
         version = excluded.version,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    );

    let restored = 0;
    for (const [monthKey, rawMonth] of Object.entries(incomingMonths)) {
      if (!MONTH_KEY_RE.test(monthKey) || !isPlainObject(rawMonth)) continue;
      const existing = readMonth(monthKey);
      const schedules = isPlainObject(rawMonth.schedules) ? rawMonth.schedules : {};
      const staffMonthMeta = isPlainObject(rawMonth.staffMonthMeta)
        ? rawMonth.staffMonthMeta
        : {};
      const monthRemarks =
        typeof rawMonth.monthRemarks === 'string'
          ? rawMonth.monthRemarks.slice(0, 2000)
          : '';
      upsertMonth.run(
        monthKey,
        JSON.stringify(schedules),
        JSON.stringify(staffMonthMeta),
        monthRemarks,
        Math.max(1, existing.version + 1),
        ts,
        updatedBy
      );
      restored += 1;
    }

    return restored;
  });
}

// Run daily backup check on startup and every hour
ensureDailyBackup();
setInterval(() => {
  ensureDailyBackup();
}, 60 * 60 * 1000).unref();

app.get('/api/backups', (_req, res) => {
  res.json({
    backupsDir: BACKUPS_DIR,
    backups: listServerBackups(),
  });
});

app.post('/api/backups/run', (_req, res) => {
  try {
    const created = createServerBackupPair('manual');
    res.json({ ok: true, ...created, backups: listServerBackups() });
  } catch (err) {
    console.error('POST /api/backups/run error:', err);
    res.status(500).json({ error: 'Failed to create server backup.' });
  }
});

app.get('/api/backups/download/:filename', (req, res) => {
  const { filename } = req.params;
  const fullPath = resolveBackupFilePath(filename);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  res.download(fullPath, filename);
});

app.post('/api/backups/restore/:filename', (req, res) => {
  const { filename } = req.params;
  if (!filename.endsWith('.json')) {
    res.status(400).json({
      error: 'Only .json backups can be restored automatically in-app. To restore a .sqlite file, stop the server and replace data/timetable.sqlite.',
    });
    return;
  }
  const fullPath = resolveBackupFilePath(filename);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  const updatedBy = sanitizeLabel(
    (req.body as Record<string, unknown> | undefined)?.updatedBy,
    `Restore (${filename})`
  );

  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Record<
      string,
      unknown
    >;
    if (!isPlainObject(parsed.config) || !isPlainObject(parsed.months)) {
      res.status(400).json({ error: 'Backup file has invalid structure.' });
      return;
    }
    const incomingConfig = parsed.config as Record<string, unknown>;
    if (
      !Array.isArray(incomingConfig.staff) ||
      !Array.isArray(incomingConfig.shiftConfigs) ||
      !Array.isArray(incomingConfig.holidays)
    ) {
      res.status(400).json({
        error: 'Backup config must include staff, shiftConfigs, and holidays arrays.',
      });
      return;
    }

    const restoredMonths = restoreFromBackupPayload(
      incomingConfig,
      parsed.months as Record<string, unknown>,
      updatedBy
    );
    broadcastEvent('full_refresh', { updatedBy });
    res.json({ ok: true, restoredMonths, backups: listServerBackups() });
  } catch (err) {
    console.error('POST /api/backups/restore/:filename error:', err);
    res.status(500).json({ error: 'Failed to restore server backup.' });
  }
});

app.get('/api/backup/export', (_req, res) => {
  try {
    const payload = buildBackupPayload();
    const today = localDateStamp();

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sekama-timetable-backup-${today}.json"`
    );
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error('GET /api/backup/export error:', err);
    res.status(500).json({ error: 'Failed to export backup.' });
  }
});

app.post('/api/backup/import', (req, res) => {
  const body = req.body as Record<string, unknown>;
  if (
    !isPlainObject(body) ||
    !isPlainObject(body.config) ||
    !isPlainObject(body.months)
  ) {
    res.status(400).json({
      error: 'Invalid backup file. Expected JSON with "config" and "months".',
    });
    return;
  }

  const incomingConfig = body.config as Record<string, unknown>;
  const incomingMonths = body.months as Record<string, unknown>;

  if (
    !Array.isArray(incomingConfig.staff) ||
    !Array.isArray(incomingConfig.shiftConfigs) ||
    !Array.isArray(incomingConfig.holidays)
  ) {
    res.status(400).json({
      error: 'Backup config must include staff, shiftConfigs, and holidays arrays.',
    });
    return;
  }

  const updatedBy = sanitizeLabel(body.updatedBy, 'Backup Restore');

  try {
    const monthCount = restoreFromBackupPayload(
      incomingConfig,
      incomingMonths,
      updatedBy
    );
    broadcastEvent('full_refresh', { updatedBy });
    res.json({ ok: true, restoredMonths: monthCount });
  } catch (err) {
    console.error('POST /api/backup/import error:', err);
    res.status(500).json({ error: 'Failed to import backup into SQLite.' });
  }
});

// Return JSON 404 for unknown /api routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer(): Promise<void> {
  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const forceDev = process.argv.includes('--dev');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (!forceDev && fs.existsSync(distIndex));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  const server = app.listen(PORT, HOST, () => {
    const lanUrls = getLocalLanUrls(PORT);
    writeServerLog(
      'INFO',
      `Sekama Pharmacy Timetable running (${isProd ? 'production' : 'development'} mode) on http://${HOST}:${PORT}`
    );
    writeServerLog('INFO', `Local SQLite database: ${DB_PATH}`);
    writeServerLog('INFO', `Logs directory: ${LOGS_DIR}`);
    writeServerLog('INFO', `Open on this PC: http://localhost:${PORT}`);
    if (lanUrls.length > 0) {
      writeServerLog('INFO', `Share on same Wi-Fi: ${lanUrls.join(' , ')}`);
    }
  });

  server.on('error', async (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      const health = await isOurHealthEndpointResponding();
      if (health.alive) {
        writeServerLog(
          'INFO',
          `Port ${PORT} is already serving TIMETABLE-SKM (PID ${health.pid ?? 'unknown'}). Exiting duplicate instance.`
        );
        removeOwnPidFile();
        try {
          db.close();
        } catch {
          // ignore
        }
        process.exit(0);
      }
      writeServerLog(
        'ERROR',
        `Port ${PORT} is already in use by another program. Stop that program or change PORT.`
      );
    } else {
      writeServerLog('ERROR', `HTTP server error: ${err.message}`);
    }
    removeOwnPidFile();
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    writeServerLog('INFO', `Received ${signal}. Shutting down gracefully...`);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    server.close(() => {
      try {
        db.exec('PRAGMA wal_checkpoint(PASSIVE);');
        db.close();
      } catch {
        // ignore
      }
      removeOwnPidFile();
      writeServerLog('INFO', 'Server stopped cleanly.');
      process.exit(0);
    });
    setTimeout(() => {
      removeOwnPidFile();
      process.exit(0);
    }, 4000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  writeServerLog('ERROR', `Failed to start server: ${String(err)}`);
  removeOwnPidFile();
  try {
    db.close();
  } catch {
    // ignore
  }
  process.exit(1);
});
