# Windows Local Wi-Fi Setup Guide (Express + SQLite, No Firebase / No Login)

This app runs on **one designated Windows server PC** inside your office network. Both the website and the API are served from the same Express server listening on `0.0.0.0:3000`, and all data is stored **only on that server PC** at `./data/timetable.sqlite` (SQLite WAL mode with busy timeout and atomic transactions).

> **Keep it strictly private:** Do **not** port-forward port `3000` on your router, do **not** use public tunneling tools, and keep the Windows firewall rule limited to **Private** networks only.

---

## 1. Requirements on the Designated Server PC
- **Windows 10 / 11** PC that stays powered on during working hours (disable Sleep while plugged in: *Settings → System → Power → Screen and sleep*).
- **Node.js 22.5 or newer** (LTS recommended). Verify in PowerShell:
  ```powershell
  node -v
  ```
- **Do NOT** place the project folder or `data/timetable.sqlite` inside OneDrive, Dropbox, Google Drive, or a shared network drive (`\\server\...`). Other PCs access data strictly through the browser over HTTP.

---

## 2. Install, Build & Start on Windows
1. Download or clone this repository to a local folder, e.g. `C:\TIMETABLE-SKM`.
2. *(Optional)* Copy `.env.example` to `.env` if you want to customize settings:
   ```env
   PORT=3000
   SQLITE_DB_PATH=./data/timetable.sqlite
   ```
   The `data\` and `data\backups\` folders are created automatically on first start.
3. Open **PowerShell** inside `C:\TIMETABLE-SKM` and run:
   ```powershell
   npm install
   npm run build
   npm start
   ```
4. Leave that PowerShell window open. You will see:
   - `Open on this PC: http://localhost:3000`
   - `Share on same Wi-Fi: http://192.168.1.50:3000` *(your PC's actual IP)*

### Recommended: Auto-Start Before Login (Background, Auto-Restart)
For production shop PC reliability (starts automatically at Windows boot **even before anyone signs in**, runs hidden with no PowerShell window, auto-restarts after crashes, prevents duplicate instances, and writes rotating logs), follow **`docs/WINDOWS_SERVER_RELIABILITY.md`** and run **`scripts\windows\install-server.bat`** as Administrator.

---

## 3. Configure Windows Firewall (Private Network ONLY)
Other PCs on your Wi-Fi will be blocked until TCP port `3000` is allowed on the **Private** network profile.

First, verify your office Wi-Fi is set to **Private** (never Public):
- *Settings → Network & internet → Wi-Fi → (Your office Wi-Fi) → Network profile type → **Private network***.

### Option A: PowerShell (Run as Administrator)
```powershell
New-NetFirewallRule -DisplayName "Sekama Timetable LAN (Port 3000)" `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort 3000 `
  -Profile Private `
  -Action Allow
```

### Option B: Windows Defender Firewall GUI
1. Open **Windows Defender Firewall with Advanced Security**.
2. Click **Inbound Rules → New Rule...**
3. Select **Port** → **Next** → **TCP**, Specific local ports: `3000` → **Next**.
4. Select **Allow the connection** → **Next**.
5. Check **Private** ONLY (uncheck **Domain** and **Public**) → **Next**.
6. Name it `Sekama Timetable LAN (Port 3000)` → **Finish**.

---

## 4. Reserve the Server PC's Local IP Address in Your Router
Reserving the IP ensures `http://<server-PC-local-IP>:3000` never changes after a router reboot.

1. On the server PC, open PowerShell and run:
   ```powershell
   ipconfig /all
   ```
2. Under your active Wi-Fi or Ethernet adapter, note:
   - **IPv4 Address** (e.g. `192.168.1.50`)
   - **Physical Address (MAC)** (e.g. `A4-5E-60-12-34-56`)
   - **Default Gateway** (e.g. `192.168.1.1`)
3. Open `http://<Default-Gateway>` in your browser and sign in to your office router admin panel.
4. Go to **LAN / DHCP Server / Address Reservation** (wording varies by brand: TP-Link, Asus, D-Link, UniFi, etc.).
5. Add a new reservation matching the server PC's **MAC address** to the chosen **IPv4 address** (e.g. `192.168.1.50`), then save/apply.
6. Confirm other PCs/phones on the same Wi-Fi can open:
   ```
   http://192.168.1.50:3000
   ```
   Bookmark it on each office PC. **Do not configure port forwarding or DMZ.**

---

## 5. Multi-PC Sync & Conflict Protection
- Open changes save straight to SQLite on the server PC inside atomic transactions (`WAL` mode + `5000ms` busy timeout).
- All other open browsers on the Wi-Fi refresh automatically in real time via Server-Sent Events (`/api/events`), and also re-sync automatically if a PC briefly drops Wi-Fi or wakes from sleep.
- Simultaneous edits to **different** cells auto-merge cleanly.
- Simultaneous edits to the **same** cell pause and display a conflict dialog so neither PC silently overwrites the other.

---

## 6. Automatic Daily Backups & Manual Backup / Restore
- **Automatic Daily Backups:** On startup and once every hour, the server checks whether today's backup exists in `./data/backups/`. If not, it creates both:
  - `timetable-daily-YYYY-MM-DD.json` (restorable right inside the app)
  - `timetable-daily-YYYY-MM-DD.sqlite` (standalone hot SQLite copy via `VACUUM INTO`)
  The latest **30 daily backup pairs** are kept automatically.
- **Manual Backup:** In the app, go to **Backup & Wi-Fi**:
  - Click **Save Server Backup Now** to store an immediate snapshot on the server PC.
  - Click **Download JSON Backup** to save a copy to your PC or USB drive.
- **Restore Backup:**
  - In **Backup & Wi-Fi**, click **Restore** next to any saved `.json` backup on the server, or **Upload & Restore JSON Backup** to choose a downloaded file.
  - Every restore automatically creates a `timetable-pre-restore-*.json` / `.sqlite` safety copy first.
  - To restore a raw `.sqlite` file, stop the server (`Ctrl+C`), replace `data\timetable.sqlite` (and delete any old `-wal` / `-shm` files), then run `npm start`.
- **Off-PC Copy (Recommended):** Once a week, copy the newest file from `data\backups\` to a USB flash drive or external drive (never store the live `data\timetable.sqlite` in a cloud-synced folder).
