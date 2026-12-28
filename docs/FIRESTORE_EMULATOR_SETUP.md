# Firestore Emulator Test Setup (Java Required)

> **Status:** `tests/firestore.rules.test.ts` is **NOT YET EXECUTED** because the AI Studio build container does not have a Java runtime (`NO_JAVA_FOUND`) or `@firebase/rules-unit-testing`.

Run these tests on a local computer or CI runner with **Node.js 20+** and **Java 17+**.

## 1. Install Prerequisites

Verify Node and Java are available:

```bash
node -v   # >= 20.x
java -version  # >= 17.x
```

If Java is missing:
- **macOS (Homebrew):** `brew install openjdk@17`
- **Ubuntu/Debian:** `sudo apt-get update && sudo apt-get install -y openjdk-17-jdk`
- **Windows:** Install Temurin OpenJDK 17 (`winget install EclipseAdoptium.Temurin.17.JDK`) and reopen your terminal.

## 2. Install Emulator Dependencies (dev-only)

From the repository root:

```bash
npm install --save-dev @firebase/rules-unit-testing firebase-tools
```

(Or install `firebase-tools` globally with `npm install -g firebase-tools`.)

## 3. Run the Security Rules Test Suite

```bash
npx firebase emulators:exec --only firestore --project project-c756d1f2-43c4-4150-896 "npx tsx tests/firestore.rules.test.ts"
```

Expected success output:

```
ALL_FIRESTORE_RULES_EMULATOR_TESTS_PASSED
```

## 4. What the Suite Verifies

- **Unauthorised access:** Unauthenticated users, unverified emails, unlisted users, inactive users, and arbitrary collections are denied.
- **Staff privacy separation:** Staff can read ONLY `authorizedUsers/{ownKey}`, shared roster `workspace/config` (no salaries, balancing exceptions, or schedule overrides), and shared roster `months/{monthId}` (schedules only; `staffMonthMeta == {}`, `monthRemarks == ''`).
- **Manager-only documents:** Staff are strictly denied from reading or writing `workspace/accessDirectory`, `workspace/privatePayroll` (salaries, balancing exceptions, schedule overrides), `months/{monthId}/private/meta` (confidential remarks, lateness, overrides, frozen snapshots, period approvals), and colleagues' `authorizedUsers` docs.
- **Non-leakage guardrails:** Rules reject writes attempting to place `basicMonthlySalary` into `workspace/config.staff[0]`, non-empty `balancingPeriods`/`dateScheduleOverrides` into `workspace/config`, or non-empty `staffMonthMeta`/`monthRemarks` into shared `months/{monthId}`.
- **Integrity & safety checks:** Staff cannot modify colleagues' schedules, approve reports, or record `approvalOverride`. Version-skipping writes, owner deletion, and manager self-deletion are denied.

## 5. Remaining Privacy Consideration

Approved `staff` accounts can read the shared team schedule roster (`months/{monthId}.schedules`), public shift codes, holidays, and non-salary staff profile details (`nickName`, `position`, `status`, `weeklyHours`, `outletRegion`, `scheduleTemplates`). Colleagues' salaries, monetary estimates, confidential remarks, lateness minutes, override reasons, and frozen approval snapshots are physically separated into manager-only documents.
