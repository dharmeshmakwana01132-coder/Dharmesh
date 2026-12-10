import crypto from 'node:crypto';
import Razorpay from 'razorpay';

// Server-side test sandbox secret used strictly when RAZORPAY_KEY_SECRET is unset in dev/preview
const SANDBOX_TEST_SECRET = crypto.randomBytes(32).toString('hex');
const SANDBOX_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

export interface RazorpayConfigStatus {
  mode: 'sandbox' | 'test' | 'live';
  keyId: string;
}

export function isRealRazorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

export function isRazorpayWebhookConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_WEBHOOK_SECRET?.trim());
}

export function getRazorpayMode(): 'sandbox' | 'test' | 'live' {
  if (!isRealRazorpayConfigured()) return 'sandbox';
  const keyId = process.env.RAZORPAY_KEY_ID!.trim();
  return keyId.startsWith('rzp_live_') ? 'live' : 'test';
}

export function getRazorpayPublicKeyId(): string {
  return process.env.RAZORPAY_KEY_ID?.trim() || 'rzp_test_projectmarket_sandbox';
}

function getPaymentVerificationSecret(): string {
  return process.env.RAZORPAY_KEY_SECRET?.trim() || SANDBOX_TEST_SECRET;
}

function getWebhookSecret(): string {
  const configuredWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (configuredWebhookSecret) return configuredWebhookSecret;
  if (isRealRazorpayConfigured()) {
    return '';
  }
  return SANDBOX_WEBHOOK_SECRET;
}

export function canReuseOpenRazorpayOrder(params: {
  existingOrderId: string;
  existingAmountPaise: number;
  existingCurrency: string;
  existingMode: 'test' | 'live';
  expectedAmountPaise: number;
  expectedCurrency: string;
  gatewayMode: 'sandbox' | 'test' | 'live';
}): boolean {
  if (!params.existingOrderId) return false;
  if (Number(params.existingAmountPaise) !== Number(params.expectedAmountPaise)) return false;
  if (
    String(params.existingCurrency || 'INR').toUpperCase() !==
    String(params.expectedCurrency || 'INR').toUpperCase()
  ) {
    return false;
  }

  const isSandboxOrderId = params.existingOrderId.startsWith('order_test_');
  if (params.gatewayMode === 'sandbox') {
    return isSandboxOrderId && params.existingMode === 'test';
  }
  if (isSandboxOrderId) {
    return false;
  }
  return params.existingMode === params.gatewayMode;
}

export function deriveRazorpayWebhookEventId(
  headerEventId: unknown,
  payload: any,
): string {
  const fromHeader = typeof headerEventId === 'string' ? headerEventId.trim() : '';
  if (fromHeader) return fromHeader;

  const eventName = typeof payload?.event === 'string' ? payload.event.trim() : '';
  const entityId =
    payload?.payload?.payment?.entity?.id ||
    payload?.payload?.refund?.entity?.id ||
    payload?.payload?.order?.entity?.id ||
    '';

  if (typeof entityId === 'string' && entityId.trim() && eventName) {
    return `${entityId.trim()}_${eventName}`;
  }
  return '';
}

