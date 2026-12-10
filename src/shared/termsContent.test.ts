import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTermsAcceptanceValid,
  TERMS_INTRO_PARAGRAPHS,
  TERMS_SECTIONS,
  TERMS_VERSION,
} from './termsContent';

test('TERMS_SECTIONS covers all 21 sections including 12.1-12.5 no-refund subsections', () => {
  assert.equal(TERMS_INTRO_PARAGRAPHS.length, 3);
  assert.equal(TERMS_SECTIONS.length, 21);
  assert.equal(TERMS_SECTIONS[0].title, '1. ABOUT PROJECT MARKET');
  assert.equal(TERMS_SECTIONS[20].title, '21. FINAL CUSTOMER DECLARATION');

  const noRefund = TERMS_SECTIONS.find((s) => s.id === 'no-refund-policy');
  assert.ok(noRefund);
  assert.equal(noRefund.subsections?.length, 5);
  assert.equal(noRefund.subsections?.[0].title, '12.1 General No-Refund Rule');
  assert.equal(noRefund.subsections?.[4].title, '12.5 Customer Acknowledgement');
});

test('isTermsAcceptanceValid verifies version matching and non-empty timestamp', () => {
  assert.equal(
    isTermsAcceptanceValid({ version: TERMS_VERSION, acceptedAt: '2026-11-30T08:00:00.000Z' }),
    true,
  );
  assert.equal(
    isTermsAcceptanceValid({ version: 'old-version', acceptedAt: '2026-11-30T08:00:00.000Z' }),
    false,
  );
  assert.equal(isTermsAcceptanceValid({ version: TERMS_VERSION, acceptedAt: '' }), false);
  assert.equal(isTermsAcceptanceValid(null), false);
});
