# LedgerGrid Security Specification

## 1. Data Invariants
1. **Default Deny**: All unspecified paths deny read and write access.
2. **Verified Identity**: Write operations require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Owner Authority**: Only the bootstrapped owner (`cellcentre157@gmail.com` with verified email) or a user document whose Owner-assigned `role == 'owner'` may modify `/config/workspace`, manage `/users/{userId}` roles, delete ledger records, or run Google Sheets imports.
4. **No Self-Assigned Roles**: A non-owner user creating their own `/users/{uid}` document may only create `role == 'pending'` and `divisionScope == 'none'`, and cannot update `role`, `divisionScope`, or `assignedStores`.
5. **PII Isolation**: `/users/{userId}` (which contains email addresses) is readable strictly by `request.auth.uid == userId` or `isOwner()`.
6. **Division Scoping**: Wholesale managers can only read/list/create/update `wholesale` stores and ledger entries. Retail managers can only read/list/create/update `retail` stores and ledger entries. Pending users have zero ledger/store access.
7. **Relational Store Integrity**: Every `/ledgerEntries/{entryId}` create requires the referenced `/stores/{storeId}` document to exist via `exists()`, preventing orphan financial entries.
8. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on create and is immutable on update. `updatedAt` must equal `request.time` on update. `ownerId` and `createdBy` must remain immutable.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated ledger read**: `GET /ledgerEntries` with `auth: null` -> `PERMISSION_DENIED`.
2. **Self-promoted owner on registration**: `CREATE /users/attackerUid` with `{ role: 'owner', divisionScope: 'all' }` by non-owner email -> `PERMISSION_DENIED`.
3. **Email spoofing attack**: `GET /config/workspace` with `{ email: 'cellcentre157@gmail.com', email_verified: false }` -> `PERMISSION_DENIED`.
4. **Cross-user PII snooping**: `GET /users/otherUid` by a `retail_manager` -> `PERMISSION_DENIED`.
5. **Wholesale manager accessing retail sales**: `LIST /ledgerEntries` where `division == 'retail'` by `wholesale_manager` -> `PERMISSION_DENIED`.
6. **Retail manager spoofing division on create**: `CREATE /ledgerEntries/e1` with `division: 'wholesale'` by `retail_manager` -> `PERMISSION_DENIED`.
7. **Shadow field injection**: `CREATE /stores/s1` including extra field `isAdmin: true` -> `PERMISSION_DENIED` (`hasOnly`).
8. **Orphan ledger entry**: `CREATE /ledgerEntries/e2` referencing non-existent `storeId: 'ghost_store'` -> `PERMISSION_DENIED` (`exists()`).
9. **ID poisoning**: `CREATE /ledgerEntries/{'a'.repeat(300)}` -> `PERMISSION_DENIED` (`isValidId`).
10. **Value poisoning on update**: `UPDATE /ledgerEntries/e1` setting `notes` to a 10KB string or `amount` to a boolean -> `PERMISSION_DENIED` (`isValidLedgerEntry`).
11. **Backdated createdAt / spoofed updatedAt**: `CREATE /stores/s1` with `createdAt: '2020-01-01T00:00:00Z'` -> `PERMISSION_DENIED` (`request.time`).
12. **Pending user querying stores**: `LIST /stores` by user with `role: 'pending'` -> `PERMISSION_DENIED`.
