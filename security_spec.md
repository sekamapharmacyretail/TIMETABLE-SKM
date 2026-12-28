# Security Specification — Sekama Pharmacy Timetable

## 1. Data Invariants
1. **Verified Authentication Gate:** Unauthenticated users or Google accounts with `email_verified != true` cannot read or write any timetable, configuration, or access-control document.
2. **Approved Allowlist Gate:** Signed-in users must either be the bootstrapped owner (`sekamapharmacy@gmail.com`) or have an active document in `/authorizedUsers/{emailKey}` where `active == true` and `role in ['manager', 'staff']`.
3. **Manager-Only Writes:** Only the bootstrapped owner or an active user with `role == 'manager'` in `/authorizedUsers/{emailKey}` can create, update, or delete timetable months, workspace configuration, public holidays, shift definitions, or approved-user access records. Client UI toggles (`Manager` / `Staff View`) have zero effect on server permissions.
4. **Optimistic Concurrency Enforcement:** Updates to `/months/{monthId}` and `/workspace/config` must strictly increment `version` by `+1` (`incoming().version == existing().version + 1`) using server timestamps (`request.time`) and `updatedByUid == request.auth.uid`, preventing stale writes from silently overwriting concurrent edits.
5. **PII Isolation:** Approved user lists (`/workspace/accessDirectory`) are readable only by managers; non-manager staff can only read their own `/authorizedUsers/{myEmailKey}` record. No sensitive HR/payroll fields exist in `/workspace/config`.

## 2. Adversarial ("Dirty Dozen") Test Payloads
1. Unauthenticated read on `/months/2026-11` -> `PERMISSION_DENIED`.
2. Signed-in user with `email_verified: false` reading `/months/2026-11` -> `PERMISSION_DENIED`.
3. Signed-in verified user NOT in `/authorizedUsers` reading `/months/2026-11` -> `PERMISSION_DENIED`.
4. Approved `staff` user (`role: 'staff'`) attempting `update` on `/months/2026-11` -> `PERMISSION_DENIED`.
5. Approved `staff` user attempting to escalate own `/authorizedUsers/{myEmailKey}` `role` to `'manager'` -> `PERMISSION_DENIED`.
6. Approved `staff` user attempting to read `/workspace/accessDirectory` -> `PERMISSION_DENIED`.
7. Approved `staff` user attempting to read another user's `/authorizedUsers/{otherEmailKey}` -> `PERMISSION_DENIED`.
8. Manager attempting shadow field injection (`isSuperAdmin: true`) on `/months/2026-11` -> `PERMISSION_DENIED` (`hasOnly` check).
9. Manager attempting stale-version overwrite (`version: 3` when `existing().version == 4`) on `/months/2026-11` -> `PERMISSION_DENIED`.
10. Manager attempting forged timestamp (`updatedAt` != `request.time`) or forged `updatedByUid` -> `PERMISSION_DENIED`.
11. Manager attempting path ID poisoning (`/months/../../bad_id` or 300-char ID) -> `PERMISSION_DENIED` (`isValidId`).
12. Manager attempting to delete the bootstrapped owner `/authorizedUsers/sekamapharmacy_AT_gmail_DOT_com` -> `PERMISSION_DENIED`.
