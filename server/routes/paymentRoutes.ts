import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { canTransitionOrderStatus, type OrderStatus } from '../../src/shared/orderLogic';
import {
  buildUpiIntentUri,
  formatInrExactDecimals,
  isValidUpiId,
  isValidUpiUtr,
  normalizeUpiUtr,
} from '../../src/shared/paymentLogic';
import { recordSecurityAuditEvent } from '../auditLog';
import { getDb } from '../db';
import { requireAuth } from '../middleware/authMiddleware';
import { emitAdminPaymentSubmitted, emitOrderStatusChange } from '../realtimeEvents';
import {
  canReuseOpenRazorpayOrder,
  createRazorpayOrder,
  deriveRazorpayWebhookEventId,
  generateSandboxPaymentCredentials,
  getRazorpayMode,
  getRazorpayPublicKeyId,
  isRazorpayWebhookConfigured,
  isRealRazorpayConfigured,
  verifyAndCaptureRazorpayPayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../razorpay';

export const paymentRouter = Router();

export interface OwnerPaymentConfig {
  upiId: string;
  upiPayeeName: string;
  upiConfigured: boolean;
  razorpayConfigured: boolean;
  razorpayKeyIdConfigured: boolean;
  razorpaySecretConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayMode: 'sandbox' | 'test' | 'live';
  razorpayKeyId: string;
}

export function getOwnerPaymentConfig(): OwnerPaymentConfig {
  const db = getDb();
  const row = db
    .prepare('SELECT upi_id, upi_payee_name FROM owner_integrations WHERE id = 1')
    .get() as
    | {
        upi_id?: string;
        upi_payee_name?: string;
      }
    | undefined;

  const upiId = (row?.upi_id || process.env.OWNER_UPI_ID || '').trim();
  const upiPayeeName = (row?.upi_payee_name || process.env.OWNER_UPI_NAME || 'Project Market').trim() || 'Project Market';
  const razorpayConfigured = isRealRazorpayConfigured();

  return {
    upiId,
    upiPayeeName,
    upiConfigured: isValidUpiId(upiId),
    razorpayConfigured,
    razorpayKeyIdConfigured: Boolean(process.env.RAZORPAY_KEY_ID?.trim()),
    razorpaySecretConfigured: Boolean(process.env.RAZORPAY_KEY_SECRET?.trim()),
    razorpayWebhookConfigured: isRazorpayWebhookConfigured(),
    razorpayMode: getRazorpayMode(),
    razorpayKeyId: razorpayConfigured ? getRazorpayPublicKeyId() : '',
  };
}

export type CustomerPaymentConfig = Omit<
  OwnerPaymentConfig,
  | 'razorpayKeyIdConfigured'
  | 'razorpaySecretConfigured'
  | 'razorpayWebhookConfigured'
>;

export function getCustomerPaymentConfig(): CustomerPaymentConfig {
  const {
    razorpayKeyIdConfigured: _rk,
    razorpaySecretConfigured: _rs,
    razorpayWebhookConfigured: _rw,
    ...customerConfig
  } = getOwnerPaymentConfig();
  return customerConfig;
}

paymentRouter.get('/config', requireAuth, (_req, res) => {
  res.json({ config: getCustomerPaymentConfig() });
});

const createPaymentSchema = z.object({
  orderId: z.coerce.number().int().positive(),
});
/* -------------------------------------------------------------------------- */
/* Any-UPI-App Intent (GPay / PhonePe / Paytm / BHIM) + UTR Verification      */
/* -------------------------------------------------------------------------- */

paymentRouter.post('/upi/create-intent', requireAuth, (req, res) => {
  const parsed = createPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const db = getDb();
  const order = db
    .prepare('SELECT id, order_number, user_id, status, amount_paise, product_snapshot_title FROM orders WHERE id = ?')
    .get(parsed.data.orderId) as
    | {
        id: number;
        order_number: string;
        user_id: number;
        status: OrderStatus;
        amount_paise: number;
        product_snapshot_title: string;
      }
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.user_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  if (order.status !== 'PENDING_PAYMENT') {
    res.status(400).json({
      error:
        order.status === 'APPLIED'
          ? 'Payment is locked until the storefront owner approves your application as eligible.'
          : order.status === 'ELIGIBILITY_REJECTED'
            ? 'This application was marked not eligible. Payment cannot be processed.'
            : `Order is already in ${order.status} status.`,
    });
    return;
  }

  const cfg = getOwnerPaymentConfig();
  if (!cfg.upiConfigured) {
    res.status(400).json({
      error:
        'Storefront UPI ID is not configured yet. Please pay via Razorpay or ask the store owner to add their UPI ID in Owner Console → Payments & Webhooks.',
    });
    return;
  }

  const upiUri = buildUpiIntentUri({
    upiId: cfg.upiId,
    payeeName: cfg.upiPayeeName,
    amountPaise: order.amount_paise,
    orderNumber: order.order_number,
    note: `${order.product_snapshot_title} (${order.order_number})`,
  });

  // Reuse existing open UPI payment attempt or create a fresh one
  let existingUpi = db
    .prepare(
      "SELECT id, razorpay_order_id, status, upi_utr FROM payments WHERE order_id = ? AND gateway = 'upi' AND status IN ('created', 'pending_verification') ORDER BY id DESC LIMIT 1",
    )
    .get(order.id) as
    | { id: number; razorpay_order_id: string; status: string; upi_utr: string }
    | undefined;

  if (!existingUpi) {
    const paymentRef = `UPI-${order.order_number}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    db.prepare(
      `INSERT INTO payments (
         order_id, user_id, gateway, payment_method, razorpay_order_id,
         amount_paise, currency, status, mode
       ) VALUES (?, ?, 'upi', 'upi', ?, ?, 'INR', 'created', 'live')`,
    ).run(order.id, req.authUser!.id, paymentRef, order.amount_paise);

    existingUpi = {
      id: 0,
      razorpay_order_id: paymentRef,
      status: 'created',
      upi_utr: '',
    };
  }

  res.json({
    paymentRefId: existingUpi.razorpay_order_id,
    paymentStatus: existingUpi.status,
    submittedUtr: existingUpi.upi_utr,
    upiId: cfg.upiId,
    payeeName: cfg.upiPayeeName,
    upiUri,
    amountInrFormatted: formatInrExactDecimals(order.amount_paise),
    amountPaise: order.amount_paise,
    orderNumber: order.order_number,
  });
});

const submitUpiUtrSchema = z.object({
  orderId: z.coerce.number().int().positive(),
  paymentRefId: z.string().trim().min(4).max(120),
  utr: z.string().trim().min(10).max(28),
  payerUpiId: z.string().trim().max(100).optional().default(''),
});

paymentRouter.post('/upi/submit-utr', requireAuth, (req, res) => {
  const parsed = submitUpiUtrSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid 12-digit UPI UTR / Reference number.' });
    return;
  }

  const normalizedUtr = normalizeUpiUtr(parsed.data.utr);
  if (!isValidUpiUtr(normalizedUtr)) {
    res.status(400).json({
      error: 'UPI Reference / UTR must be 10–24 alphanumeric characters (e.g. 412345678901).',
    });
    return;
  }

  const payerUpiId = parsed.data.payerUpiId.trim();
  if (payerUpiId && !isValidUpiId(payerUpiId)) {
    res.status(400).json({ error: 'If provided, your UPI ID must look like name@bank.' });
    return;
  }

  const db = getDb();
  const payment = db
    .prepare(
      `SELECT p.id, p.order_id, p.status, o.status as order_status, o.order_number
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE p.order_id = ? AND p.razorpay_order_id = ? AND p.user_id = ? AND p.gateway = 'upi'`,
    )
    .get(parsed.data.orderId, parsed.data.paymentRefId, req.authUser!.id) as
    | {
        id: number;
        order_id: number;
        status: string;
        order_status: OrderStatus;
        order_number: string;
      }
    | undefined;

  if (!payment) {
    res.status(404).json({ error: 'UPI payment session not found.' });
    return;
  }

  if (payment.order_status !== 'PENDING_PAYMENT') {
    res.status(400).json({
      error:
        payment.order_status === 'APPLIED'
          ? 'Payment is locked until the storefront owner approves your application as eligible.'
          : payment.order_status === 'ELIGIBILITY_REJECTED'
            ? 'This application was marked not eligible. Payment cannot be processed.'
            : `Order is already in ${payment.order_status} status.`,
    });
    return;
  }

  // Prevent reusing the same UTR across different orders
  const duplicateUtr = db
    .prepare(
      "SELECT id FROM payments WHERE upi_utr = ? AND id != ? AND status IN ('pending_verification', 'captured')",
    )
    .get(normalizedUtr, payment.id);
  if (duplicateUtr) {
    res.status(409).json({
      error: 'This UPI UTR reference number has already been submitted for another order.',
    });
    return;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE payments
       SET upi_utr = ?,
           payer_upi_id = ?,
           razorpay_payment_id = ?,
           status = 'pending_verification',
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(normalizedUtr, payerUpiId, normalizedUtr, payment.id);

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, 'PENDING_PAYMENT', 'PENDING_PAYMENT', ?, ?)`,
    ).run(
      payment.order_id,
      req.authUser!.id,
      `Customer submitted UPI UTR ${normalizedUtr}${payerUpiId ? ` from ${payerUpiId}` : ''}. Awaiting owner confirmation.`,
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const upiMeta = db
    .prepare(
      `SELECT o.order_number, o.user_id, o.product_snapshot_title, o.amount_paise, r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(payment.order_id) as any;
  if (upiMeta) {
    emitAdminPaymentSubmitted({
      orderId: payment.order_id,
      orderNumber: upiMeta.order_number,
      userId: upiMeta.user_id,
      customerName: upiMeta.cname || req.authUser!.full_name,
      customerEmail: upiMeta.cemail || req.authUser!.email,
      serviceTitle: upiMeta.product_snapshot_title,
      projectTitle: upiMeta.project_title || upiMeta.product_snapshot_title,
      amountPaise: upiMeta.amount_paise,
      status: 'PENDING_PAYMENT',
      gatewayLabel: `UPI UTR ${normalizedUtr}`,
    });
  }

  res.json({
    submitted: true,
    status: 'pending_verification',
    utr: normalizedUtr,
    message: `UPI reference ${normalizedUtr} submitted. Your order will move to Paid & Production as soon as the store owner verifies receipt.`,
  });
});

/* -------------------------------------------------------------------------- */
/* Razorpay INR Payment Gateway Routes                                        */
/* -------------------------------------------------------------------------- */

paymentRouter.post('/create-order', requireAuth, async (req, res, next) => {
  try {
    const parsed = createPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }

    const db = getDb();
    const order = db
      .prepare('SELECT id, order_number, user_id, status, currency, amount_paise, product_snapshot_title FROM orders WHERE id = ?')
      .get(parsed.data.orderId) as
      | {
          id: number;
          order_number: string;
          user_id: number;
          status: OrderStatus;
          currency: string;
          amount_paise: number;
          product_snapshot_title: string;
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.user_id !== req.authUser!.id) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    if (order.status !== 'PENDING_PAYMENT') {
      res.status(400).json({
        error:
          order.status === 'APPLIED'
            ? 'Payment is locked until the storefront owner approves your application as eligible.'
            : order.status === 'ELIGIBILITY_REJECTED'
              ? 'This application was marked not eligible. Payment cannot be processed.'
              : `Order is already in ${order.status} status.`,
      });
      return;
    }

    const gatewayMode = getRazorpayMode();
    const customerProfile = db
      .prepare('SELECT phone FROM customer_profiles WHERE user_id = ?')
      .get(req.authUser!.id) as { phone?: string } | undefined;
    const customerPhone = (customerProfile?.phone || '').trim();

    const existingPayment = db
      .prepare("SELECT * FROM payments WHERE order_id = ? AND gateway = 'razorpay' AND status = 'created' ORDER BY id DESC LIMIT 1")
      .get(order.id) as
      | {
          id: number;
          razorpay_order_id: string;
          amount_paise: number;
          currency: string;
          mode: 'test' | 'live';
        }
      | undefined;

    if (
      existingPayment &&
      canReuseOpenRazorpayOrder({
        existingOrderId: existingPayment.razorpay_order_id,
        existingAmountPaise: existingPayment.amount_paise,
        existingCurrency: existingPayment.currency,
        existingMode: existingPayment.mode,
        expectedAmountPaise: order.amount_paise,
        expectedCurrency: order.currency,
        gatewayMode,
      })
    ) {
      res.json({
        razorpayOrderId: existingPayment.razorpay_order_id,
        amountPaise: existingPayment.amount_paise,
        currency: existingPayment.currency,
        keyId: getRazorpayPublicKeyId(),
        mode: existingPayment.mode,
        isSandbox: !isRealRazorpayConfigured(),
        orderNumber: order.order_number,
        customer: {
          name: req.authUser!.full_name,
          email: req.authUser!.email,
          phone: customerPhone,
        },
      });
      return;
    }

    if (existingPayment) {
      db.prepare(
        `UPDATE payments
         SET status = 'failed',
             verification_notes = 'Superseded by updated Razorpay session.',
             updated_at = datetime('now')
         WHERE order_id = ? AND gateway = 'razorpay' AND status = 'created'`,
      ).run(order.id);
    }

    const rpOrder = await createRazorpayOrder({
      amountPaise: order.amount_paise,
      currency: order.currency,
      receipt: order.order_number,
      notes: {
        order_id: String(order.id),
        order_number: order.order_number,
        service: order.product_snapshot_title,
      },
    });

    db.prepare(
      `INSERT INTO payments (order_id, user_id, gateway, payment_method, razorpay_order_id, amount_paise, currency, status, mode)
       VALUES (?, ?, 'razorpay', 'razorpay', ?, ?, ?, 'created', ?)`,
    ).run(order.id, req.authUser!.id, rpOrder.id, rpOrder.amount, rpOrder.currency, rpOrder.mode);

    res.json({
      razorpayOrderId: rpOrder.id,
      amountPaise: rpOrder.amount,
      currency: rpOrder.currency,
      keyId: getRazorpayPublicKeyId(),
      mode: rpOrder.mode,
      isSandbox: rpOrder.isSandbox,
      orderNumber: order.order_number,
      customer: {
        name: req.authUser!.full_name,
        email: req.authUser!.email,
        phone: customerPhone,
      },
    });
  } catch (err) {
    next(err);
  }
});

const sandboxAuthorizeSchema = z.object({
  razorpayOrderId: z.string().trim().min(5),
  outcome: z.enum(['success', 'failed']).default('success'),
});

paymentRouter.post('/sandbox-authorize', requireAuth, (req, res) => {
  if (isRealRazorpayConfigured()) {
    res.status(403).json({ error: 'Sandbox authorization is disabled when live/test Razorpay API keys are configured.' });
    return;
  }

  const parsed = sandboxAuthorizeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sandbox authorization payload.' });
    return;
  }

  const db = getDb();
  const payment = db
    .prepare("SELECT * FROM payments WHERE razorpay_order_id = ? AND user_id = ? AND status = 'created'")
    .get(parsed.data.razorpayOrderId, req.authUser!.id) as { id: number; order_id: number } | undefined;

  if (!payment) {
    res.status(404).json({ error: 'Pending Razorpay test order not found.' });
    return;
  }

  if (parsed.data.outcome === 'failed') {
    db.prepare("UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(payment.id);
    res.status(402).json({ error: 'Simulated payment authorization failed by test user.' });
    return;
  }

  const creds = generateSandboxPaymentCredentials(parsed.data.razorpayOrderId);
  res.json({
    razorpay_order_id: parsed.data.razorpayOrderId,
    razorpay_payment_id: creds.razorpay_payment_id,
    razorpay_signature: creds.razorpay_signature,
  });
});

const verifySchema = z.object({
  orderId: z.coerce.number().int().positive(),
  razorpay_order_id: z.string().trim().min(5),
  razorpay_payment_id: z.string().trim().min(5),
  razorpay_signature: z.string().trim().min(10),
});

paymentRouter.post('/verify', requireAuth, async (req, res, next) => {
  try {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Incomplete Razorpay payment verification payload.' });
      return;
    }

    const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    const db = getDb();

    const payment = db
      .prepare(
        `SELECT p.*, o.status as order_status, o.amount_paise as order_amount_paise, o.currency as order_currency
         FROM payments p
         JOIN orders o ON o.id = p.order_id
         WHERE p.order_id = ? AND p.razorpay_order_id = ? AND p.user_id = ?`,
      )
      .get(orderId, razorpay_order_id, req.authUser!.id) as
      | {
          id: number;
          order_id: number;
          amount_paise: number;
          currency: string;
          status: string;
          order_status: OrderStatus;
          order_amount_paise: number;
          order_currency: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Matching payment order record not found.' });
      return;
    }

    if (payment.status === 'captured' && payment.order_status !== 'PENDING_PAYMENT') {
      res.json({ verified: true, status: payment.order_status, alreadyVerified: true });
      return;
    }

    const isSignatureValid = verifyRazorpayPaymentSignature({
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    });

    if (!isSignatureValid) {
      recordSecurityAuditEvent({
        eventType: 'razorpay_signature_failed',
        severity: 'high',
        req,
        targetType: 'order',
        targetId: orderId,
      });
      res.status(400).json({ error: 'Payment signature verification failed. Order remains unpaid.' });
      return;
    }

    if (payment.amount_paise !== payment.order_amount_paise || payment.currency !== 'INR') {
      res.status(400).json({ error: 'Payment amount or currency mismatch.' });
      return;
    }

    if (!canTransitionOrderStatus(payment.order_status, 'PAID', 'system')) {
      res.status(400).json({ error: `Cannot verify payment from order state ${payment.order_status}.` });
      return;
    }

    let captureResult: { verified: boolean; captured: boolean; status: string; method: string };
    try {
      captureResult = await verifyAndCaptureRazorpayPayment({
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        expectedAmountPaise: payment.amount_paise,
        expectedCurrency: payment.currency,
      });
    } catch (captureErr: any) {
      recordSecurityAuditEvent({
        eventType: 'razorpay_capture_verification_failed',
        severity: 'high',
        req,
        targetType: 'order',
        targetId: orderId,
        details: {
          paymentId: razorpay_payment_id,
          reason: String(captureErr?.message || 'Verification failed').slice(0, 180),
        },
      });
      res.status(400).json({
        error:
          captureErr?.message ||
          'Razorpay payment could not be confirmed as captured. No funds were marked paid.',
      });
      return;
    }

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE payments
         SET razorpay_payment_id = ?,
             razorpay_signature = ?,
             payment_method = ?,
             status = 'captured',
             verification_notes = ?,
             verified_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        razorpay_payment_id,
        razorpay_signature,
        captureResult.method ? `razorpay:${captureResult.method}` : 'razorpay',
        `Captured via Razorpay (${captureResult.method || 'gateway'})`,
        payment.id,
      );

      db.prepare(
        `UPDATE orders
         SET status = 'PAID',
             paid_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ? AND status = 'PENDING_PAYMENT'`,
      ).run(payment.order_id);

      db.prepare(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
         VALUES (?, 'PENDING_PAYMENT', 'PAID', ?, ?)`,
      ).run(
        payment.order_id,
        req.authUser!.id,
        `INR payment captured via Razorpay (${razorpay_payment_id}). Queued for manual specialist fulfilment.`,
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const paidMeta = db
      .prepare(
        `SELECT o.order_number, o.user_id, o.product_snapshot_title, o.amount_paise, r.project_title,
                COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
                COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
         FROM orders o
         JOIN users u ON u.id = o.user_id
         LEFT JOIN order_requirements r ON r.order_id = o.id
         WHERE o.id = ?`,
      )
      .get(payment.order_id) as any;

    if (paidMeta) {
      emitOrderStatusChange({
        orderId: payment.order_id,
        orderNumber: paidMeta.order_number,
        userId: paidMeta.user_id,
        customerName: paidMeta.cname || 'Customer',
        customerEmail: paidMeta.cemail || '',
        serviceTitle: paidMeta.product_snapshot_title,
        projectTitle: paidMeta.project_title || paidMeta.product_snapshot_title,
        amountPaise: paidMeta.amount_paise,
        isFreeEdit: Number(paidMeta.amount_paise) === 0,
        previousStatus: payment.order_status,
        newStatus: 'PAID',
        note: `INR payment captured via Razorpay (${razorpay_payment_id}).`,
      });
    }

    recordSecurityAuditEvent({
      eventType: 'razorpay_payment_verified',
      severity: 'info',
      req,
      targetType: 'order',
      targetId: payment.order_id,
      details: {
        paymentId: razorpay_payment_id,
        razorpayOrderId: razorpay_order_id,
        method: captureResult.method,
      },
    });

    res.json({ verified: true, status: 'PAID' });
  } catch (err) {
    next(err);
  }
});

export function handleRazorpayWebhook(req: any, res: any): void {
  if (isRealRazorpayConfigured() && !isRazorpayWebhookConfigured()) {
    recordSecurityAuditEvent({
      eventType: 'razorpay_webhook_secret_missing',
      severity: 'high',
      req,
    });
    res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET is not configured on the server.' });
    return;
  }

  const signature = String(req.headers['x-razorpay-signature'] || '');
  const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

  const valid = verifyRazorpayWebhookSignature(rawBody, signature);
  if (!valid) {
    recordSecurityAuditEvent({
      eventType: 'razorpay_webhook_signature_failed',
      severity: 'high',
      req,
    });
    res.status(400).json({ error: 'Invalid Razorpay webhook signature.' });
    return;
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    res.status(400).json({ error: 'Invalid JSON payload.' });
    return;
  }

  const eventId = deriveRazorpayWebhookEventId(req.headers['x-razorpay-event-id'], payload);
  const eventType = String(payload?.event || 'unknown');
  if (!eventId) {
    res.status(400).json({ error: 'Missing webhook event identifier.' });
    return;
  }

  const db = getDb();
  const existingEvent = db
    .prepare('SELECT id, processed FROM webhook_events WHERE event_id = ?')
    .get(eventId) as { id: number; processed: number } | undefined;

  if (existingEvent?.processed) {
    res.status(200).json({ status: 'duplicate_ignored', eventId });
    return;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (!existingEvent) {
      db.prepare(
        `INSERT INTO webhook_events (event_id, event_type, payload_json, signature_valid, processed, processed_at)
         VALUES (?, ?, ?, 1, 1, datetime('now'))`,
      ).run(eventId, eventType, rawBody.toString('utf8'));
    } else {
      db.prepare(
        "UPDATE webhook_events SET signature_valid = 1, processed = 1, processed_at = datetime('now') WHERE id = ?",
      ).run(existingEvent.id);
    }

    const paymentEntity = payload?.payload?.payment?.entity;
    const orderEntity = payload?.payload?.order?.entity;
    const refundEntity = payload?.payload?.refund?.entity;
    const rpOrderId = paymentEntity?.order_id || orderEntity?.id;
    const rpPaymentId = paymentEntity?.id || refundEntity?.payment_id;

    if (rpOrderId || rpPaymentId) {
      const paymentRow = (rpOrderId
        ? db
            .prepare(
              `SELECT p.id, p.order_id, p.status, p.amount_paise, p.currency, o.status as order_status
               FROM payments p
               JOIN orders o ON o.id = p.order_id
               WHERE p.razorpay_order_id = ?`,
            )
            .get(rpOrderId)
        : db
            .prepare(
              `SELECT p.id, p.order_id, p.status, p.amount_paise, p.currency, o.status as order_status
               FROM payments p
               JOIN orders o ON o.id = p.order_id
               WHERE p.razorpay_payment_id = ?`,
            )
            .get(rpPaymentId)) as
        | { id: number; order_id: number; status: string; amount_paise: number; currency: string; order_status: OrderStatus }
        | undefined;

      if (paymentRow) {
        const isPaidEvent = eventType === 'payment.captured' || eventType === 'order.paid';
        if (isPaidEvent && paymentRow.status !== 'captured') {
          const capturedCurrency = String(
            paymentEntity?.currency || orderEntity?.currency || '',
          ).toUpperCase();
          const capturedAmount = Number(
            paymentEntity?.amount ?? orderEntity?.amount_paid ?? orderEntity?.amount,
          );
          if (
            capturedCurrency !== String(paymentRow.currency || 'INR').toUpperCase() ||
            !Number.isFinite(capturedAmount) ||
            capturedAmount !== Number(paymentRow.amount_paise)
          ) {
            recordSecurityAuditEvent({
              eventType: 'razorpay_webhook_amount_mismatch',
              severity: 'critical',
              req,
              targetType: 'order',
              targetId: paymentRow.order_id,
              details: {
                expectedPaise: paymentRow.amount_paise,
                capturedAmount,
                capturedCurrency,
              },
            });
            db.prepare(
              `UPDATE payments
               SET status = 'failed',
                   verification_notes = 'Razorpay webhook amount or currency mismatch rejected.',
                   updated_at = datetime('now')
               WHERE id = ?`,
            ).run(paymentRow.id);
          } else {
            const method = paymentEntity?.method ? `razorpay:${String(paymentEntity.method)}` : 'razorpay';
            db.prepare(
              `UPDATE payments
               SET razorpay_payment_id = COALESCE(razorpay_payment_id, ?),
                   payment_method = ?,
                   status = 'captured',
                   verification_notes = ?,
                   verified_at = COALESCE(verified_at, datetime('now')),
                   updated_at = datetime('now')
               WHERE id = ?`,
            ).run(
              rpPaymentId || null,
              method,
              `Captured via Razorpay webhook (${eventType})`,
              paymentRow.id,
            );

            if (canTransitionOrderStatus(paymentRow.order_status, 'PAID', 'system')) {
              db.prepare(
                "UPDATE orders SET status = 'PAID', paid_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
              ).run(paymentRow.order_id);
              db.prepare(
                `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
                 VALUES (?, ?, 'PAID', NULL, ?)`,
              ).run(paymentRow.order_id, paymentRow.order_status, `Payment captured via Razorpay webhook (${eventId}).`);

              const paidMeta = db
                .prepare(
                  `SELECT o.order_number, o.user_id, o.product_snapshot_title, o.amount_paise, r.project_title,
                          COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
                          COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
                   FROM orders o
                   JOIN users u ON u.id = o.user_id
                   LEFT JOIN order_requirements r ON r.order_id = o.id
                   WHERE o.id = ?`,
                )
                .get(paymentRow.order_id) as any;
              if (paidMeta) {
                emitOrderStatusChange({
                  orderId: paymentRow.order_id,
                  orderNumber: paidMeta.order_number,
                  userId: paidMeta.user_id,
                  customerName: paidMeta.cname || 'Customer',
                  customerEmail: paidMeta.cemail || '',
                  serviceTitle: paidMeta.product_snapshot_title,
                  projectTitle: paidMeta.project_title || paidMeta.product_snapshot_title,
                  amountPaise: paidMeta.amount_paise,
                  isFreeEdit: Number(paidMeta.amount_paise) === 0,
                  previousStatus: paymentRow.order_status,
                  newStatus: 'PAID',
                  note: `Payment captured via Razorpay webhook (${eventId}).`,
                });
              }
            }
          }
        } else if (eventType === 'payment.failed' && paymentRow.status === 'created') {
          db.prepare("UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(
            paymentRow.id,
          );
        } else if (eventType === 'refund.processed') {
          db.prepare("UPDATE payments SET status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(
            paymentRow.id,
          );
          if (canTransitionOrderStatus(paymentRow.order_status, 'REFUNDED', 'system')) {
            db.prepare("UPDATE orders SET status = 'REFUNDED', updated_at = datetime('now') WHERE id = ?").run(
              paymentRow.order_id,
            );
            db.prepare(
              `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
               VALUES (?, ?, 'REFUNDED', NULL, ?)`,
            ).run(paymentRow.order_id, paymentRow.order_status, `Refund processed via Razorpay webhook (${eventId}).`);
          }
        }
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.status(200).json({ status: 'processed', eventId });
}
