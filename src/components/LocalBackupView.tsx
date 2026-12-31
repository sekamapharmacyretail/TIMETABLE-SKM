import { type ChangeEvent, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
  Wifi,
} from 'lucide-react';
import {
  fetchServerBackups,
  fetchServerHealth,
  fetchServerInfo,
  importBackupJson,
  restoreServerBackup,
  runManualServerBackup,
  type LocalServerInfo,
  type ServerBackupFile,
  type ServerHealthStatus,
} from '../lib/localSync';

interface LocalBackupViewProps {
  deviceLabel: string;
  onChangeDeviceLabel: (label: string) => void;
  onBackupRestored: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LocalBackupView({
  deviceLabel,
  onChangeDeviceLabel,
  onBackupRestored,
}: LocalBackupViewProps) {
  const [info, setInfo] = useState<LocalServerInfo | null>(null);
  const [health, setHealth] = useState<ServerHealthStatus | null>(null);
  const [backups, setBackups] = useState<ServerBackupFile[]>([]);
  const [backupsDir, setBackupsDir] = useState<string>('data/backups');
  const [loading, setLoading] = useState(true);
  const [savingBackup, setSavingBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState(deviceLabel);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingUpload, setPendingUpload] = useState<{
    filename: string;
    monthCount: number;
    payload: Record<string, unknown>;
  } | null>(null);
  const [pendingServerRestore, setPendingServerRestore] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const checkHealth = async () => {
    try {
      const h = await fetchServerHealth();
      setHealth(h);
    } catch {
      setHealth({ ok: false, status: 'Stopped' });
    }
  };

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [infoData, backupData, healthData] = await Promise.all([
        fetchServerInfo(),
        fetchServerBackups(),
        fetchServerHealth().catch(() => ({ ok: false, status: 'Stopped' as const })),
      ]);
      setInfo(infoData);
      setBackups(backupData.backups);
      setBackupsDir(backupData.backupsDir);
      setHealth(healthData);
    } catch (err) {
      setHealth({ ok: false, status: 'Stopped' });
      setError(
        err instanceof Error ? err.message : 'Unable to load server details.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(() => {
      checkHealth();
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setLabelDraft(deviceLabel);
  }, [deviceLabel]);

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      setStatusMessage(`Copy this address: ${url}`);
    }
  };

  const handleSaveLabel = () => {
    onChangeDeviceLabel(labelDraft);
    setStatusMessage(`This PC is now labeled "${labelDraft.trim() || 'Office PC'}".`);
  };

  const handleRunServerBackup = async () => {
    setSavingBackup(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await runManualServerBackup();
      setBackups(res.backups);
      setStatusMessage(
        `Saved manual server backup: ${res.jsonFile} and ${res.sqliteFile}.`
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create server backup.'
      );
    } finally {
      setSavingBackup(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.config ||
        !parsed.months ||
        typeof parsed.months !== 'object'
      ) {
        setError(
          'Invalid backup file. Please select a JSON file exported from this app.'
        );
        return;
      }
      setPendingUpload({
        filename: file.name,
        monthCount: Object.keys(parsed.months as Record<string, unknown>).length,
        payload: parsed,
      });
    } catch {
      setError('Could not read JSON backup file.');
    }
  };

  const handleConfirmUploadRestore = async () => {
    if (!pendingUpload) return;
    setRestoring(true);
    setError(null);
    try {
      const result = await importBackupJson(pendingUpload.payload, deviceLabel);
      setPendingUpload(null);
      await onBackupRestored();
      await loadAll();
      setStatusMessage(
        `Backup restored (${result.restoredMonths} month record(s)). A pre-restore safety backup was saved automatically.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to restore backup.'
      );
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmServerRestore = async () => {
    if (!pendingServerRestore) return;
    setRestoring(true);
    setError(null);
    try {
      const result = await restoreServerBackup(
        pendingServerRestore,
        deviceLabel
      );
      setPendingServerRestore(null);
      setBackups(result.backups);
      await onBackupRestored();
      await loadAll();
      setStatusMessage(
        `Restored ${pendingServerRestore} (${result.restoredMonths} month record(s)). A pre-restore safety backup was saved automatically.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to restore server backup.'
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-lg font-bold text-slate-900">
          Backup &amp; Local Wi-Fi Sharing
        </h1>
        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
          All timetable data lives only on this designated server PC in SQLite (WAL mode). Other office PCs connect via HTTP on the same private Wi-Fi network without logging in.
        </p>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-100/80 px-4 py-3 text-xs text-slate-700">
        <ShieldCheck className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
        <span>
          <strong>Private Wi-Fi Only:</strong> Keep this server strictly on your local office network. Do not port-forward port {info?.port ?? 3000} or expose it to the public internet.
        </span>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-900">
          {statusMessage}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Same Wi-Fi Share Addresses */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wifi className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Share on Same Wi-Fi
            </h2>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loading && !info ? (
          <div className="text-xs text-slate-500">Checking network addresses...</div>
        ) : info && info.lanUrls.length > 0 ? (
          <div className="space-y-2">
            {info.lanUrls.map((url) => (
              <div
                key={url}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5"
              >
                <span className="font-mono text-sm font-semibold text-teal-800 break-all">
                  {url}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(url)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {copiedUrl === url ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-teal-700" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy URL
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            No private LAN IPv4 address was detected in this environment. On your designated Windows server PC, run <span className="font-mono font-semibold">ipconfig</span> and share{' '}
            <span className="font-mono font-semibold">
              http://&lt;server-PC-local-IP&gt;:{info?.port ?? 3000}
            </span>.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Server Status</div>
            <div
              className={`mt-1 font-semibold ${
                health?.ok
                  ? 'text-emerald-700'
                  : health?.status === 'Stopped'
                    ? 'text-rose-700'
                    : 'text-slate-600'
              }`}
            >
              {health?.ok
                ? 'Running'
                : health?.status === 'Stopped'
                  ? 'Stopped'
                  : 'Checking...'}
            </div>
            {health?.ok && health.pid ? (
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                PID {health.pid}
              </div>
            ) : null}
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Storage</div>
            <div className="mt-1 font-semibold text-slate-900">
              SQLite (WAL Mode)
            </div>
            {info?.logsDir ? (
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 truncate" title={info.logsDir}>
                Logs: {info.logsDir}
              </div>
            ) : null}
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Saved Months</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">
              {info?.savedMonthCount ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Server Backups</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">
              {info?.backupCount ?? backups.length}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-slate-500">Database File</div>
            <div className="mt-1 font-mono text-[11px] font-semibold text-slate-900 truncate" title={info?.dbPath ?? './data/timetable.sqlite'}>
              {info?.dbFile ?? 'timetable.sqlite'}
            </div>
          </div>
        </div>
      </section>

      {/* Local PC Label */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <HardDrive className="h-4 w-4 text-slate-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            This PC&apos;s Label (Optional)
          </h2>
        </div>
        <p className="text-xs text-slate-600">
          Identifies which PC saved a change in conflict notices and report approvals.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            maxLength={80}
            placeholder="e.g. Reception PC"
            className="w-full sm:w-72 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600"
          />
          <button
            type="button"
            onClick={handleSaveLabel}
            className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Save Label
          </button>
        </div>
      </section>

      {/* Manual & Automatic Daily Backups */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Automatic Daily Backups &amp; Manual Restore
            </h2>
          </div>
          <button
            type="button"
            disabled={savingBackup}
            onClick={handleRunServerBackup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingBackup ? 'Saving...' : 'Save Server Backup Now'}
          </button>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          The server automatically creates a daily <span className="font-mono">.json</span> and hot <span className="font-mono">.sqlite</span> backup inside{' '}
          <span className="font-mono font-semibold text-slate-800">{backupsDir}</span> (retaining the latest 30 daily copies). Restoring any backup automatically saves a pre-restore safety copy first.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href="/api/backup/export"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Download JSON Backup
          </a>

          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            Upload &amp; Restore JSON Backup
            <input
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        {pendingUpload && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3">
            <div className="text-xs text-amber-950">
              Restore uploaded file <strong>{pendingUpload.filename}</strong> ({pendingUpload.monthCount} month record(s))? A pre-restore backup will be created automatically before overwriting SQLite.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmUploadRestore}
                className="rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {restoring ? 'Restoring...' : 'Confirm Restore'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingUpload(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {pendingServerRestore && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3">
            <div className="text-xs text-amber-950">
              Restore server backup <strong className="font-mono">{pendingServerRestore}</strong>? Current data will be saved as a pre-restore backup first.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmServerRestore}
                className="rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {restoring ? 'Restoring...' : 'Confirm Restore'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingServerRestore(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 pt-3">
          <h3 className="text-xs font-semibold text-slate-700 mb-2">
            Saved Backups on Server PC
          </h3>
          {backups.length === 0 ? (
            <div className="text-xs text-slate-500">No backup files yet.</div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">File</th>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Size</th>
                    <th className="px-3 py-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {backups.slice(0, 20).map((b) => (
                    <tr key={b.filename}>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-800">
                        {b.filename}
                      </td>
                      <td className="px-3 py-2 capitalize text-slate-600">
                        {b.kind}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600">
                        {formatBytes(b.sizeBytes)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                        <a
                          href={`/api/backups/download/${encodeURIComponent(b.filename)}`}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3 w-3" />
                          Download
                        </a>
                        {b.format === 'json' && (
                          <button
                            type="button"
                            onClick={() => setPendingServerRestore(b.filename)}
                            className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
