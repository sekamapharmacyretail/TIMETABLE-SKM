# Windows Background Server Reliability Guide (TIMETABLE-SKM)

This setup runs **TIMETABLE-SKM** automatically in the background on your designated Windows shop PC (`C:\TIMETABLE-SKM`), starting **when Windows boots even before anyone signs in**, with zero open PowerShell windows, crash auto-restart, duplicate-instance protection, local logs, and zero changes to your SQLite database (`C:\TIMETABLE-SKM\data\timetable.sqlite`).

---

## 1. What Is Installed
All scripts live in `C:\TIMETABLE-SKM\scripts\windows\`:

| Double-click file | Purpose |
| --- | --- |
| `install-server.bat` | One-time setup (registers Task Scheduler job + Private-network firewall rule for port `3000` + starts server). |
| `start-server.bat` | Starts the background server (never starts a duplicate if already running). |
| `stop-server.bat` | Gracefully stops the background task and only TIMETABLE-SKM's Node process. |
| `restart-server.bat` | Stops then starts the server cleanly. |
| `status-server.bat` | Shows **Running** or **Stopped**, Node PID, uptime, LAN Wi-Fi URLs, SQLite DB file size, and recent watchdog log lines. |
| `uninstall-server.bat` | Removes only the Task Scheduler job; **never** deletes `data\timetable.sqlite`, backups, or logs. |

### How Reliability & Duplicate Protection Work
1. **Starts before login:** Windows Task Scheduler registers `TIMETABLE-SKM-Server` with trigger **At startup** (10-second delay for networking) running as **`SYSTEM`** in the background (no console window).
2. **Crash auto-restart (two layers):**
   - `server-runner.ps1` watches the Node.js process and automatically restarts it with backoff (`5s → 10s → 20s → 30s`) if it crashes or exits unexpectedly (unless `stop-server.bat` created `logs\stop.flag`).
   - Task Scheduler is also configured with `RestartCount = 999`, `RestartInterval = 1 minute`, and `ExecutionTimeLimit = 0` (runs indefinitely).
3. **No duplicate server instances (three layers):**
   - Task Scheduler uses `MultipleInstances = IgnoreNew`.
   - `server-runner.ps1` acquires a system-wide Windows named Mutex (`Global\TIMETABLE_SKM_SERVER_MUTEX`).
   - `server.ts` checks `logs\server.pid` and `http://127.0.0.1:3000/api/health` **before opening SQLite** and exits cleanly (`0`) if an instance is already running.
4. **Database preservation:** None of the install, start, stop, restart, status, or uninstall scripts reset, replace, or delete `C:\TIMETABLE-SKM\data\timetable.sqlite`.
5. **Local troubleshooting logs (`C:\TIMETABLE-SKM\logs\`):**
   - `server-YYYY-MM-DD.log` — app startup, shutdown, backup events, and errors (keeps latest 30 daily files).
   - `watchdog.log` — background runner launches, restarts, and duplicate-start blocks (rotates at 5 MB, keeps 5 copies).
   - `server-out.log` / `server-err.log` — raw Node stdout/stderr (rotates at 5 MB, keeps 5 copies).

---

## 2. Step-by-Step Windows Setup
1. **Stop any old manual PowerShell server** (if one is still running, press `Ctrl + C` in that window so port `3000` is free).
2. **Confirm your existing database is untouched** at:
   `C:\TIMETABLE-SKM\data\timetable.sqlite`
   *(Recommended: make a one-time copy of `timetable.sqlite` to a USB drive before updating files.)*
3. **Pull/copy the latest code** into `C:\TIMETABLE-SKM`. *(Do not overwrite or delete the `data\` folder.)*
4. **Ensure Node.js 22.5+ (22 LTS recommended)** is installed system-wide (verify with `node -v`).
5. **Install dependencies and build the production frontend** (does not touch `data\`):
   ```powershell
   cd C:\TIMETABLE-SKM
   npm install
   npm run build
   ```
6. **Install and start the background Task Scheduler service:**
   - Open `C:\TIMETABLE-SKM\scripts\windows\` in File Explorer.
   - Right-click **`install-server.bat`** → **Run as administrator**.
   - Approve the Windows UAC prompt.
   - Confirm the output finishes with **`SERVER STATUS  : Running`** and displays your `Wi-Fi Share URL` (e.g. `http://192.168.1.50:3000`).
7. **Check the live status indicator inside the app:**
   - Open `http://localhost:3000` (or `http://<server-PC-local-IP>:3000` from another shop PC).
   - Open **Backup & Wi-Fi** → verify **Server Status** shows **Running** (green) with the Node PID.

*(Keep the Windows Wi-Fi profile set to **Private**, keep port `3000` restricted to the **Private** firewall rule, and never expose port `3000` to the public internet.)*

---

## 3. Acceptance & Recovery Test Checklist (Run on Your Windows Shop PC)
> Because this app is hosted outside your physical Windows PC, **you must run these Windows reboot/Task Scheduler tests directly on your shop PC**:

1. **Test automatic startup before login:**
   - Restart the shop PC (`Start → Power → Restart`).
   - **Do NOT sign in to Windows** — leave it at the Windows lock/sign-in screen for ~60 seconds.
   - From a **second shop PC or phone on the same Wi-Fi**, open `http://<server-PC-local-IP>:3000`.
   - Confirm the timetable loads immediately and all existing staff/schedule records are present.
2. **Test background execution & status indicator:**
   - Sign in on the shop PC. Verify **no PowerShell window** is open for the server.
   - Double-click `C:\TIMETABLE-SKM\scripts\windows\status-server.bat` → verify **`SERVER STATUS  : Running`**.
   - Open the **Backup & Wi-Fi** tab → verify **Server Status** shows **Running**.
3. **Test duplicate startup protection:**
   - Double-click `start-server.bat` twice while it is already running.
   - Confirm it prints `ALREADY running on port 3000. No duplicate instance started.` and Task Manager shows only one `TIMETABLE-SKM` Node process.
4. **Test automatic crash recovery:**
   - Note the `Node PID` shown by `status-server.bat`.
   - Open **Task Manager → Details**, find that exact `node.exe` PID, right-click → **End task** (simulating a crash).
   - Wait 10–15 seconds, then run `status-server.bat`.
   - Confirm **`SERVER STATUS  : Running`** with a **new PID**, and check `C:\TIMETABLE-SKM\logs\watchdog.log` for the restart entry.
5. **Test intentional stop & restart:**
   - Double-click `stop-server.bat` → verify `status-server.bat` reports **`SERVER STATUS  : Stopped`** and stays stopped.
   - Double-click `restart-server.bat` → verify **`SERVER STATUS  : Running`**.
6. **Confirm database integrity:**
   - Verify `C:\TIMETABLE-SKM\data\timetable.sqlite` still contains all previous staff, schedules, shift codes, holidays, and backups.
