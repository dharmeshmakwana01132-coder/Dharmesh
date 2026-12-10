# Security Summary

A full-stack security audit and hardening pass was completed across the **Project Market** Express backend, React frontend, SQLite persistence layer, payment webhook handlers, private file storage/upload pipelines, HTTP transport security headers, and Firebase/Firestore security rules. All existing customer workflows (email-based order tracking and downloads, device storage permission prompt, payment gateways, and sole storefront owner access for `sam266800@gmail.com`) were preserved without visual regressions.

## Key Vulnerabilities Identified & Remediated

### 1. Payment Webhook Currency & Amount Tampering Prevention (`CRITICAL`)
- **Finding**: PayPal (`PAYMENT.CAPTURE.COMPLETED`) and Razorpay (`payment.captured`) webhooks previously verified cryptographic signatures without re-checking the captured currency and amount against the authoritative order total in the database.
- **Remediation**: Updated `/server/routes/paymentRoutes.ts` (`handlePayPalWebhook`, `handleRazorpayWebhook`) so PayPal captures strictly verify `currency_code === 'USD'` and `verifyCapturedUsdMatches(...)` against expected INR paise conversion, and Razorpay captures strictly verify `currency === 'INR'` and exact `amount === expectedAmountPaise`. Tampered payloads are rejected as `failed` and logged to `security_audit_logs`.

### 2. Executable Upload Bypass, Non-Atomic Writes & Path Traversal (`HIGH`)
- **Finding**: Attachment uploads checked MIME/magic bytes per file after disk staging or relied on client-supplied `file.mimetype`, and error-case stream failures could propagate uncaught path details.
- **Remediation**:
  - Updated `/src/shared/orderLogic.ts` (`validatePdfBytes`, `validateAttachmentBytes`) to detect and reject disguised Windows PE (`MZ`), Linux ELF (`\x7fELF`), Mach-O/universal binaries, Unix shebangs (`#!`), and active HTML/SVG/script content.
  - Updated `/server/routes/orderRoutes.ts` (`attachments` upload) to validate every uploaded buffer in memory before any disk write, persist verified `check.detectedType` rather than browser `file.mimetype`, and unlink any newly written files on DB transaction failure.
  - Updated `/server/routes/orderRoutes.ts` and `/server/routes/adminRoutes.ts` to wrap `resolvePrivateFilePath` safely, return `404` JSON without internal paths, attach stream `.on('error')` handlers, and enforce `Content-Security-Policy: default-src 'none'; sandbox` on raw customer attachment downloads.

### 3. Broken Access Control & Cross-Origin Request Hardening (`HIGH`)
- **Finding**: `GET` requests carrying an untrusted cross-origin `Origin` header were permitted through CSRF origin middleware, owner-only Google Sheets metadata routes were overly permissive, and unauthenticated order tracking returned raw full names and enrollment numbers.
- **Remediation**:
  - Hardened `verifySameOriginAndCsrf` in `/server/security.ts` to reject mismatched `Origin` headers on `GET`, `HEAD`, and `OPTIONS` (excluding external webhook endpoints).
  - Restricted `GET /api/orders/google-sheet-target` and `POST /api/orders/:orderId/google-sheet-synced` in `/server/routes/orderRoutes.ts` so owner spreadsheet IDs and sync mutators are never exposed to or altered by customer accounts.
  - Minimized PII in unauthenticated tracking responses (`maskPersonName` and omitting `enrollment_number`) while preserving customer email-based tracking and approved PDF download flows.
  - Reinforced sole owner RBAC (`sam266800@gmail.com`) and added security audit logging in `/server/middleware/authMiddleware.ts`.

### 4. Authentication Lockout, Password Policy & Session Lifecycle (`HIGH`)
- **Finding**: Auth endpoints lacked progressive failed-login lockout, explicit common-password rejection, role-tiered session lifetimes, and security audit trail persistence.
- **Remediation**:
  - Added `/server/migrations/007_security_hardening.sql` (`failed_login_attempts`, `locked_until`, `last_failed_login_at`, and `security_audit_logs` table) and `/server/auditLog.ts` with automatic redaction of sensitive field names.
  - Updated `/server/routes/authRoutes.ts` to enforce `validatePasswordStrength`, 5-attempt / 15-minute account lockouts (`429`), per-endpoint rate limiters, bounded field lengths, role-based session expiration (`24h` admin, `7d` customer), expired session cleanup, `POST /api/auth/change-password`, and `POST /api/auth/logout-all`.

