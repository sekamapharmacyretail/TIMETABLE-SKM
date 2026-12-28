# Pilot Checklist & Backup / Recovery Procedure (TIMETABLE-SKM)

> **Keep the app unpublished until all pilot items below pass and are signed off.**

---

## Part A: Practical Pilot Acceptance Checklist

### 1. Enter One Complete Reporting Period with Real Shift Settings
- [ ] Verify you are signed in as `sekamapharmacy@gmail.com` (manager).
- [ ] Confirm saved shift codes match your real RMS settings (including `UL = 5.00 hr`, `UL1 = 8.25 hr`, and recorded break timing on any overnight shifts).
- [ ] Confirm active calculation settings in **Reports → RMS Calculation Rules**:
  - `Reference Hours Method`, `Paid Leave in Weekly OT`, `Unpaid Leave (UL) in Weekly OT`, `Overnight PH-Boundary Policy`, `Overnight Break Allocation (Fallback)`, OT/PH multipliers, and outlet region.
- [ ] Confirm real public holidays for the period (e.g., `2026-12-25`, `2027-01-01`) are entered in **Holidays**.
- [ ] Enter one full reporting period (calendar month or custom range such as `29 Nov 2026 – 2 Jan 2027`) with complete schedules, effective-dated weekday templates, and employment start/last-working dates.
- [ ] Verify there are zero unexpected `Needs configuration`, unregistered PH, or unlinked/duplicate RL warnings.

### 2. Independent Reconciliation Per Staff Member
Pick every staff member in the pilot period and compare the app's **Breakdown** modal against an independent spreadsheet/manual calculation:
- [ ] **Reference hours** (weekday template sum or average calendar-day basis; check any manager override reason/audit).
- [ ] **Actual net working hours** (verify breaks deducted once, overnight splits follow recorded timing or configured fallback).
- [ ] **Paid leave hours** (AL/MC/SL/RL, keeping RL Opening + Earned − Taken = Closing exact as of period end date).
- [ ] **PH hours** (PH-off credit, zero direct credit on rest-day PH with linked RL earned, PH work split at x2/x3).
- [ ] **UL hours & count** (`UL = 5.00 hr`, `UL1 = 8.25 hr`, zero actual/paid hours, exact variance explanation).
- [ ] **Normal OT hours** (check boundary weeks loaded, UL does not silently lower OT target, approved balancing exceptions applied).

### 3. Save / Reload & Two-Browser Synchronization (Incl. Offline / Reconnect)
- [ ] Make a shift edit and a calculation setting edit, refresh the browser (`F5`), and confirm both persist exactly.
- [ ] Open the app in **two separate browser windows/PCs** logged in as authorized managers:
  - [ ] Edit **different** cells/settings concurrently → confirm both edits auto-merge without overwriting each other.
  - [ ] Edit the **same** cell or **same** setting concurrently → confirm the Conflict modal appears showing both values and lets you choose safely.
- [ ] **Offline / reconnect:** Disable network in DevTools (or disconnect Wi-Fi) on Browser A, edit a cell, wait for reconnect, and verify either clean sync or explicit conflict prompt (zero silent data loss).

### 4. CSV Export Verification
- [ ] Export the CSV from **Reports**.
- [ ] Open in Excel / Google Sheets and confirm every column matches the on-screen report for the same period:
  - Period label & exact start/end dates
  - Reference, Actual, Paid Leave, PH Off Credit, Total Paid, Variance, Variance Explanation
  - UL Occurrences & UL Hours, Normal OT, PH x2, PH x3
  - RL Opening / Earned / Taken / Closing
  - Status, Approval Blocked, Approval Blockers, and optional monetary estimate columns (if enabled)

### 5. Approval Snapshot & Drift Verification
- [ ] Approve a staff member's clean report (no blockers). Confirm status shows **Approved** and open the Breakdown modal to inspect the frozen snapshot (totals, settings, salary, daily breakdown).
- [ ] Verify that trying to normally approve a blocked report stops you and requires an explicit **Manager Override** reason if overridden.
- [ ] Change one input (e.g., swap two shift codes with identical totals, edit a salary/multiplier, or edit a holiday/schedule cell).
- [ ] Confirm the report status automatically changes to **Needs Review**, the exact drift reason appears in Breakdown, and the **original approved snapshot remains readable and unchanged**.

---

## Part B: Backup / Export & Recovery Procedure (Before Production Data)

Run a backup **before entering production data**, before any rules/config change, and at the close of each monthly payroll period.

### Database Identifiers (Verify Before Every Export)
- **Firebase Project ID:** `project-c756d1f2-43c4-4150-896`
- **Firestore Database ID:** `ai-studio-sekamapharmacyst-622110cd-5770-436c-b623-85924e3c59ee`
- **Never** run exports or restores against `knotted-discovery-1lkqp`.

### Option 1: Managed Cloud Firestore Export (Recommended Full Backup)
From a machine authenticated with `gcloud` (Owner/Datastore Import Export Admin role):

```bash
# Set variables once per session
PROJECT_ID="project-c756d1f2-43c4-4150-896"
DB_ID="ai-studio-sekamapharmacyst-622110cd-5770-436c-b623-85924e3c59ee"
BUCKET="gs://<your-private-backup-bucket>"
STAMP=$(date +%Y%m%d_%H%M%S)

# Export all collections (authorizedUsers, workspace, months)
gcloud firestore export "${BUCKET}/timetable-skm/${STAMP}" \
  --project="${PROJECT_ID}" \
  --database="${DB_ID}"
```

### Option 2: Human-Readable Period Archive (Every Payroll Close)
1. In **Reports**, export CSV for the closed period and store in a restricted manager folder (`YYYY-MM_<period>_report.csv`).
2. Save a PDF/printout of the signed-off **Breakdown** modals (preserves frozen snapshot figures & override reasons).
3. In Firebase Console → Firestore Database (`ai-studio-sekamapharmacyst-622110cd-5770-436c-b623-85924e3c59ee`), record the current `version` of `workspace/config` and the closed `months/YYYY-MM` document.

### Recovery Procedure
1. **Pause edits:** Temporarily ask managers not to edit timetables while restoring.
2. **Identify target backup timestamp** in `${BUCKET}/timetable-skm/<STAMP>` and double-check both `PROJECT_ID` and `DB_ID`.
3. **Import into Firestore** (prefer testing recovery into a separate temporary database first if unsure):
   ```bash
   gcloud firestore import "gs://<your-private-backup-bucket>/timetable-skm/<STAMP>" \
     --project="project-c756d1f2-43c4-4150-896" \
     --database="ai-studio-sekamapharmacyst-622110cd-5770-436c-b623-85924e3c59ee"
   ```
   *(You can restore a single collection using `--collection-ids=months` or `--collection-ids=workspace`.)*
4. **Verify after restore:**
   - Open the app, refresh, and check `workspace/config` (staff list, `UL = 5h`, `UL1 = 8.25h`, holidays, calculation rules).
   - Compare restored month totals and frozen approval snapshots against your archived CSV from Option 2.
   - Confirm `authorizedUsers` still contains `sekamapharmacy@gmail.com` and active managers/staff.
5. **Re-run tests before resuming production:** Re-verify one CSV export and one save/reload cycle.
