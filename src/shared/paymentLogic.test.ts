import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiIntentUri,
  isValidUpiId,
  isValidUpiUtr,
  normalizeUpiUtr,
} from './paymentLogic';

test('UPI VPA and UTR validation rejects malformed values and accepts standard IDs', () => {
  assert.equal(isValidUpiId('customer@okaxis'), true);
  assert.equal(isValidUpiId('project.market@ybl'), true);
  assert.equal(isValidUpiId('invalid-upi'), false);
  assert.equal(isValidUpiId('javascript:alert(1)@ybl'), false);

  assert.equal(isValidUpiUtr('412345678901'), true);
  assert.equal(isValidUpiUtr('UPI41234567890123'), true);
  assert.equal(isValidUpiUtr('12345'), false);
  assert.equal(normalizeUpiUtr(' 4123 4567 8901 '), '412345678901');
});

test('buildUpiIntentUri creates standard NPCI upi://pay link with INR amount and order ref', () => {
  const uri = buildUpiIntentUri({
    upiId: 'merchant@okhdfcbank',
    payeeName: 'Project Market',
    amountPaise: 99900,
    orderNumber: 'PM-2026-100001',
  });
  assert.equal(uri.startsWith('upi://pay?'), true);
  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('pa'), 'merchant@okhdfcbank');
  assert.equal(parsed.searchParams.get('pn'), 'Project Market');
  assert.equal(parsed.searchParams.get('am'), '999.00');
  assert.equal(parsed.searchParams.get('cu'), 'INR');
  assert.equal(parsed.searchParams.get('tr'), 'PM-2026-100001');
});
