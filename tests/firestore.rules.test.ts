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
 * Note on current read access model:
 * - Unauthenticated, unverified-email, inactive, and unlisted users are DENIED
 *   all reads and writes.
 * - Approved 'staff' users CAN read shared team docs (`workspace/config` and
 *   `months/{monthId}`) so they can view the roster, and CAN read their own
 *   `authorizedUsers/{emailKey}` doc.
 * - Approved 'staff' users are STRICTLY DENIED from reading `workspace/accessDirectory`,
 *   reading another user's `authorizedUsers/{otherKey}`, or writing ANY document
 *   (including settings, schedules, another staff member's row, approvals, or
 *   approval overrides).
 * - If your policy requires hiding other staff members' schedules from 'staff'
 *   reads, split schedules into per-staff subcollections before production.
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

function makeValidConfig(overrides: Record<string, unknown> = {}) {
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
    version: 1,
    updatedAt: serverTimestamp(),
    updatedByUid: 'uid-owner',
    updatedByEmail: OWNER_EMAIL,
    updatedByName: 'Owner',
    ...overrides,
  };
}

function makeValidMonth(monthKey: string, overrides: Record<string, unknown> = {}) {
  return {
    monthKey,
    schedules: {
      staff_a: { [`${monthKey}-01`]: 'F' },
      staff_b: { [`${monthKey}-01`]: 'M' },
    },
    staffMonthMeta: {
      staff_a: { approval: 'Pending', remarks: '' },
      staff_b: { approval: 'Pending', remarks: '' },
    },
    monthRemarks: '',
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

    // Seed baseline documents bypassing security rules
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
        ...makeValidConfig(),
        updatedAt: now,
      });

      await setDoc(doc(db, 'months', '2026-12'), {
        ...makeValidMonth('2026-12'),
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
    await assertFails(getDoc(doc(unauthDb, 'months', '2026-12')));
    await assertFails(getDoc(doc(unauthDb, 'workspace', 'accessDirectory')));
    await assertFails(getDoc(doc(unauthDb, 'authorizedUsers', STAFF_A_KEY)));

    // Unverified email denied even if email matches an active staff member
    await assertFails(getDoc(doc(unverifiedDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(unverifiedDb, 'months', '2026-12')));

    // Unlisted authenticated user denied
    await assertFails(getDoc(doc(outsiderDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(outsiderDb, 'months', '2026-12')));
    await assertFails(setDoc(doc(outsiderDb, 'months', '2027-01'), makeValidMonth('2027-01')));

    // Inactive staff user denied
    await assertFails(getDoc(doc(inactiveDb, 'workspace', 'config')));
    await assertFails(getDoc(doc(inactiveDb, 'months', '2026-12')));

    // Arbitrary collections denied (default-deny safety net)
    await assertFails(getDoc(doc(ownerDb, 'otherCollection', 'secret')));

    // ------------------------------------------------------------------
    // 2. Staff versus Manager permissions
    // ------------------------------------------------------------------
    // Staff A CAN read own auth doc, shared config, and shared month doc
    await assertSucceeds(getDoc(doc(staffADb, 'authorizedUsers', STAFF_A_KEY)));
    await assertSucceeds(getDoc(doc(staffADb, 'workspace', 'config')));
    await assertSucceeds(getDoc(doc(staffADb, 'months', '2026-12')));

    // Staff A CANNOT read another staff member's authorizedUsers doc or accessDirectory
    await assertFails(getDoc(doc(staffADb, 'authorizedUsers', STAFF_B_KEY)));
    await assertFails(getDoc(doc(staffADb, 'workspace', 'accessDirectory')));

    // Staff A CANNOT escalate own role
    await assertFails(
      updateDoc(doc(staffADb, 'authorizedUsers', STAFF_A_KEY), {
        role: 'manager',
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-staff-a',
        updatedByEmail: STAFF_A_EMAIL,
      })
    );

    // Staff A CANNOT modify workspace config or calculation rules
    await assertFails(
      updateDoc(doc(staffADb, 'workspace', 'config'), {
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
    // Staff A CANNOT modify Staff B's schedule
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

    // Staff A CANNOT approve or apply an approvalOverride on own or Staff B's report
    await assertFails(
      updateDoc(doc(staffADb, 'months', '2026-12'), {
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

    // Staff A CANNOT create a new month document
    await assertFails(
      setDoc(
        doc(staffADb, 'months', '2027-02'),
        makeValidMonth('2027-02', {
          updatedByUid: 'uid-staff-a',
          updatedByEmail: STAFF_A_EMAIL,
          updatedByName: 'Staff A',
        })
      )
    );

    // ------------------------------------------------------------------
    // 4. Manager permissions, approval overrides & integrity rules
    // ------------------------------------------------------------------
    // Manager CAN read accessDirectory
    await assertSucceeds(getDoc(doc(managerDb, 'workspace', 'accessDirectory')));

    // Manager CANNOT skip optimistic-lock version increment
    await assertFails(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        monthRemarks: 'Skip version',
        version: 5,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CAN update Staff B's schedule and record an audited approval override
    await assertSucceeds(
      updateDoc(doc(managerDb, 'months', '2026-12'), {
        schedules: {
          staff_a: { '2026-12-01': 'F' },
          staff_b: { '2026-12-01': 'F' },
        },
        staffMonthMeta: {
          staff_a: { approval: 'Pending', remarks: '' },
          staff_b: {
            approval: 'Approved',
            remarks: 'Pilot override test',
            approvalOverride: {
              reason: 'Approved with documented boundary note',
              approvedByEmail: MANAGER_EMAIL,
              approvedAt: '2026-12-27T12:00:00Z',
              overriddenBlockers: ['Boundary week incomplete'],
            },
            periodApprovals: {
              '2026-12': {
                approval: 'Approved',
                approvalOverride: {
                  reason: 'Approved with documented boundary note',
                  approvedByEmail: MANAGER_EMAIL,
                  approvedAt: '2026-12-27T12:00:00Z',
                  overriddenBlockers: ['Boundary week incomplete'],
                },
              },
            },
          },
        },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CAN update calculationSettings with valid overnightBreakAllocation
    await assertSucceeds(
      updateDoc(doc(managerDb, 'workspace', 'config'), {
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
          overnightBreakAllocation: 'proportional',
          monetaryEstimatesEnabled: false,
          hourlyRateDivisorDays: 26,
          hourlyRateDivisorHours: 8,
          defaultOutletRegion: 'All',
          deductLatenessAutomatically: false,
        },
        version: 2,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Manager CANNOT save invalid overnightBreakAllocation enum value
    await assertFails(
      updateDoc(doc(managerDb, 'workspace', 'config'), {
        calculationSettings: {
          effectiveFrom: '2026-01-01',
          referenceHoursMethod: 'weekday_template',
          leaveCreditSource: 'code_hours',
          normalOtMultiplier: 1.5,
          phWorkThresholdMinutes: 480,
          phMultiplierWithin: 2,
          phMultiplierAbove: 3,
          leaveOtTreatment: 'reduces_requirement',
          overnightBreakAllocation: 'invalid_mode',
          monetaryEstimatesEnabled: false,
          hourlyRateDivisorDays: 26,
          hourlyRateDivisorHours: 8,
          defaultOutletRegion: 'All',
          deductLatenessAutomatically: false,
        },
        version: 3,
        updatedAt: serverTimestamp(),
        updatedByUid: 'uid-manager',
        updatedByEmail: MANAGER_EMAIL,
        updatedByName: 'Manager Test',
      })
    );

    // Owner account deletion is strictly blocked even for managers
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
    // Manager cannot delete self
    await assertFails(deleteDoc(doc(managerDb, 'authorizedUsers', MANAGER_KEY)));
    // Manager CAN delete another non-owner user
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
