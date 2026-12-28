# Overnight Break-Allocation Policy (TIMETABLE-SKM)

Applies when **Overnight PH-Boundary Policy** is set to **Split by actual calendar date** (`overnightPhPolicy: 'split_by_actual_date'`) and a working shift crosses midnight (`endTime <= startTime` or `isOvernight: true`).

## Allocation Order of Precedence

The calculation engine (`splitOvernightShiftMinutes` in `src/utils/calculationEngine.ts`) always deducts the unpaid break **strictly once** using integer minutes:

1. **Recorded break timing (preferred when available)**
   - Configured per shift code via `unpaidBreakStartTime` and `unpaidBreakEndTime` (`HH:MM`) in **Shift Codes**.
   - The recorded break window is mapped onto the shift timeline (`[startTime, endTime + 24h]`), clamped to the shift bounds, and split precisely at midnight (`24:00`).
   - Exact pre-midnight overlap is deducted from the start date; exact post-midnight overlap is deducted from the following date.
   - Example: Shift `22:00–07:00` with recorded break `01:00–02:00` (60 min):
     - Pre-midnight (`22:00–24:00`): `120m gross − 0m break = 120m net (2.00 hr)`
     - Post-midnight (`00:00–07:00`): `420m gross − 60m break = 360m net (6.00 hr)`
     - Total net: `480m (8.00 hr)`
   - Displayed in the daily breakdown as: `[Recorded break (01:00–02:00): 0m pre / 60m post]`.

2. **Explicit configured fallback policy (when recorded break timing is absent or does not match `netWorkingMinutes`)**
   - Configured in **Reports → RMS Calculation Rules → Overnight Break Allocation (Fallback)** (`overnightBreakAllocation`):
     - **`pre_midnight_first` (default):** Deducts the break from the pre-midnight portion first; any remainder is deducted from the post-midnight portion.
       - Example (`22:00–07:00`, 60m break): `60m pre / 0m post` → `1.00 hr` on start date + `7.00 hr` on next date.
     - **`post_midnight_first`:** Deducts the break from the post-midnight portion first; any remainder is deducted from the pre-midnight portion.
       - Example (`22:00–07:00`, 60m break): `0m pre / 60m post` → `2.00 hr` on start date + `6.00 hr` on next date.
     - **`proportional`:** Splits the break proportionally to pre- and post-midnight gross minutes (rounded to integer minutes, with any rounding remainder kept on the pre-midnight side).
       - Example (`22:00–07:00`, 120m pre / 420m post, 60m break): `13m pre / 47m post` → `1.78 hr` (107m) on start date + `6.22 hr` (373m) on next date.
   - Displayed in the daily breakdown as: `[Pre-midnight first: 60m pre / 0m post]`, `[Post-midnight first: 0m pre / 60m post]`, or `[Proportional to gross minutes: 13m pre / 47m post]`.

## Safeguards

- `preNetMinutes + postNetMinutes === totalNetMinutes` always holds (break is never double-deducted or dropped).
- Changing `overnightBreakAllocation` triggers drift detection (`getSnapshotDriftReasons`) on previously approved snapshots.
- When `overnightPhPolicy` is `start_date_basis`, the entire net shift stays on the start date and break allocation across midnight does not affect PH classification.
- If an overnight shift starts on the final day of a reporting period and spills into a public holiday on the next day, the engine emits a visible boundary warning in the breakdown.
