import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canReuseOpenRazorpayOrder,
  computePaymentSignature,
  computeWebhookSignature,
  deriveRazorpayWebhookEventId,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './razorpay';

test('Razorpay payment HMAC-SHA256 verification succeeds for valid signature and rejects tampering', () => {
  const secret = 'rzp_test_secret_example_12345';
  const orderId = 'order_test_abc123';
  const paymentId = 'pay_test_xyz789';

  const sig = computePaymentSignature(orderId, paymentId, secret);
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: sig,
      secretOverride: secret,
    }),
    true,
  );

  // Tampered payment ID must fail
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: 'pay_test_tampered',
      razorpaySignature: sig,
      secretOverride: secret,
    }),
    false,
  );

  // Forged signature must fail
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: '0'.repeat(64),
      secretOverride: secret,
    }),
    false,
  );
});

test('Razorpay webhook signature verification validates raw body HMAC', () => {
  const webhookSecret = 'whsec_test_999';
  const payload = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_1', order_id: 'ord_1', status: 'captured' } } },
  });
  const sig = computeWebhookSignature(payload, webhookSecret);

  assert.equal(verifyRazorpayWebhookSignature(payload, sig, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(payload + ' ', sig, webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(payload, '', webhookSecret), false);
});

test('canReuseOpenRazorpayOrder rejects stale sandbox orders when live/test Razorpay is configured and rejects amount/mode mismatches', () => {
  // Valid sandbox reuse
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_test_123456',
      existingAmountPaise: 99900,
      existingCurrency: 'INR',
      existingMode: 'test',
      expectedAmountPaise: 99900,
      expectedCurrency: 'INR',
      gatewayMode: 'sandbox',
    }),
    true,
  );

  // Stale sandbox order must NOT be reused once live keys are added
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_test_123456',
      existingAmountPaise: 99900,
      existingCurrency: 'INR',
      existingMode: 'test',
      expectedAmountPaise: 99900,
      expectedCurrency: 'INR',
      gatewayMode: 'live',
    }),
    false,
  );

  // Stale sandbox order must NOT be reused once real test keys are added
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_test_123456',
      existingAmountPaise: 99900,
      existingCurrency: 'INR',
      existingMode: 'test',
      expectedAmountPaise: 99900,
      expectedCurrency: 'INR',
      gatewayMode: 'test',
    }),
    false,
  );

  // Real test order must NOT be reused when switched to live mode
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_Q1234RealTest',
      existingAmountPaise: 99900,
      existingCurrency: 'INR',
      existingMode: 'test',
      expectedAmountPaise: 99900,
      expectedCurrency: 'INR',
      gatewayMode: 'live',
    }),
    false,
  );

  // Amount mismatch must create a fresh Razorpay order
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_Q1234RealLive',
      existingAmountPaise: 99900,
      existingCurrency: 'INR',
      existingMode: 'live',
      expectedAmountPaise: 149900,
      expectedCurrency: 'INR',
      gatewayMode: 'live',
    }),
    false,
  );

  // Matching live order is reusable
  assert.equal(
    canReuseOpenRazorpayOrder({
      existingOrderId: 'order_Q1234RealLive',
      existingAmountPaise: 149900,
      existingCurrency: 'INR',
      existingMode: 'live',
      expectedAmountPaise: 149900,
      expectedCurrency: 'INR',
      gatewayMode: 'live',
    }),
    true,
  );
});

test('deriveRazorpayWebhookEventId safely handles header IDs, order.paid payloads, and malformed payloads', () => {
  assert.equal(
    deriveRazorpayWebhookEventId('evt_abc_123', { event: 'payment.captured' }),
    'evt_abc_123',
  );
  assert.equal(
    deriveRazorpayWebhookEventId(undefined, {
      event: 'order.paid',
      payload: { order: { entity: { id: 'order_Live99' } } },
    }),
    'order_Live99_order.paid',
  );
  assert.equal(
    deriveRazorpayWebhookEventId(undefined, {}),
    '',
  );
});

test('verifyRazorpayWebhookSignature rejects webhooks signed with KEY_SECRET when RAZORPAY_WEBHOOK_SECRET is unset in real mode', () => {
  const prevId = process.env.RAZORPAY_KEY_ID;
  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  const prevWh = process.env.RAZORPAY_WEBHOOK_SECRET;

  try {
    process.env.RAZORPAY_KEY_ID = 'rzp_live_1234567890abcd';
    process.env.RAZORPAY_KEY_SECRET = 'live_key_secret_only';
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const payload = JSON.stringify({ event: 'payment.captured' });
    const forgedUsingKeySecret = computeWebhookSignature(payload, 'live_key_secret_only');
    assert.equal(verifyRazorpayWebhookSignature(payload, forgedUsingKeySecret), false);
  } finally {
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    if (prevWh === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevWh;
  }
});
