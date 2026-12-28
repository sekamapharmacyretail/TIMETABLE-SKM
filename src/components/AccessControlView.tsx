import { useState } from 'react';
import { Shield, Trash2, UserPlus, Check, AlertCircle } from 'lucide-react';
import { AuthorizedUserEntry, UserRole } from '../types/timetable';
import { BOOTSTRAP_OWNER_EMAIL, FIREBASE_PROJECT_ID } from '../lib/firebase';

interface AccessControlViewProps {
  users: AuthorizedUserEntry[];
  currentUserEmail: string;
  onSaveUser: (params: {
    targetEmail: string;
    displayName: string;
    role: UserRole;
    active: boolean;
  }) => Promise<void>;
  onRemoveUser: (emailKey: string) => Promise<void>;
}

export function AccessControlView({
  users,
  currentUserEmail,
  onSaveUser,
  onRemoveUser,
}: AccessControlViewProps) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('staff');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveUser({
        targetEmail: email.trim().toLowerCase(),
        displayName: displayName.trim() || email.trim().toLowerCase(),
        role,
        active: true,
      });
      setFeedback(`Saved access for ${email.trim().toLowerCase()}.`);
      setEmail('');
      setDisplayName('');
      setRole('staff');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to save approved user.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="h-4 w-4 text-teal-700" />
              Approved Accounts & Server-Enforced Permissions
            </h2>
            <p className="mt-1 text-xs text-slate-600 max-w-3xl">
              Access is enforced directly by Firestore security rules on project{' '}
              <span className="font-mono font-semibold text-slate-800">
                {FIREBASE_PROJECT_ID}
              </span>
              . Only approved Google accounts listed here can read the timetable, and only accounts assigned the{' '}
              <strong className="text-slate-900">Manager</strong> role can modify data.
            </p>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleAdd}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900">
          Approve Google Account
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-4">
            <label
              htmlFor="auth-email"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Google Email *
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@gmail.com"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="auth-name"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Label / Name
            </label>
            <input
              id="auth-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Dispensary PC 2"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label
              htmlFor="auth-role"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Server Role
            </label>
            <select
              id="auth-role"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="staff">Staff (View Only)</option>
              <option value="manager">Manager (Can Edit)</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Approve'}
            </button>
          </div>
        </div>

        {feedback && (
          <div className="flex items-center gap-1.5 text-xs text-teal-800">
            <Check className="h-3.5 w-3.5" />
            <span>{feedback}</span>
          </div>
        )}
      </form>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Google Email
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Label
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Server Role
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700">
                  Status
                </th>
                <th className="px-4 py-3 text-xs font-semibold text-slate-700 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u) => {
                const isOwner = u.email.toLowerCase() === BOOTSTRAP_OWNER_EMAIL;
                const isSelf = u.email.toLowerCase() === currentUserEmail.toLowerCase();

                return (
                  <tr key={u.emailKey} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-xs text-slate-900">
                      {u.email}
                      {isOwner && (
                        <span className="ml-2 font-sans text-[11px] font-medium text-teal-700">
                          Owner
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {u.displayName}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <select
                        disabled={isOwner || saving}
                        value={u.role}
                        onChange={(e) =>
                          onSaveUser({
                            targetEmail: u.email,
                            displayName: u.displayName,
                            role: e.target.value as UserRole,
                            active: u.active,
                          })
                        }
                        aria-label={`Server role for ${u.email}`}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                      >
                        <option value="staff">Staff (View Only)</option>
                        <option value="manager">Manager (Can Edit)</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <button
                        type="button"
                        disabled={isOwner || isSelf || saving}
                        onClick={() =>
                          onSaveUser({
                            targetEmail: u.email,
                            displayName: u.displayName,
                            role: u.role,
                            active: !u.active,
                          })
                        }
                        className={`text-xs font-medium ${
                          u.active ? 'text-emerald-700' : 'text-rose-700'
                        } disabled:opacity-60`}
                      >
                        {u.active ? 'Active' : 'Suspended'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!isOwner && !isSelf ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => onRemoveUser(u.emailKey)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                          aria-label={`Remove ${u.email}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Protected
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {users.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-6 py-8 text-center text-xs text-slate-500"
                  >
                    No approved users listed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-start gap-2.5 text-xs text-slate-600">
        <AlertCircle className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
        <div>
          To test on a second PC, sign in on PC 2 with a Google account added above. If you add it as <strong>Staff (View Only)</strong>, that PC can inspect the live timetable across updates but cannot toggle into Manager mode or write to Firestore. If you add it as <strong>Manager</strong>, both PCs can edit concurrently with conflict detection enabled.
        </div>
      </div>
    </div>
  );
}
