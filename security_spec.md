# Firestore Security Specification (`app_stats`)

## 1. Data Invariants
1. **Valid App Identifier**: Document IDs in `/app_stats/{appId}` must be numeric strings matching `^[0-9]{1,16}$` (`1` to `16` characters), and the document's `appId` field must match the document ID and remain immutable on update.
2. **Strict Schema Enforcement**: Documents in `/app_stats/{appId}` may ONLY contain `['appId', 'count', 'updatedAt']`. No extra shadow fields are allowed.
3. **Monotonic +1 Increment Only**:
   - On `create`, `count` MUST equal `1` (integer).
   - On `update`, `count` MUST equal `existing().count + 1` (integer), and only `['count', 'updatedAt']` may change.
   - Decrements, resets (`count: 0`), arbitrary jumps (`count: 9999`), and deletes are strictly denied.
4. **Temporal Integrity**: `updatedAt` MUST equal `request.time` (server timestamp).

## 2. Adversarial "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Arbitrary Jump on Create**: `create /app_stats/1` with `{ appId: "1", count: 5000, updatedAt: serverTimestamp() }` -> Denied (`count == 1` fails).
2. **Zero or Negative Create**: `create /app_stats/1` with `{ appId: "1", count: 0, updatedAt: serverTimestamp() }` -> Denied (`count >= 1 && count == 1` fails).
3. **Arbitrary Jump on Update**: `update /app_stats/1` from `count: 10` to `{ count: 999, updatedAt: serverTimestamp() }` -> Denied (`count == existing().count + 1` fails).
4. **Counter Decrement / Reset**: `update /app_stats/1` from `count: 10` to `{ count: 0, updatedAt: serverTimestamp() }` -> Denied.
5. **Shadow Field Injection on Create**: `create /app_stats/1` with `{ appId: "1", count: 1, updatedAt: serverTimestamp(), admin: true }` -> Denied (`hasOnly` fails).
6. **Shadow Field Injection on Update**: `update /app_stats/1` with `{ count: 11, updatedAt: serverTimestamp(), hacked: true }` -> Denied (`hasOnly` fails).
7. **ID Poisoning (Oversized / Non-numeric ID)**: `create /app_stats/invalid_id_poison` -> Denied (`isValidId` fails).
8. **Mismatched `appId` Field**: `create /app_stats/1` with `{ appId: "2", count: 1, updatedAt: serverTimestamp() }` -> Denied (`data.appId == appId` fails).
9. **Immutable `appId` Mutated on Update**: `update /app_stats/1` with `{ appId: "2", count: 11, updatedAt: serverTimestamp() }` -> Denied (`affectedKeys().hasOnly` & `appId == existing().appId` fail).
10. **Client-Spoofed Timestamp**: `create /app_stats/1` with `{ appId: "1", count: 1, updatedAt: Timestamp.fromDate(new Date("2020-01-01")) }` -> Denied (`updatedAt == request.time` fails).
11. **Type Poisoning**: `update /app_stats/1` with `{ count: "11", updatedAt: serverTimestamp() }` -> Denied (`count is int` fails).
12. **Document Deletion / Unmapped Collection Write**: `delete /app_stats/1` or `create /users/1` -> Denied (`allow delete: if false` and global default-deny catch-all).