export async function testRazorpayConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  mode: 'sandbox' | 'test' | 'live';
  webhookConfigured: boolean;
  keyIdPreview: string;
  message: string;
}> {
  const webhookConfigured = isRazorpayWebhookConfigured();
  const mode = getRazorpayMode();

  if (!isRealRazorpayConfigured()) {
    return {
      configured: false,
      connected: false,
      mode: 'sandbox',
      webhookConfigured,
      keyIdPreview: '',
      message:
        'RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not set in server environment secrets. Local Razorpay Test Sandbox is active.',
    };
  }

  const keyId = process.env.RAZORPAY_KEY_ID!.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET!.trim();
  const keyIdPreview =
    keyId.length > 12 ? `${keyId.slice(0, 10)}...${keyId.slice(-4)}` : keyId;

  try {
    const client = new Razorpay({ key_id: keyId, key_secret: keySecret });
    await client.orders.all({ count: 1 });
    return {
      configured: true,
      connected: true,
      mode,
      webhookConfigured,
      keyIdPreview,
      message: `Connected to Razorpay ${mode.toUpperCase()} API (${keyIdPreview}). Auto-capture checkout & server signature verification are active.`,
    };
  } catch (err: any) {
    const rawMsg =
      err?.error?.description ||
      err?.message ||
      'Unable to authenticate with Razorpay API.';
    return {
      configured: true,
      connected: false,
      mode,
      webhookConfigured,
      keyIdPreview,
      message: String(rawMsg).slice(0, 240),
    };
  }
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  currency: string;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string; mode: 'test' | 'live'; isSandbox: boolean }> {
  if (isRealRazorpayConfigured()) {
    const keyId = process.env.RAZORPAY_KEY_ID!.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET!.trim();
    const client = new Razorpay({ key_id: keyId, key_secret: keySecret });

    const safeNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(params.notes || {})) {
      safeNotes[k] = String(v || '').slice(0, 250);
    }

    const order = await client.orders.create({
      amount: params.amountPaise,
      currency: params.currency,
      receipt: params.receipt.slice(0, 40),
      notes: safeNotes,
      payment: {
        capture: 'automatic',
        capture_options: {
          automatic_expiry_period: 12,
          manual_expiry_period: 7200,
          refund_speed: 'optimum',
        },
      },
    });
    const mode = keyId.startsWith('rzp_live_') ? 'live' : 'test';
    return {
      id: order.id,
      amount: Number(order.amount),
      currency: order.currency,
      mode,
      isSandbox: false,
    };
  }

  // Local Test Mode: create deterministic-prefix Razorpay order id verified with server HMAC
  const sandboxOrderId = `order_test_${crypto.randomBytes(8).toString('hex')}`;
  return {
    id: sandboxOrderId,
    amount: params.amountPaise,
    currency: params.currency,
    mode: 'test',
    isSandbox: true,
  };
}

export async function verifyAndCaptureRazorpayPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  expectedAmountPaise: number;
  expectedCurrency: string;
}): Promise<{
  verified: boolean;
  captured: boolean;
  status: string;
  method: string;
}> {
  if (!isRealRazorpayConfigured()) {
    return {
      verified: true,
      captured: true,
      status: 'captured',
      method: 'sandbox',
    };
  }

  const keyId = process.env.RAZORPAY_KEY_ID!.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET!.trim();
  const client = new Razorpay({ key_id: keyId, key_secret: keySecret });

  let payment = await client.payments.fetch(params.razorpayPaymentId);

  if (payment.order_id && payment.order_id !== params.razorpayOrderId) {
    throw new Error('Razorpay payment does not match the expected order ID.');
  }

  if (
    Number(payment.amount) !== Number(params.expectedAmountPaise) ||
    String(payment.currency || '').toUpperCase() !==
      String(params.expectedCurrency || 'INR').toUpperCase()
  ) {
    throw new Error('Razorpay payment amount or currency does not match order total.');
  }

  if (payment.status === 'authorized') {
    payment = await client.payments.capture(
      params.razorpayPaymentId,
      params.expectedAmountPaise,
      params.expectedCurrency || 'INR',
    );
  }

  if (payment.status !== 'captured' && !payment.captured) {
    throw new Error(
      `Razorpay payment is in "${payment.status}" status and has not been captured.`,
    );
  }

  return {
    verified: true,
    captured: true,
    status: payment.status,
    method: payment.method || 'razorpay',
  };
}

export function computePaymentSignature(razorpayOrderId: string, razorpayPaymentId: string, secretOverride?: string): string {
  const secret = secretOverride || getPaymentVerificationSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
}

export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  secretOverride?: string;
}): boolean {
  const expected = computePaymentSignature(
    params.razorpayOrderId,
    params.razorpayPaymentId,
    params.secretOverride,
  );
  const sigBuf = Buffer.from(params.razorpaySignature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function computeWebhookSignature(rawBody: Buffer | string, secretOverride?: string): string {
  const secret = secretOverride || getWebhookSecret();
  if (!secret) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured.');
  }
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string,
  secretOverride?: string,
): boolean {
  if (!signature) return false;
  const secret = secretOverride || getWebhookSecret();
  if (!secret) return false;
  const expected = computeWebhookSignature(rawBody, secret);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Generates an authenticated test payment payload ONLY for local sandbox mode
 * when real RAZORPAY_KEY_ID/SECRET are not configured.
 */
export function generateSandboxPaymentCredentials(razorpayOrderId: string): {
  razorpay_payment_id: string;
  razorpay_signature: string;
} {
  if (isRealRazorpayConfigured()) {
    throw new Error('Sandbox payment generation is disabled when Razorpay API keys are configured.');
  }
  const paymentId = `pay_test_${crypto.randomBytes(8).toString('hex')}`;
  const signature = computePaymentSignature(razorpayOrderId, paymentId);
  return {
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  };
}
