# QistNova Firestore Security Specification

## 1. Data Invariants
1. A user sync profile at `/users/{userId}` can only be read or written by an authenticated user (verified Google account or native APK anonymous session) whose `request.auth.uid == userId`.
2. A workspace at `/workspaces/{phoneKey}` uses a normalized 10-15 digit phone key (`^[0-9]{10,15}$`) and can only be created atomically alongside `/workspaces/{phoneKey}/secrets/join` and the owner's `/workspaces/{phoneKey}/members/{uid}` document.
3. The Sync PIN hash in `/workspaces/{phoneKey}/secrets/join` is readable and writable only by the workspace owner (`ownerUid == request.auth.uid`), and never via collection list queries.
4. A second device/account can join `/workspaces/{phoneKey}/members/{uid}` with `role == 'editor'` ONLY if `incoming().pinProof` strictly matches the SHA-256 `pinHash` stored in `/workspaces/{phoneKey}/secrets/join`. Self-assignment as `'owner'` is forbidden.
5. Customer installment records at `/workspaces/{phoneKey}/customers/{customerId}` can only be read, listed, created, updated, or deleted by current authenticated members in `/workspaces/{phoneKey}/members/{request.auth.uid}`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated read**: `get(/workspaces/923001234567/customers/c1)` with `auth = null` -> `PERMISSION_DENIED`.
2. **Unverified non-anonymous email write**: `set(/users/u1, ...)` with `email_verified = false` and `sign_in_provider = 'password'` -> `PERMISSION_DENIED`.
3. **Cross-user profile read**: `u2` reading `/users/u1` -> `PERMISSION_DENIED`.
4. **Blanket workspace list**: `list(/workspaces)` by any signed-in user -> `PERMISSION_DENIED`.
5. **Non-member customer list**: `u2` (not in `members`) listing `/workspaces/923001234567/customers` -> `PERMISSION_DENIED`.
6. **Secret pinHash theft**: `editor` or outsider reading `/workspaces/923001234567/secrets/join` -> `PERMISSION_DENIED`.
7. **PIN brute-force / wrong pinProof join**: `u2` creating `members/u2` with invalid `pinProof` -> `PERMISSION_DENIED`.
8. **Privilege escalation on join**: `u2` creating `members/u2` with `role: 'owner'` even with valid `pinProof` -> `PERMISSION_DENIED`.
9. **Orphaned workspace create**: creating `/workspaces/923001234567` without atomic `secrets/join` and `members/{uid}` -> `PERMISSION_DENIED`.
10. **Shadow / ghost field injection**: creating `customers/c1` with extra `isAdmin: true` field -> `PERMISSION_DENIED`.
11. **Fake client timestamp**: creating or updating `customers/c1` with client-supplied `updatedAt` != `request.time` -> `PERMISSION_DENIED`.
12. **Resource exhaustion / oversized ID or array**: creating `customers/long...` (> 64 chars) or `pay` array > 120 items -> `PERMISSION_DENIED`.
