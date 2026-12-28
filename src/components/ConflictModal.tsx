import { AlertTriangle, X } from 'lucide-react';
import { ConflictDetail } from '../types/timetable';

interface ConflictModalProps {
  conflict: ConflictDetail;
  busy: boolean;
  onKeepServer: () => void;
  onForceMine: () => void;
}

export function ConflictModal({
  conflict,
  busy,
  onKeepServer,
  onForceMine,
}: ConflictModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit conflict detected"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Concurrent Edit Conflict Detected
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                {conflict.title} was saved by{' '}
                <strong className="text-slate-800">
                  {conflict.updatedByEmail}
                </strong>{' '}
                (version <span className="font-mono">v{conflict.serverVersion}</span>) before your change reached the server. Your edit was paused so neither PC silently overwrites the other.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onKeepServer}
            className="text-slate-400 hover:text-slate-700"
            aria-label="Close conflict dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Latest Saved on Server (Other PC)
            </div>
            <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900 break-words">
              {conflict.serverValue}
            </div>
          </div>

          <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-3.5">
            <div className="text-[11px] font-semibold text-teal-800">
              Your Unsaved Edit (This PC)
            </div>
            <div className="mt-1.5 font-mono text-sm font-semibold text-teal-950 break-words">
              {conflict.yourValue}
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 flex flex-wrap items-center justify-end gap-2 rounded-b-xl">
          <button
            type="button"
            disabled={busy}
            onClick={onKeepServer}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            Keep Other PC’s Version
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onForceMine}
            className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {busy ? 'Saving...' : 'Overwrite With My Edit'}
          </button>
        </div>
      </div>
    </div>
  );
}
