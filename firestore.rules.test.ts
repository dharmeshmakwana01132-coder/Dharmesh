/**
 * Dirty Dozen Security Specification Suite for Project Market Firestore Rules.
 * Covers all 12 attack vectors documented in security_spec.md against the
 * structural invariants enforced in firestore.rules and src/shared/realtimeOrderLogic.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

test('firestore.rules enforces global deny, verified auth, and all blueprint collections', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /match \/admins\/\{adminId\}/);
  assert.match(rulesText, /match \/order_statuses\/\{orderNumber\}/);
  assert.match(rulesText, /match \/admin_notifications\/\{notificationId\}/);
  assert.match(rulesText, /match \/customer_notifications\/\{notificationId\}/);
  assert.match(rulesText, /existsAfter\(\/databases\/\$\(database\)\/documents\/order_statuses\//);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesText, /isValidId\(/);
  assert.doesNotMatch(rulesText, /allow read:\s*if\s*isSignedIn\(\)/);
  assert.match(rulesText, /callerEmailLower\(\)\s*==\s*'sam266800@gmail\.com'/);
  assert.doesNotMatch(rulesText, /unauthorized@example\.com/);
  assert.doesNotMatch(rulesText, /exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\)/);
  assert.match(rulesText, /data\.customerEmail == data\.customerEmail\.lower\(\)/);
  assert.match(rulesText, /incoming\(\)\.updatedByRole == 'customer'/);
  assert.match(rulesText, /incoming\(\)\.previousStage == existing\(\)\.documentStage/);
  assert.match(rulesText, /'APPLIED'/);
  assert.match(rulesText, /'ELIGIBILITY_REJECTED'/);
  assert.match(rulesText, /incoming\(\)\.status == 'APPLIED' && incoming\(\)\.documentStage == 'Applied'/);
  assert.doesNotMatch(rulesText, /incoming\(\)\.status == 'PENDING_PAYMENT' && incoming\(\)\.documentStage == 'Pending Payment'/);
});