### 5. HTTP Security Headers, Content Security Policy & Secret Hygiene (`MEDIUM`)
- **Finding**: Express emitted `X-Powered-By`, lacked strict `Content-Security-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, outbound payment fetch timeouts, and credential redaction in error logs.
- **Remediation**:
  - Updated `/server.ts` to disable `x-powered-by`, enforce `Content-Security-Policy` (without `'unsafe-inline'` in production `script-src`, preserving AI Studio `frame-ancestors`, Google Sign-In, PayPal, and PDF `blob:` rendering), `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-DNS-Prefetch-Control: off`, conditional `Strict-Transport-Security`, 30s API request timeouts (excluding SSE), route-specific rate limiters, and `sanitizeErrorForLog`.
  - Added 15s `AbortSignal.timeout(15_000)` and OAuth error text redaction to all PayPal API calls in `/server/paypal.ts`.

### 6. Firestore Security Rules & Firebase App Check (`MEDIUM`)
- **Finding**: Firestore rules allowed non-normalized `customerEmail` casing and did not strictly lock `updatedByRole == 'customer'` and `previousStage == existing().documentStage` on all customer update paths; App Check was not initialized in the frontend client.
- **Remediation**:
  - Hardened `/firestore.rules` and `/DRAFT_firestore.rules` to enforce `data.customerEmail == data.customerEmail.lower()` across `order_statuses`, `admin_notifications`, and `customer_notifications`, plus `incoming().updatedByRole == 'customer'` and `incoming().previousStage == existing().documentStage` on customer updates.
  - Validated rules with `npx eslint DRAFT_firestore.rules firestore.rules` and deployed via Firebase `DeployRules`.
  - Added conditional Firebase App Check (`ReCaptchaEnterpriseProvider`) in `/src/firebase.ts` and documented `SESSION_SECRET` and `VITE_FIREBASE_APPCHECK_SITE_KEY` in `/.env.example`.

## Dependency & Operational Notes
- `bun audit` surfaced 5 upstream transitive advisories in `firebase` (`@grpc/grpc-js`, `websocket-driver`) and dev-only `eslint` (`minimatch`); none affect client Firestore WebChannel/REST or production bundle execution, and `firebase` updates should be applied during regular dependency upgrades.
- **Owner Action Required**: Provision a dedicated high-entropy `SESSION_SECRET` in environment secrets, rotate any previously shared credentials (`ADMIN_PASSCODE`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`), and optionally set `VITE_FIREBASE_APPCHECK_SITE_KEY` when enforcing Firebase App Check in production.

---

## PoC Verification

All deterministic unit and security tests pass after the final edits (`npx tsx --test src/shared/*.test.ts server/*.test.ts firestore.rules.test.ts`: **54/54 passed**):

1. **Cross-Origin CSRF & `GET` Origin Rejection (`/server/security.test.ts`)**:
   - Requests with mismatched `Origin: https://attacker.example.com` (both `POST` and `GET`) or whitespace-only `Authorization: Bearer   ` return HTTP `403`.
   - `extractSessionToken` refuses fallback to `pm_session` cookies when an empty `Bearer` header is presented.
2. **RBAC & Non-Owner Privilege Escalation Block (`/server/security.test.ts`)**:
   - `requireAdmin` returns `401` for anonymous callers and `403` even when a forged request asserts `role: 'admin'` under a non-owner email (`rogue@example.com`), allowing only verified owner email `sam266800@gmail.com`.
3. **Password Policy, Error Redaction & Session Isolation (`/server/security.test.ts`)**:
   - `validatePasswordStrength` rejects weak/common/repeated-character passwords while accepting compliant passphrases.
   - `sanitizeErrorForLog` strips `Bearer` tokens and `client_secret=` values from error logs.
   - `SESSION_SECRET` HMAC validation for CSRF tokens and download tickets remains independent of `RAZORPAY_KEY_SECRET`.
4. **Payment Signature & Amount Tampering Rejection (`/server/security.test.ts`)**:
   - Razorpay payment/webhook HMAC verification rejects modified payment IDs and modified webhook bodies.
   - `verifyCapturedUsdMatches('0.01', '12.00')` returns `false`, blocking underpaid USD captures.
5. **Executable Upload & Path Traversal Neutralization (`/src/shared/orderLogic.test.ts`, `/server/security.test.ts`)**:
   - Disguised Mach-O, shell shebang (`#!`), `<svg>`, and `<!DOCTYPE html>` payloads fail magic-byte validation when uploaded as PDF/PNG/JPEG.
   - `resolvePrivateFilePath` throws on `../../etc/passwd` and `..\\..\\package.json` traversal attempts.
6. **Firestore Rules Invariant Verification (`/firestore.rules.test.ts` & ESLint)**:
   - Verified rules enforce global deny, verified email claims, lowercase normalized `customerEmail`, `updatedByRole == 'customer'`, and `previousStage == existing().documentStage`.
   - `npx eslint DRAFT_firestore.rules firestore.rules` exited cleanly with zero errors.
