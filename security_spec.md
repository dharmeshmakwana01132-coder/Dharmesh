# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Strict Verified Authentication**: All Firestore reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`. Unauthenticated access is denied everywhere by the global catch-all rule.
2. **Ownership & Email Isolation**: Customers can only `get` or `list` `order_statuses/{orderNumber}` and `customer_notifications/{notificationId}` where `resource.data.customerUid == request.auth.uid` or `resource.data.customerEmail == request.auth.token.email.lower()`. Blanket reads (`allow read: if isSignedIn()`) are strictly forbidden.
3. **Sole Storefront Owner Admin RBAC**: Admin access is granted exclusively to the sole designated owner email (`sam266800@gmail.com` with `email_verified == true`). No second user can self-register into `/admins/{uid}` or escalate via custom claims.
4. **Customer State & Pricing Protection**: Customers creating `order_statuses/{orderNumber}` cannot mark their own document `'Ready'`, `'APPROVED'`, or `'DELIVERED'` (`status` on customer create must be `'PENDING_PAYMENT'` or `'PAID'` only when `isFreeEdit == true`), and customers updating allowed transitions (`PENDING_PAYMENT -> PAID`, `APPROVED -> DELIVERED`, `APPROVED/DELIVERED -> REVISION_REQUIRED`, or UID linking) must enforce `updatedByRole == 'customer'`, `previousStage == existing().documentStage`, immutable `amountPaise`/`isFreeEdit`/`customerEmail`, and exact `affectedKeys().hasOnly(...)` allowlists.
5. **Atomic Admin Notification Integrity**: An `admin_notifications/{notificationId}` document created by a customer must match `customerUid == request.auth.uid`, normalized lowercase `customerEmail == callerEmailLower()`, `isRead == false`, `createdAt == request.time`, and atomically verify the referenced `order_statuses/{orderNumber}` exists (`existsAfter(...)`).
6. **Immutable Audit Timestamps**: `createdAt` must equal `request.time` on creation and remain immutable on every update; `updatedAt` must equal `request.time` on order status updates.
7. **Volumetric Bounds & ID Hardening**: Every document ID (`orderNumber`, `notificationId`, `adminId`) must match `^[a-zA-Z0-9_\-]+$` with length `<= 128`, every `customerEmail` must be normalized lowercase (`customerEmail == customerEmail.lower()`), and every string field has strict `.size()` bounds matching `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Read Scrape**: Anonymous client attempts `list` on `/order_statuses` or `/admin_notifications` -> `PERMISSION_DENIED`.
2. **Email Spoofing Admin Bypass**: Attacker with `email: "sam266800@gmail.com"` and `email_verified: false` (or any other verified email) attempts to `list` `/admin_notifications` -> `PERMISSION_DENIED`.
3. **Cross-Customer PII Snooping**: Verified User B (`bob@example.com`) attempts `get` or `list` on User A's `order_statuses/PM-2026-100001` or `customer_notifications` -> `PERMISSION_DENIED`.
4. **Privilege Escalation via `/admins`**: Verified non-admin User B attempts `create` on `/admins/{bobUid}` with `{ role: "admin" }` -> `PERMISSION_DENIED`.
5. **Customer Self-Approval Shortcut**: Verified customer attempts to `create` `order_statuses/PM-2026-999999` directly with `status: "APPROVED"`, `documentStage: "Ready"` -> `PERMISSION_DENIED`.
6. **Customer Status Tampering**: Verified customer attempts to `update` `order_statuses/PM-2026-100001` to set `documentStage: "Ready"` -> `PERMISSION_DENIED`.
7. **Shadow Field Injection ("Ghost Field")**: Authenticated user sends valid `order_statuses` payload plus `{ isAdminOverride: true }` -> `PERMISSION_DENIED` (`hasOnly` check rejects extra keys).
8. **Orphaned Admin Notification**: Customer attempts to `create` `admin_notifications/notif-1` referencing a non-existent `orderNumber: "PM-FAKE-001"` without creating `/order_statuses/PM-FAKE-001` -> `PERMISSION_DENIED` (`existsAfter` check fails).
9. **Customer Forging Pre-Read Admin Alert**: Customer attempts to `create` `admin_notifications/notif-2` with `isRead: true` or `customerUid: "victim-uid"` -> `PERMISSION_DENIED`.
10. **Customer Forging Customer Notification**: Non-admin attempts to `create` `customer_notifications/notif-3` claiming an order is `'Ready'` -> `PERMISSION_DENIED`.
11. **Temporal Spoofing (`createdAt` Backdating)**: Attacker sends `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
12. **Resource Poisoning (Oversized ID / String)**: Attacker sends 2KB `orderNumber` or `note` > 500 chars -> `PERMISSION_DENIED`.
