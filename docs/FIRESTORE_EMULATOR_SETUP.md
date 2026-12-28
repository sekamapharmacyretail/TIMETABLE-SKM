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
- **Staff vs Manager RBAC:** Staff can read shared roster config/month docs and their own auth doc, but cannot read `workspace/accessDirectory` or another user's `authorizedUsers` doc, cannot escalate their role, and cannot write config or months.
- **Cross-staff modifications & approval overrides:** Staff cannot modify another staff member's schedule, approve reports, or record an `approvalOverride`. Managers can update schedules/overrides when supplying exact `version + 1`, `request.time`, and valid schema fields.
- **Schema & safety checks:** Invalid `overnightBreakAllocation` enum values are rejected; owner account deletion and manager self-deletion are denied; version-skipping writes are rejected.

## 5. Security Review Note Before Production

Currently `firestore.rules` permits approved `staff` accounts to **read** `months/{monthId}` so the team can view the shared roster. If you later require strict per-staff read privacy (preventing staff from reading colleagues' schedules or remarks), refactor monthly schedules into per-staff subcollections before opening staff accounts broadly.
