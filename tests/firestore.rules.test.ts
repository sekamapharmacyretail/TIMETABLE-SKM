/**
 * STATUS: NOT YET EXECUTED (requires Java 17+ & @firebase/rules-unit-testing).
 *
 * This test suite could NOT run inside the AI Studio build container because
 * no Java runtime (NO_JAVA_FOUND) and no @firebase/rules-unit-testing package
 * are installed there. Run it on a local workstation or CI runner using the
 * instructions in docs/FIRESTORE_EMULATOR_SETUP.md.
 *
 * Target project ID (emulator-only test namespace): project-c756d1f2-43c4-4150-896
 * Firestore rules file: firestore.rules
 *
 * Privacy separation verified by this suite:
 * - Unauthenticated, unverified-email, inactive, and unlisted users are DENIED
 *   all reads and writes.
 * - Approved 'staff' users CAN read shared team roster docs ONLY:
 *     1) `authorizedUsers/{ownEmailKey}` (own role/status)
 *     2) `workspace/config` (NO basicMonthlySalary, NO balancingPeriods, NO dateScheduleOverrides)
 *     3) `months/{monthId}` (schedules only; staffMonthMeta == {}, monthRemarks == '')
 * - Approved 'staff' users are STRICTLY DENIED from reading or writing:
 *     1) `workspace/accessDirectory`
 *     2) `workspace/privatePayroll` (salaries, balancing exceptions, schedule overrides)
 *     3) `months/{monthId}/private/meta` (confidential remarks, lateness, overrides, frozen snapshots, approvals)
 *     4) `authorizedUsers/{otherKey}`
 * - Managers are also BLOCKED by firestore.rules from accidentally re-writing
 *   `basicMonthlySalary`, non-empty `balancingPeriods`/`dateScheduleOverrides`,
 *   or non-empty `staffMonthMeta`/`monthRemarks` back into shared roster docs.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'project-c756d1f2-43c4-4150-896';
const OWNER_EMAIL = 'sekamapharmacy@gmail.com';
const MANAGER_EMAIL = 'manager.test@example.com';
const MANAGER_KEY = 'manager_DOT_test_AT_example_DOT_com';
const STAFF_A_EMAIL = 'staffa.test@example.com';
const STAFF_A_KEY = 'staffa_DOT_test_AT_example_DOT_com';
const STAFF_B_EMAIL = 'staffb.test@example.com';
const STAFF_B_KEY = 'staffb_DOT_test_AT_example_DOT_com';
const INACTIVE_EMAIL = 'inactive.test@example.com';
const INACTIVE_KEY = 'inactive_DOT_test_AT_example_DOT_com';
const OUTSIDER_EMAIL = 'outsider.test@example.com';

function makeSharedConfig(overrides: Record<string, unknown> = {}) {
  return {
    staff: [
      {
        id: 'staff_a',
        nickName: 'Staff A',
        position: 'Pharmacist Assistant',
        status: 'Confirmed',
        weeklyHours: '45hr',
        active: true,
      },
      {
        id: 'staff_b',
        nickName: 'Staff B',
        position: 'Pharmacist Assistant',
        status: 'Confirmed',
        weeklyHours: '40hr',
        active: true,
      },
    ],
    shiftConfigs: [
      { code: 'F', groupLabel: 'F-Series', colorGroup: 'full' },
    ],
    holidays: [
      { id: 'h-xmas', date: '2026-12-25', name: 'Christmas Day' },
    ],
    calculationSettings: {
      effectiveFrom: '2026-01-01',
      referenceHoursMethod: 'weekday_template',
      leaveCreditSource: 'code_hours',
      normalOtMultiplier: 1.5,
      phWorkThresholdMinutes: 480,
      phMultiplierWithin: 2,
      phMultiplierAbove: 3,
      leaveOtTreatment: 'reduces_requirement',
      paidLeaveOtTreatment: 'reduces_requirement',
      unpaidLeaveOtTreatment: 'full_target_worked_only',
      overnightPhPolicy: 'split_by_actual_date',
      overnightBreakAllocation: 'pre_midnight_first',
      monetaryEstimatesEnabled: false,
      hourlyRateDivisorDays: 26,
      hourlyRateDivisorHours: 8,
      defaultOutletRegion: 'All',
      deductLatenessAutomatically: false,
    },
    balancingPeriods: [],
    replacementLeaveLinks: [],
    dateScheduleOverrides: [],
    version: 1,
    updatedAt: serverTimestamp(),
    updatedByUid: 'uid-owner',
    updatedByEmail: OWNER_EMAIL,
    updatedByName: 'Owner',
    ...overrides,
  };
}

function makePrivatePayroll(overrides: Record<string, unknown> = {}) {
  return {
    staffSalaries: {
      staff_a: 2500,
      staff_b: 3200,
    },
    balancingPeriods: [
      {
        id: 'bp-1',
        startDate: '2026-12-01',
        endDate: '2026-12-14',
        staffIds: ['staff_a'],
        combinedReferenceMinutes: 5400,
        reason: 'Confidential staffing coverage note',
        approvedByEmail: OWNER_EMAIL,
        approvedAt: '2026-12-01T00:00:00Z',
      },
    ],
    dateScheduleOverrides: [],
    version: 1,
    updatedAt: serverTimestamp(),
    updatedByUid: 'uid-owner',
    updatedByEmail: OWNER_EMAIL,
    updatedByName: 'Owner',
    ...overrides,
  };
}

function makeSharedMonth(monthKey: string, overrides: Record<string, unknown> = {}) {
  return {
    monthKey,
    schedules: {
      staff_a: { [`${monthKey}-01`]: 'F' },
      staff_b: { [`${monthKey}-01`]: 'M' },
    },
    staffMonthMeta: {},
    monthRemarks: '',
    version: 1,
    updatedAt: serverTimestamp(),
    updatedByUid: 'uid-owner',
    updatedByEmail: OWNER_EMAIL,
    updatedByName: 'Owner',
    ...overrides,
  };
}

function makePrivateMonthMeta(monthKey: string, overrides: Record<string, unknown> = {}) {
  return {
    monthKey,
    staffMonthMeta: {
      staff_b: {
        approval: 'Approved',
        remarks: 'Confidential HR remark for Staff B',
        latenessMinutes: 45,
        approvedSnapshot: {
          periodKey: monthKey,
          basicMonthlySalarySnapshot: 3200,
          monetaryEstimateSnapshot: {
            hourlyRate: 15.38,
            basicMonthlySalary: 3200,
            divisorDays: 26,
            divisorHours: 8,
            normalOtAdditional: 0,
            phWithinAdditional: 0,
            phAboveAdditional: 0,
            totalAdditionalPayment: 0,
            label: 'Additional payment (excludes basic salary)',
          },
        },
      },
    },
    monthRemarks: 'Confidential manager payroll close note',
    version: 1,
    updatedAt: serverTimestamp(),
    updatedByUid: 'uid-owner',
    updatedByEmail: OWNER_EMAIL,
    updatedByName: 'Owner',
    ...overrides,
  };
}

async function runTests() {
  const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: '127.0.0.1',
      port: 8080,
    },
  });

  try {
    await testEnv.clearFirestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const now = Timestamp.now();

      await setDoc(doc(db, 'authorizedUsers', MANAGER_KEY), {
        email: MANAGER_EMAIL,
        displayName: 'Manager Test',
        role: 'manager',
        active: true,
        addedByUid: 'uid-owner',
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'authorizedUsers', STAFF_A_KEY), {
        email: STAFF_A_EMAIL,
        displayName: 'Staff A',
        role: 'staff',
        active: true,
        addedByUid: 'uid-owner',
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'authorizedUsers', STAFF_B_KEY), {
        email: STAFF_B_EMAIL,
        displayName: 'Staff B',
        role: 'staff',
        active: true,
        addedByUid: 'uid-owner',
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'authorizedUsers', INACTIVE_KEY), {
        email: INACTIVE_EMAIL,
        displayName: 'Inactive User',
        role: 'staff',
        active: false,
        addedByUid: 'uid-owner',
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'workspace', 'accessDirectory'), {
        users: [
          { emailKey: MANAGER_KEY, email: MANAGER_EMAIL, role: 'manager', active: true },
        ],
        version: 1,
        updatedAt: now,
        updatedByUid: 'uid-owner',
        updatedByEmail: OWNER_EMAIL,
      });

      await setDoc(doc(db, 'workspace', 'config'), {
        ...makeSharedConfig(),
        updatedAt: now,
      });

      await setDoc(doc(db, 'workspace', 'privatePayroll'), {
        ...makePrivatePayroll(),
        updatedAt: now,
      });

      await setDoc(doc(db, 'months', '2026-12'), {
        ...makeSharedMonth('2026-12'),
        updatedAt: now,
      });

      await setDoc(doc(db, 'months', '2026-12', 'private', 'meta'), {
        ...makePrivateMonthMeta('2026-12'),
        updatedAt: now,
      });
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedDb = testEnv
      .authenticatedContext('uid-unverified', {
        email: STAFF_A_EMAIL,
        email_verified: false,
      })
      .firestore();
    const outsiderDb = testEnv
      .authenticatedContext('uid-outsider', {
        email: OUTSIDER_EMAIL,
        email_verified: true,
      })
      .firestore();
    const inactiveDb = testEnv
      .authenticatedContext('uid-inactive', {
        email: INACTIVE_EMAIL,
        email_verified: true,
      })
      .firestore();
    const staffADb = testEnv
      .authenticatedContext('uid-staff-a', {
        email: STAFF_A_EMAIL,
        email_verified: true,
      })
      .firestore();
    const managerDb = testEnv
      .authenticatedContext('uid-manager', {
        email: MANAGER_EMAIL,
        email_verified: true,
      })
      .firestore();
    const ownerDb = testEnv
      .authenticatedContext('uid-owner', {
        email: OWNER_EMAIL,
        email_verified: true,
      })
      .firestore();

    // ------------------------------------------------------------------
    // 1. Unauthorised access tests
    // ------------------------------------------------------------------
    await assertFails(getDoc(doc(unauthDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(unauthDb, 'workspace', 'privatePayroll')));
    await assertFails(getDoc(doc(unauthDb, 'months', '2026-12')));
    await assertFails(getDoc(doc(unauthDb, 'months', '2026-12', 'private', 'meta')));
    await assertFails(getDoc(doc(unauthDb, 'workspace', 'accessDirectory')));
    await assertFails(getDoc(doc(unauthDb, 'authorizedUsers', STAFF_A_KEY)));

    await assertFails(getDoc(doc(unverifiedDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(unverifiedDb, 'workspace', 'privatePayroll')));
    await assertFails(getDoc(doc(unverifiedDb, 'months', '2026-12')));
    await assertFails(getDoc(doc(unverifiedDb, 'months', '2026-12', 'private', 'meta')));

    await assertFails(getDoc(doc(outsiderDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(outsiderDb, 'workspace', 'privatePayroll')));
    await assertFails(getDoc(doc(outsiderDb, 'months', '2026-12')));
    await assertFails(getDoc(doc(outsiderDb, 'months', '2026-12', 'private', 'meta')));
    await assertFails(setDoc(doc(outsiderDb, 'months', '2027-01'), makeSharedMonth('2027-01')));

    await assertFails(getDoc(doc(inactiveDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(inactiveDb, 'workspace', 'privatePayroll')));
    await assertFails(getDoc(doc(inactiveDb, 'months', '2026-12')));
    await assertFails(getDoc(doc(inactiveDb, 'months', '2026-12', 'private', 'meta')));

    await assertFails(getDoc(doc(ownerDb, 'otherCollection', 'secret')));

    // ------------------------------------------------------------------
    // 2. Staff privacy isolation & RBAC checks
    // ------------------------------------------------------------------
    // Staff A CAN read own auth doc and shared roster docs
    await assertSucceeds(getDoc(doc(staffADb, 'authorizedUsers', STAFF_A_KEY)));
    const staffConfigSnap = await assertSucceeds(getDoc(doc(staffADb, 'workspace', 'config')));
    const staffMonthSnap = await assertSucceeds(getDoc(doc(staffADb, 'months', '2026-12')));

    // Confirm shared docs contain NO sensitive salaries, balancing notes, remarks, or approval snapshots
    const cfgData = staffConfigSnap.data() ?? {};
    const monthData = staffMonthSnap.data() ?? {};
    for (const s of (cfgData.staff ?? []) as Record<string, unknown>[]) {
      if ('basicMonthlySalary' in s) {
        throw new Error('PRIVACY VIOLATION: basicMonthlySalary leaked in workspace/config');
      }
    }
    if ((cfgData.balancingPeriods ?? []).length > 0) {
      throw new Error('PRIVACY VIOLATION: balancingPeriods leaked in workspace/config');
    }
    if ((cfgData.dateScheduleOverrides ?? []).length > 0) {
      throw new Error('PRIVACY VIOLATION: dateScheduleOverrides leaked in workspace/config');
    }
    if (Object.keys(monthData.staffMonthMeta ?? {}).length > 0) {
      throw new Error('PRIVACY VIOLATION: staffMonthMeta leaked in months/2026-12');
    }
    if (String(monthData.monthRemarks ?? '').length > 0) {
      throw new Error('PRIVACY VIOLATION: monthRemarks leaked in months/2026-12');
    }

    // Staff A CANNOT read manager-only sensitive documents
    await assertFails(getDoc(doc(staffADb, 'authorizedUsers', STAFF_B_KEY)));
    await assertFails(getDoc(doc(staffADb, 'workspace', 'accessDirectory')));
    await assertFails(getDoc(doc(staffADb, 'workspace', 'privatePayroll')));
    await assertFails(getDoc(doc(staffADb, 'months', '2026-12', 'private', 'meta')));

    // Staff A CANNOT escalate own role or write any shared or private doc
    await assertFails(
      updateDoc(doc(staffADb, 'authorizedUsers', STAFF_A_KEY), {
        role: 'manager',
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
      })
    );
    await assertFails(
      updateDoc(doc(staffADb, 'workspace', 'config'), {
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
        updatedByName: 'Staff A',
      })
    );
    await assertFails(
      updateDoc(doc(staffADb, 'workspace', 'privatePayroll'), {
        staffSalaries: { staff_a: 99999 },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
        updatedByName: 'Staff A',
      })
    );

    // ------------------------------------------------------------------
    // 3. Attempts to modify another staff member's data & approval overrides
    // ------------------------------------------------------------------
    await assertFails(
      updateDoc(doc(staffADb, 'months', '2026-12'), {
        'schedules.staff_b.2026-12-01': 'UL',
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
        updatedByName: 'Staff A',
      })
    );
    await assertFails(
      updateDoc(doc(staffADb, 'months', '2026-12', 'private', 'meta'), {
        'staffMonthMeta.staff_a.approval': 'Approved',
        'staffMonthMeta.staff_a.approvalOverride': {
          reason: 'Self-override attempt',
          approvedByEmail: STAFF_A_EMAIL,
          approvedAt: '2026-12-27T00:00:00Z',
          overriddenBlockers: ['Missing holiday'],
        },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
        updatedByName: 'Staff A',
      })
    );

    // ------------------------------------------------------------------
    // 4. Manager access & server-enforced non-leakage on shared docs
    // ------------------------------------------------------------------
    await assertSucceeds(getDoc(doc(managerDb, 'workspace', 'accessDirectory')));
    await assertSucceeds(getDoc(doc(managerDb, 'workspace', 'privatePayroll')));
    await assertSucceeds(getDoc(doc(managerDb, 'months', '2026-12', 'private', 'meta')));

    // Manager CANNOT accidentally write basicMonthlySalary into shared workspace/config
    await assertFails(
      updateDoc(doc(managerDb, 'workspace', 'config'), {
        staff: [
          {
            id: 'staff_a',
            nickName: 'Staff A',
            position: 'Pharmacist Assistant',
            status: 'Confirmed',
            weeklyHours: '45hr',
            active: true,
            basicMonthlySalary: 2500,
          },
        ],
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CANNOT accidentally write non-empty balancingPeriods into shared workspace/config
    await assertFails(
      updateDoc(doc(managerDb, 'workspace', 'config'), {
        balancingPeriods: [
          {
            id: 'bp-leak',
            startDate: '2026-12-01',
            endDate: '2026-12-14',
            staffIds: ['staff_a'],
            combinedReferenceMinutes: 5400,
            reason: 'Should be rejected in shared config',
            approvedByEmail: MANAGER_EMAIL,
            approvedAt: '2026-12-01T00:00:00Z',
          },
        ],
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CANNOT accidentally write non-empty staffMonthMeta or monthRemarks into shared months/2026-12
    await assertFails(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        staffMonthMeta: {
          staff_b: { approval: 'Approved', remarks: 'Private remark leak' },
        },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );
    await assertFails(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        monthRemarks: 'Private monthly note leak',
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CAN skip-free update Staff B's schedule in shared months/2026-12 (keeping meta/remarks empty)
    await assertSucceeds(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        schedules: {
          staff_a: { '2026-12-01': 'F' },
          staff_b: { '2026-12-01': 'F' },
        },
        staffMonthMeta: {},
        monthRemarks: '',
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CAN save audited approval override inside months/2026-12/private/meta
    await assertSucceeds(
      updateDoc(doc(managerDb, 'months', '2026-12', 'private', 'meta'), {
        staffMonthMeta: {
          staff_b: {
            approval: 'Approved',
            remarks: 'Pilot override note',
            approvalOverride: {
              reason: 'Approved with documented boundary note',
              approvedByEmail: MANAGER_EMAIL,
              approvedAt: '2026-12-27T12:00:00Z',
              overriddenBlockers: ['Boundary week incomplete'],
            },
          },
        },
        monthRemarks: 'Updated private payroll note',
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CAN update privatePayroll salaries
    await assertSucceeds(
      updateDoc(doc(managerDb, 'workspace', 'privatePayroll'), {
        staffSalaries: { staff_a: 2600, staff_b: 3200 },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CANNOT skip optimistic-lock version increment
    await assertFails(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        schedules: { staff_a: { '2026-12-01': 'F' } },
        staffMonthMeta: {},
        monthRemarks: '',
        version: 5,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Owner deletion & manager self-deletion blocked
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const now = Timestamp.now();
      await setDoc(doc(ctx.firestore(), 'authorizedUsers', 'sekamapharmacy_AT_gmail_DOT_com'), {
        email: OWNER_EMAIL,
        displayName: 'Owner',
        role: 'manager',
        active: true,
        addedByUid: 'uid-owner',
        createdAt: now,
        updatedAt: now,
      });
    });
    await assertFails(
      deleteDoc(doc(managerDb, 'authorizedUsers', 'sekamapharmacy_AT_gmail_DOT_com'))
    );
    await assertFails(deleteDoc(doc(managerDb, 'authorizedUsers', MANAGER_KEY)));
    await assertSucceeds(deleteDoc(doc(managerDb, 'authorizedUsers', INACTIVE_KEY)));

    console.log('ALL_FIRESTORE_RULES_EMULATOR_TESTS_PASSED');
  } finally {
    await testEnv.cleanup();
  }
}

runTests().catch((err) => {
  console.error('FIRESTORE_RULES_EMULATOR_TESTS_FAILED', err);
  process.exit(1);
});
