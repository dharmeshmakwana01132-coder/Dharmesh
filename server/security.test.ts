import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createCsrfToken,
  createOrderDownloadTicket,
  isUnproxiedLoopbackRequest,
  resolveSafeAppBaseUrl,
  verifyCsrfToken,
  verifyOrderDownloadTicket,
  verifySameOriginAndCsrf,
} from './security';
import { extractSessionToken } from './middleware/authMiddleware';
import { sanitizeExternalHttpsUrl, sanitizeUpiUri } from '../src/shared/urlSafety';

function makeMockRes() {
  const res: { statusCode: number; body: any; status: (c: number) => any; json: (b: any) => any } = {
    statusCode: 200,
    body: null,
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    json(b: any) {
      res.body = b;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; body: any };
}

test('session signing secret is isolated from RAZORPAY_KEY_SECRET', () => {
  const prevSess = process.env.SESSION_SECRET;
  const prevRzp = process.env.RAZORPAY_KEY_SECRET;
  try {
    process.env.SESSION_SECRET = 'isolated-session-secret-01';
    process.env.RAZORPAY_KEY_SECRET = 'rzp-secret-alpha';
    const csrf = createCsrfToken('pm-csrf');
    const ticket = createOrderDownloadTicket({ orderId: 11, userId: 22, deliveryId: 33 });

    // Mutating RAZORPAY_KEY_SECRET must never invalidate session/ticket signatures
    process.env.RAZORPAY_KEY_SECRET = 'rzp-secret-beta';
    assert.equal(verifyCsrfToken(csrf, 'pm-csrf'), true);
    assert.equal(verifyOrderDownloadTicket(ticket.ticket, 11).valid, true);
  } finally {
    if (prevSess === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSess;
    if (prevRzp === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevRzp;
  }
});

test('verifySameOriginAndCsrf rejects empty Bearer bypass and multi-proxy origin mismatches', () => {
  let nextCalled = false;
  const emptyBearerReq = {
    path: '/orders',
    method: 'POST',
    headers: {
      authorization: 'Bearer   ',
      'x-requested-with': 'ProjectMarketSPA',
      host: 'localhost:3000',
    },
    cookies: {},
  } as unknown as Request;
  const res1 = makeMockRes();
  verifySameOriginAndCsrf(emptyBearerReq, res1, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res1.statusCode, 403);

  const mismatchOriginReq = {
    path: '/orders',
    method: 'POST',
    headers: {
      origin: 'https://evil.example.com',
      'x-forwarded-host': 'projectmarket.example.com, internal.proxy',
      authorization: 'Bearer valid-session-token',
      'x-requested-with': 'ProjectMarketSPA',
    },
    cookies: {},
  } as unknown as Request;
  const res2 = makeMockRes();
  verifySameOriginAndCsrf(mismatchOriginReq, res2, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res2.statusCode, 403);

  const validBearerReq = {
    path: '/orders',
    method: 'POST',
    headers: {
      origin: 'https://projectmarket.example.com',
      'x-forwarded-host': 'projectmarket.example.com, internal.proxy',
      authorization: 'Bearer real-session-token-123',
      'x-requested-with': 'ProjectMarketSPA',
    },
    cookies: {},
  } as unknown as Request;
  const res3 = makeMockRes();
  verifySameOriginAndCsrf(validBearerReq, res3, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test('extractSessionToken does not fall back to session cookie when empty Bearer header is supplied', () => {
  const req = {
    headers: { authorization: 'Bearer ' },
    cookies: { pm_session: 'cookie-session-token' },
  } as unknown as Request;
  assert.equal(extractSessionToken(req), null);
});

test('resolveSafeAppBaseUrl rejects MY_APP_URL placeholder and invalid host headers', () => {
  const prevAppUrl = process.env.APP_URL;
  try {
    process.env.APP_URL = 'MY_APP_URL';
    const validReq = {
      protocol: 'http',
      headers: {
        'x-forwarded-proto': 'https, http',
        'x-forwarded-host': 'app.projectmarket.test, hop2',
      },
    } as unknown as Request;
    assert.equal(resolveSafeAppBaseUrl(validReq), 'https://app.projectmarket.test');

    const badHostReq = {
      protocol: 'http',
      headers: {
        host: 'evil.com/path?x=1',
      },
    } as unknown as Request;
    assert.throws(() => resolveSafeAppBaseUrl(badHostReq));
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('isUnproxiedLoopbackRequest returns false for proxied requests', () => {
  const localReq = {
    ip: '127.0.0.1',
    hostname: 'localhost',
    headers: {},
  } as unknown as Request;
  assert.equal(isUnproxiedLoopbackRequest(localReq), true);

  const proxiedReq = {
    ip: '127.0.0.1',
    hostname: 'localhost',
    headers: { 'x-forwarded-for': '203.0.113.5' },
  } as unknown as Request;
  assert.equal(isUnproxiedLoopbackRequest(proxiedReq), false);
});

test('sanitizeExternalHttpsUrl and sanitizeUpiUri block unsafe schemes and lookalike domains', () => {
  assert.equal(
    sanitizeExternalHttpsUrl('https://checkout.razorpay.com/v1/checkout.js', ['razorpay.com']),
    'https://checkout.razorpay.com/v1/checkout.js',
  );
  assert.equal(sanitizeExternalHttpsUrl('javascript:alert(1)', ['razorpay.com']), '');
  assert.equal(sanitizeExternalHttpsUrl('http://checkout.razorpay.com/v1', ['razorpay.com']), '');
  assert.equal(sanitizeExternalHttpsUrl('https://razorpay.com.attacker.test/', ['razorpay.com']), '');
  assert.equal(sanitizeExternalHttpsUrl('https://user:pass@checkout.razorpay.com/', ['razorpay.com']), '');

  assert.equal(sanitizeUpiUri('upi://pay?pa=merchant@okaxis&am=999.00'), 'upi://pay?pa=merchant@okaxis&am=999.00');
  assert.equal(sanitizeUpiUri('javascript:alert(1)'), '');
});

test('verifySameOriginAndCsrf blocks cross-origin GET requests when attacker Origin header is supplied', () => {
  let nextCalled = false;
  const crossOriginGet = {
    path: '/orders/track',
    method: 'GET',
    headers: {
      origin: 'https://attacker.example.com',
      host: 'projectmarket.example.com',
    },
    cookies: {},
  } as unknown as Request;
  const res = makeMockRes();
  verifySameOriginAndCsrf(crossOriginGet, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('validatePasswordStrength enforces strong password policies and rejects common/trivial passwords', async () => {
  const { validatePasswordStrength } = await import('./security');
  assert.equal(validatePasswordStrength('short1').valid, false);
  assert.equal(validatePasswordStrength('password123').valid, false);
  assert.equal(validatePasswordStrength('aaaaaaaa1').valid, false);
  assert.equal(validatePasswordStrength('abcdefgh').valid, false);
  assert.equal(validatePasswordStrength('        1').valid, false);
  assert.equal(validatePasswordStrength('SecurePass!2026').valid, true);
  assert.equal(validatePasswordStrength('correct horse battery staple').valid, true);
});

test('sanitizeErrorForLog redacts bearer tokens and credential key-value substrings', async () => {
  const { sanitizeErrorForLog } = await import('./security');
  const msg = sanitizeErrorForLog(
    new Error('Auth failed with Bearer abc123.def456 and client_secret=super_secret_xyz'),
  );
  assert.doesNotMatch(msg, /abc123/);
  assert.doesNotMatch(msg, /super_secret_xyz/);
  assert.match(msg, /\[REDACTED\]/);
});

test('requireAuth and requireAdmin block unauthenticated, customer, and non-owner admin escalation attempts', async () => {
  const { requireAuth, requireAdmin } = await import('./middleware/authMiddleware');
  let nextCalled = false;

  const anonReq = { originalUrl: '/api/admin/stats', headers: {} } as unknown as Request;
  const resAnon = makeMockRes();
  requireAuth(anonReq, resAnon, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(resAnon.statusCode, 401);

  const customerReq = {
    originalUrl: '/api/admin/stats',
    headers: {},
    authUser: { id: 2, email: 'customer@example.com', role: 'customer', full_name: 'Cust', is_active: 1 },
  } as unknown as Request;
  const resCust = makeMockRes();
  requireAdmin(customerReq, resCust, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(resCust.statusCode, 403);

  // Even if role somehow says admin, non-owner email MUST be blocked
  const forgedAdminReq = {
    originalUrl: '/api/admin/stats',
    headers: {},
    authUser: { id: 3, email: 'rogue@example.com', role: 'admin', full_name: 'Rogue', is_active: 1 },
  } as unknown as Request;
  const resForged = makeMockRes();
  requireAdmin(forgedAdminReq, resForged, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(resForged.statusCode, 403);

  const ownerReq = {
    originalUrl: '/api/admin/stats',
    headers: {},
    authUser: { id: 1, email: 'sam266800@gmail.com', role: 'admin', full_name: 'Owner', is_active: 1 },
  } as unknown as Request;
  const resOwner = makeMockRes();
  requireAdmin(ownerReq, resOwner, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test('Razorpay payment and webhook HMAC signatures reject forged or tampered payloads', async () => {
  const { computePaymentSignature, verifyRazorpayPaymentSignature, computeWebhookSignature, verifyRazorpayWebhookSignature } =
    await import('./razorpay');

  const sig = computePaymentSignature('order_1', 'pay_1', 'secret_key');
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: 'order_1',
      razorpayPaymentId: 'pay_1',
      razorpaySignature: sig,
      secretOverride: 'secret_key',
    }),
    true,
  );
  assert.equal(
    verifyRazorpayPaymentSignature({
      razorpayOrderId: 'order_1',
      razorpayPaymentId: 'pay_tampered',
      razorpaySignature: sig,
      secretOverride: 'secret_key',
    }),
    false,
  );

  const whPayload = '{"event":"payment.captured"}';
  const whSig = computeWebhookSignature(whPayload, 'wh_secret');
  assert.equal(verifyRazorpayWebhookSignature(whPayload, whSig, 'wh_secret'), true);
  assert.equal(verifyRazorpayWebhookSignature('{"event":"tampered"}', whSig, 'wh_secret'), false);
});

test('resolvePrivateFilePath prevents directory traversal and missing file leakage', async () => {
  const { resolvePrivateFilePath } = await import('./storage');
  assert.throws(() => resolvePrivateFilePath('deliverables', '../../etc/passwd'));
  assert.throws(() => resolvePrivateFilePath('attachments', '..\\..\\package.json'));
});

test('Razorpay configuration status detects sandbox, test, and live modes without exposing secrets', async () => {
  const {
    getRazorpayMode,
    isRazorpayWebhookConfigured,
    isRealRazorpayConfigured,
    testRazorpayConnection,
  } = await import('./razorpay');

  const prevId = process.env.RAZORPAY_KEY_ID;
  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  const prevWh = process.env.RAZORPAY_WEBHOOK_SECRET;

  try {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    assert.equal(isRealRazorpayConfigured(), false);
    assert.equal(isRazorpayWebhookConfigured(), false);
    assert.equal(getRazorpayMode(), 'sandbox');

    const sandboxStatus = await testRazorpayConnection();
    assert.equal(sandboxStatus.configured, false);
    assert.equal(sandboxStatus.connected, false);
    assert.equal(sandboxStatus.mode, 'sandbox');

    process.env.RAZORPAY_KEY_ID = 'rzp_test_1234567890abcd';
    process.env.RAZORPAY_KEY_SECRET = 'secret_test_value';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'wh_secret_value';

    assert.equal(isRealRazorpayConfigured(), true);
    assert.equal(isRazorpayWebhookConfigured(), true);
    assert.equal(getRazorpayMode(), 'test');

    process.env.RAZORPAY_KEY_ID = 'rzp_live_1234567890abcd';
    assert.equal(getRazorpayMode(), 'live');
  } finally {
    if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = prevId;
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
    if (prevWh === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevWh;
  }
});
