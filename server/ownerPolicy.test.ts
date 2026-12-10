import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as ownerPolicy from './ownerPolicy';

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test('only authorized owner email matches designated owner policy', () => {
  assert.equal(ownerPolicy.OWNER_EMAIL, 'sam266800@gmail.com');
  assert.equal(ownerPolicy.isDesignatedOwnerEmail('sam266800@gmail.com'), true);
  assert.equal(ownerPolicy.isDesignatedOwnerEmail('  SAM266800@GMAIL.COM  '), true);
  assert.equal(ownerPolicy.isDesignatedOwnerEmail('unauthorized@example.com'), false);
  assert.equal(ownerPolicy.isDesignatedOwnerEmail('owner@projectmarket.in'), false);
  assert.equal(ownerPolicy.isDesignatedOwnerEmail(''), false);
});

test('no hardcoded default owner password hash is shipped in ownerPolicy', () => {
  assert.equal('DEFAULT_OWNER_PASSWORD_HASH' in ownerPolicy, false);
  assert.equal('verifyDefaultOwnerHash' in ownerPolicy, false);
});

test('isAuthorizedAdminAccount accepts only authorized owner email with admin role', () => {
  assert.equal(
    ownerPolicy.isAuthorizedAdminAccount({ email: 'sam266800@gmail.com', role: 'admin' }),
    true,
  );
  assert.equal(
    ownerPolicy.isAuthorizedAdminAccount({ email: ' SAM266800@GMAIL.COM ', role: 'admin' }),
    true,
  );
  assert.equal(
    ownerPolicy.isAuthorizedAdminAccount({ email: 'sam266800@gmail.com', role: 'customer' }),
    false,
  );
  assert.equal(
    ownerPolicy.isAuthorizedAdminAccount({ email: 'unauthorized@example.com', role: 'admin' }),
    false,
  );
  assert.equal(
    ownerPolicy.isAuthorizedAdminAccount({ email: 'other@example.com', role: 'admin' }),
    false,
  );
  assert.equal(ownerPolicy.isAuthorizedAdminAccount(null), false);
});

test('frontend src/ never exposes owner personal name or email anywhere in client code or tests', () => {
  const srcFiles = walkFiles(path.resolve('src'));
  for (const filePath of srcFiles) {
    const content = fs.readFileSync(filePath, 'utf8').toLowerCase();
    assert.equal(
      content.includes('sam266800@gmail.com'),
      false,
      `${path.relative(process.cwd(), filePath)} must not contain sam266800@gmail.com`,
    );
    assert.equal(
      content.includes('dharmesh'),
      false,
      `${path.relative(process.cwd(), filePath)} must not contain personal name`,
    );
    assert.equal(
      content.includes('makwana'),
      false,
      `${path.relative(process.cwd(), filePath)} must not contain personal name`,
    );
  }
});
