import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import {
  buildEmailBasedOrderNumber,
  buildEmailOrderPrefix,
  canTransitionOrderStatus,
  DEFAULT_ATTACHMENT_LIMITS,
  isCustomerDownloadAllowed,
  isEditDocumentCategory,
  isEmailLookupQuery,
  isOrderPaidOrBeyond,
  isOrderPrePaymentEditable,
  isValidEmailAddress,
  paiseFromInr,
  validateAttachmentBytes,
  validateCustomerOrderSubmission,
  type OrderStatus,
  type ProductCustomField,
} from '../../src/shared/orderLogic';
import { buildCustomerPdfFilename, parseHttpByteRange } from '../../src/shared/deviceDownload';
import { recordSecurityAuditEvent } from '../auditLog';
import { getDb } from '../db';
import { requireAuth } from '../middleware/authMiddleware';
import { isDesignatedOwnerEmail } from '../ownerPolicy';
import { emitNewOrderToAdmins, emitOrderStatusChange } from '../realtimeEvents';
import {
  createOrderDownloadTicket,
  sanitizeHeaderFilename,
  verifyOrderDownloadTicket,
} from '../security';
import { deletePrivateFile, resolvePrivateFilePath, savePrivateFile } from '../storage';

export const orderRouter = Router();

const trackLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order tracking lookups. Please wait a few minutes.' },
});

const downloadTicketLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many download link requests. Please wait a few minutes.' },
});

function getAttachmentLimits() {
  const envFiles = Number(process.env.MAX_ATTACHMENT_FILES);
  const envMb = Number(process.env.MAX_ATTACHMENT_SIZE_MB);
  const maxFiles = Number.isInteger(envFiles) && envFiles >= 1 && envFiles <= 20
    ? envFiles
    : DEFAULT_ATTACHMENT_LIMITS.maxFiles;
  const maxFileSizeMb = Number.isFinite(envMb) && envMb >= 1 && envMb <= 50
    ? envMb
    : DEFAULT_ATTACHMENT_LIMITS.maxFileSizeMb;
  return {
    maxFiles,
    maxFileSizeMb,
    maxFileSizeBytes: Math.round(maxFileSizeMb * 1024 * 1024),
    allowedExtensions: [...DEFAULT_ATTACHMENT_LIMITS.allowedExtensions],
  };
}

const attachmentLimits = getAttachmentLimits();

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: attachmentLimits.maxFileSizeBytes,
    files: attachmentLimits.maxFiles,
  },
});

const orderRequirementsBodySchema = z.object({
  productId: z.coerce.number().int().positive().optional(),
  customerFullName: z.string().trim().min(2).max(120),
  customerEmail: z.string().trim().min(5).max(180),
  enrollmentNumber: z.string().trim().max(64).optional().default(''),
  referenceOrderNumber: z.string().trim().max(40).optional().default(''),
  projectTitle: z.string().trim().min(3).max(180),
  instructions: z.string().trim().max(6000).optional().default(''),
  deadlineDate: z.string().trim().max(40).optional().default(''),
  targetPages: z.coerce.number().int().min(1).max(400).optional().default(10),
  citationStyle: z.string().trim().max(60).optional().default('Standard'),
  customFieldsJson: z.string().optional().default('{}'),
  removeAttachmentIdsJson: z.string().optional().default('[]'),
});

orderRouter.get('/limits', (_req, res) => {
  res.json(getAttachmentLimits());
});

orderRouter.get('/eligible-academic-edits', requireAuth, (req, res) => {
  const db = getDb();
  const eligibleOrders = db
    .prepare(
      `SELECT o.id, o.order_number, o.status, o.approved_at, o.delivered_at, o.created_at,
              r.project_title, r.customer_full_name, r.customer_email, r.enrollment_number
       FROM orders o
       JOIN products p ON p.id = o.product_id
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.user_id = ?
         AND c.slug = 'academic-project-reports'
         AND o.status IN ('APPROVED', 'DELIVERED')
         AND EXISTS (
           SELECT 1 FROM deliveries d
           JOIN asset_versions av ON av.id = d.asset_version_id
           WHERE d.order_id = o.id AND d.is_revoked = 0 AND av.review_status = 'approved'
         )
       ORDER BY o.id DESC`,
    )
    .all(req.authUser!.id);

  res.json({ eligibleOrders });
});

orderRouter.post('/', requireAuth, attachmentUpload.array('attachments', attachmentLimits.maxFiles), (req, res) => {
  const parsed = orderRequirementsBodySchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.productId) {
    res.status(400).json({ error: parsed.success ? 'Product selection is required.' : (parsed.error.issues[0]?.message || 'Invalid order requirements.') });
    return;
  }

  let customFields: Record<string, string> = {};
  try {
    const obj = JSON.parse(parsed.data.customFieldsJson || '{}');
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [k, v] of Object.entries(obj)) {
        customFields[String(k).slice(0, 80)] = String(v ?? '').slice(0, 2000);
      }
    }
  } catch {
    res.status(400).json({ error: 'Malformed custom form fields payload.' });
    return;
  }

  const db = getDb();
  const product = db
    .prepare(
      `SELECT p.*, c.slug as category_slug, c.name as category_name,
              c.is_under_maintenance as category_under_maintenance
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.id = ? AND p.is_active = 1`,
    )
    .get(parsed.data.productId) as
    | {
        id: number;
        title: string;
        price_inr: number;
        form_schema_json: string;
        category_slug: string;
        category_name: string;
        category_under_maintenance: number;
      }
    | undefined;

  if (!product) {
    res.status(404).json({ error: 'Selected service is unavailable.' });
    return;
  }

  if (product.category_under_maintenance) {
    res.status(403).json({
      error: `${product.category_name} is currently under maintenance. Only Academic Project Reports and free Edit Document requests are currently open.`,
    });
    return;
  }

  const isEditDoc = isEditDocumentCategory(product.category_slug);

  const schemaFields = JSON.parse(product.form_schema_json || '[]') as ProductCustomField[];
  const validation = validateCustomerOrderSubmission({
    categorySlug: product.category_slug,
    customerFullName: parsed.data.customerFullName,
    customerEmail: parsed.data.customerEmail,
    enrollmentNumber: parsed.data.enrollmentNumber,
    referenceOrderNumber: parsed.data.referenceOrderNumber,
    projectTitle: parsed.data.projectTitle,
    instructions: parsed.data.instructions,
    deadlineDate: parsed.data.deadlineDate,
    schemaFields,
    customFields,
  });

  if (!validation.valid) {
    res.status(400).json({ error: validation.error || 'Please complete all required order fields.' });
    return;
  }

  let verifiedAcademicOrder:
    | { id: number; order_number: string; enrollment_number: string | null }
    | undefined;
  if (isEditDoc) {
    verifiedAcademicOrder = db
      .prepare(
        `SELECT o.id, o.order_number, r.enrollment_number
         FROM orders o
         JOIN products p ON p.id = o.product_id
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN order_requirements r ON r.order_id = o.id
         WHERE o.user_id = ?
           AND UPPER(o.order_number) = UPPER(?)
           AND c.slug = 'academic-project-reports'
           AND o.status IN ('APPROVED', 'DELIVERED')
           AND EXISTS (
             SELECT 1 FROM deliveries d
             JOIN asset_versions av ON av.id = d.asset_version_id
             WHERE d.order_id = o.id AND d.is_revoked = 0 AND av.review_status = 'approved'
           )`,
      )
      .get(req.authUser!.id, validation.normalized.referenceOrderNumber) as
      | { id: number; order_number: string; enrollment_number: string | null }
      | undefined;

    if (!verifiedAcademicOrder) {
      res.status(403).json({
        error:
          'Free Edit Document is only available for customers who have already paid for and received an Academic Project Report.',
      });
      return;
    }
  }

  // Validate uploaded reference attachments via count, size & magic bytes before DB write
  const files = (req.files as Express.Multer.File[] | undefined) || [];
  if (files.length > attachmentLimits.maxFiles) {
    res.status(400).json({ error: `Maximum ${attachmentLimits.maxFiles} reference attachments allowed per order.` });
    return;
  }

  const pendingValidations: Array<{
    file: Express.Multer.File;
    ext: string;
    detectedType: string;
  }> = [];

  for (const file of files) {
    if (file.size > attachmentLimits.maxFileSizeBytes) {
      res.status(400).json({ error: `${file.originalname}: exceeds ${attachmentLimits.maxFileSizeMb} MB limit.` });
      return;
    }
    const ext = path.extname(file.originalname).toLowerCase();
    const check = validateAttachmentBytes(new Uint8Array(file.buffer), ext);
    if (!check.valid) {
      recordSecurityAuditEvent({
        eventType: 'attachment_upload_rejected',
        severity: 'warning',
        req,
        details: { filename: sanitizeHeaderFilename(file.originalname), reason: check.reason },
      });
      res.status(400).json({ error: `${file.originalname}: ${check.reason}` });
      return;
    }
    pendingValidations.push({
      file,
      ext,
      detectedType: check.detectedType || 'application/octet-stream',
    });
  }

  const validatedFiles: Array<{
    originalName: string;
    storedFilename: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hash: string;
  }> = [];

  try {
    for (const item of pendingValidations) {
      const saved = savePrivateFile('attachments', item.ext, item.file.buffer);
      validatedFiles.push({
        originalName: sanitizeHeaderFilename(item.file.originalname),
        storedFilename: saved.storedFilename,
        mimeType: item.detectedType,
        sizeBytes: saved.sizeBytes,
        sha256Hash: saved.sha256Hash,
      });
    }
  } catch (err) {
    for (const written of validatedFiles) {
      try {
        deletePrivateFile('attachments', written.storedFilename);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }

  // Authoritative server-side INR pricing (Edit Document is strictly ₹0 free without charges)
  const amountPaise = isEditDoc ? 0 : paiseFromInr(product.price_inr);
  const isFreeOrder = amountPaise === 0;
  const initialStatus: OrderStatus = isFreeOrder ? 'PAID' : 'APPLIED';
  const orderPrefix = buildEmailOrderPrefix(validation.normalized.customerEmail);
  const effectiveEnrollment =
    validation.normalized.enrollmentNumber || verifiedAcademicOrder?.enrollment_number || '';

  db.exec('BEGIN IMMEDIATE;');
  let orderId: number;
  let orderNumber = '';
  try {
    const existingOrderNumbers = (
      db
        .prepare('SELECT order_number FROM orders WHERE UPPER(order_number) LIKE ?')
        .all(`${orderPrefix}-%`) as Array<{ order_number: string }>
    ).map((row) => row.order_number);

    orderNumber = buildEmailBasedOrderNumber(
      validation.normalized.customerEmail,
      existingOrderNumbers,
    );

    const orderInfo = db
      .prepare(
        `INSERT INTO orders (
          order_number, user_id, product_id, status, currency, amount_paise, product_snapshot_title, reference_order_number, paid_at
        ) VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ${isFreeOrder ? "datetime('now')" : 'NULL'})`,
      )
      .run(
        orderNumber,
        req.authUser!.id,
        product.id,
        initialStatus,
        amountPaise,
        product.title,
        verifiedAcademicOrder?.order_number || validation.normalized.referenceOrderNumber || '',
      );

    orderId = Number(orderInfo.lastInsertRowid);

    db.prepare(
      `INSERT INTO order_requirements (
        order_id, customer_full_name, customer_email, enrollment_number,
        project_title, instructions, deadline_date, target_pages, citation_style, custom_fields_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      orderId,
      validation.normalized.customerFullName,
      validation.normalized.customerEmail,
      effectiveEnrollment,
      validation.normalized.projectTitle,
      validation.normalized.instructions,
      validation.normalized.deadlineDate,
      parsed.data.targetPages,
      parsed.data.citationStyle,
      JSON.stringify(validation.normalized.customFields),
    );

    const insertAtt = db.prepare(
      `INSERT INTO customer_attachments (
        order_id, user_id, original_filename, stored_filename, mime_type, size_bytes, sha256_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const f of validatedFiles) {
      insertAtt.run(
        orderId,
        req.authUser!.id,
        f.originalName,
        f.storedFilename,
        f.mimeType,
        f.sizeBytes,
        f.sha256Hash,
      );
    }

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, NULL, ?, ?, ?)`,
    ).run(
      orderId,
      initialStatus,
      req.authUser!.id,
      isFreeOrder
        ? `Free Edit Document request submitted (₹0 — No Charges) for Academic Project Report ${verifiedAcademicOrder?.order_number || ''}. Queued for manual preparation.`
        : 'Application submitted. Awaiting storefront owner eligibility approval before payment is requested.',
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    for (const written of validatedFiles) {
      try {
        deletePrivateFile('attachments', written.storedFilename);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }

  const createdOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  emitNewOrderToAdmins({
    orderId,
    orderNumber,
    userId: req.authUser!.id,
    customerName: validation.normalized.customerFullName,
    customerEmail: validation.normalized.customerEmail,
    serviceTitle: product.title,
    projectTitle: validation.normalized.projectTitle,
    amountPaise,
    isFreeEdit: isFreeOrder,
    status: initialStatus,
  });
  res.status(201).json({ order: createdOrder });
});

orderRouter.patch('/:id/requirements', requireAuth, attachmentUpload.array('attachments', attachmentLimits.maxFiles), (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId)) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const parsed = orderRequirementsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid requirements update.' });
    return;
  }

  let customFields: Record<string, string> = {};
  try {
    const obj = JSON.parse(parsed.data.customFieldsJson || '{}');
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [k, v] of Object.entries(obj)) {
        customFields[String(k).slice(0, 80)] = String(v ?? '').slice(0, 2000);
      }
    }
  } catch {
    res.status(400).json({ error: 'Malformed custom form fields payload.' });
    return;
  }

  let removeAttachmentIds: number[] = [];
  try {
    const arr = JSON.parse(parsed.data.removeAttachmentIdsJson || '[]');
    if (Array.isArray(arr)) {
      removeAttachmentIds = arr.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
    }
  } catch {
    res.status(400).json({ error: 'Malformed attachment removal list.' });
    return;
  }

  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.id, o.user_id, o.status, p.form_schema_json, c.slug as category_slug
       FROM orders o
       JOIN products p ON p.id = o.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE o.id = ?`,
    )
    .get(orderId) as
    | {
        id: number;
        user_id: number;
        status: OrderStatus;
        form_schema_json: string;
        category_slug: string;
      }
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (order.user_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  // Strictly lock requirements once payment succeeds or order moves past pre-payment review
  if (!isOrderPrePaymentEditable(order.status)) {
    res.status(403).json({
      error: 'Submitted requirements are locked after payment or closure. Use a controlled revision request if edits are needed after delivery.',
    });
    return;
  }

  const schemaFields = JSON.parse(order.form_schema_json || '[]') as ProductCustomField[];
  const validation = validateCustomerOrderSubmission({
    categorySlug: order.category_slug,
    customerFullName: parsed.data.customerFullName,
    customerEmail: parsed.data.customerEmail,
    enrollmentNumber: parsed.data.enrollmentNumber,
    projectTitle: parsed.data.projectTitle,
    instructions: parsed.data.instructions,
    deadlineDate: parsed.data.deadlineDate,
    schemaFields,
    customFields,
  });

  if (!validation.valid) {
    res.status(400).json({ error: validation.error || 'Please complete all required order fields.' });
    return;
  }

  const existingAttachments = db
    .prepare('SELECT id, stored_filename FROM customer_attachments WHERE order_id = ?')
    .all(orderId) as Array<{ id: number; stored_filename: string }>;

  const toDelete = existingAttachments.filter((a) => removeAttachmentIds.includes(a.id));
  const keptCount = existingAttachments.length - toDelete.length;
  const newFiles = (req.files as Express.Multer.File[] | undefined) || [];

  if (keptCount + newFiles.length > attachmentLimits.maxFiles) {
    res.status(400).json({
      error: `Total reference attachments cannot exceed ${attachmentLimits.maxFiles} files.`,
    });
    return;
  }

  const pendingNewValidations: Array<{
    file: Express.Multer.File;
    ext: string;
    detectedType: string;
  }> = [];

  for (const file of newFiles) {
    if (file.size > attachmentLimits.maxFileSizeBytes) {
      res.status(400).json({ error: `${file.originalname}: exceeds ${attachmentLimits.maxFileSizeMb} MB limit.` });
      return;
    }
    const ext = path.extname(file.originalname).toLowerCase();
    const check = validateAttachmentBytes(new Uint8Array(file.buffer), ext);
    if (!check.valid) {
      recordSecurityAuditEvent({
        eventType: 'attachment_upload_rejected',
        severity: 'warning',
        req,
        targetType: 'order',
        targetId: orderId,
        details: { filename: sanitizeHeaderFilename(file.originalname), reason: check.reason },
      });
      res.status(400).json({ error: `${file.originalname}: ${check.reason}` });
      return;
    }
    pendingNewValidations.push({
      file,
      ext,
      detectedType: check.detectedType || 'application/octet-stream',
    });
  }

  const validatedNewFiles: Array<{
    originalName: string;
    storedFilename: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hash: string;
  }> = [];

  try {
    for (const item of pendingNewValidations) {
      const saved = savePrivateFile('attachments', item.ext, item.file.buffer);
      validatedNewFiles.push({
        originalName: sanitizeHeaderFilename(item.file.originalname),
        storedFilename: saved.storedFilename,
        mimeType: item.detectedType,
        sizeBytes: saved.sizeBytes,
        sha256Hash: saved.sha256Hash,
      });
    }
  } catch (err) {
    for (const written of validatedNewFiles) {
      try {
        deletePrivateFile('attachments', written.storedFilename);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE order_requirements
       SET customer_full_name = ?,
           customer_email = ?,
           enrollment_number = ?,
           project_title = ?,
           instructions = ?,
           deadline_date = ?,
           target_pages = ?,
           citation_style = ?,
           custom_fields_json = ?,
           updated_at = datetime('now')
       WHERE order_id = ?`,
    ).run(
      validation.normalized.customerFullName,
      validation.normalized.customerEmail,
      validation.normalized.enrollmentNumber,
      validation.normalized.projectTitle,
      validation.normalized.instructions,
      validation.normalized.deadlineDate,
      parsed.data.targetPages,
      parsed.data.citationStyle,
      JSON.stringify(validation.normalized.customFields),
      orderId,
    );

    const deleteAttStmt = db.prepare('DELETE FROM customer_attachments WHERE id = ? AND order_id = ?');
    for (const del of toDelete) {
      deleteAttStmt.run(del.id, orderId);
    }

    const insertAtt = db.prepare(
      `INSERT INTO customer_attachments (
        order_id, user_id, original_filename, stored_filename, mime_type, size_bytes, sha256_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const f of validatedNewFiles) {
      insertAtt.run(
        orderId,
        req.authUser!.id,
        f.originalName,
        f.storedFilename,
        f.mimeType,
        f.sizeBytes,
        f.sha256Hash,
      );
    }

    db.prepare("UPDATE orders SET updated_at = datetime('now') WHERE id = ?").run(orderId);
    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, ?, ?, ?, 'Customer edited application requirements prior to payment.')`,
    ).run(orderId, order.status, order.status, req.authUser!.id);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    for (const written of validatedNewFiles) {
      try {
        deletePrivateFile('attachments', written.storedFilename);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }

  for (const del of toDelete) {
    try {
      deletePrivateFile('attachments', del.stored_filename);
    } catch {
      // Ignore cleanup failures for already-unlinked files
    }
  }

  res.json({ ok: true, orderId });
});

orderRouter.get('/', requireAuth, (req, res) => {
  const db = getDb();
  const orders = db
    .prepare(
      `SELECT o.*, p.slug as product_slug, p.turnaround_days, p.revision_limit, p.image_url,
              c.slug as category_slug, c.name as category_name,
              r.project_title, r.deadline_date, r.target_pages,
              r.customer_full_name, r.customer_email, r.enrollment_number,
              (SELECT COUNT(*) FROM customer_attachments ca WHERE ca.order_id = o.id) as attachment_count,
              (SELECT d.id FROM deliveries d
               JOIN asset_versions av ON av.id = d.asset_version_id
               WHERE d.order_id = o.id AND d.is_revoked = 0 AND av.review_status = 'approved'
               ORDER BY d.id DESC LIMIT 1) as approved_delivery_id
       FROM orders o
       JOIN products p ON p.id = o.product_id
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC, o.id DESC`,
    )
    .all(req.authUser!.id);

  res.json({ orders });
});

function maskPersonName(fullName: string): string {
  const clean = String(fullName || '').trim();
  if (!clean) return 'Customer';
  return clean
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(4, part.length - 1))}`))
    .join(' ');
}

function buildOrderTrackingPayload(
  db: ReturnType<typeof getDb>,
  order: Record<string, any>,
  includeFullPii: boolean,
) {
  const history = db
    .prepare(
      `SELECT id, from_status, to_status, note, created_at
       FROM order_status_history
       WHERE order_id = ?
       ORDER BY id ASC`,
    )
    .all(order.id);

  const delivery = db
    .prepare(
      `SELECT d.id, d.delivered_at, d.release_note, av.version_number, av.original_filename, av.size_bytes, av.review_status
       FROM deliveries d
       JOIN asset_versions av ON av.id = d.asset_version_id
       WHERE d.order_id = ? AND d.is_revoked = 0 AND av.review_status = 'approved'
       ORDER BY d.id DESC LIMIT 1`,
    )
    .get(order.id) as Record<string, any> | undefined;

  const canDownload = isCustomerDownloadAllowed({
    orderStatus: order.status as OrderStatus,
    deliveryExists: Boolean(delivery),
    deliveryRevoked: false,
    versionReviewStatus: delivery ? delivery.review_status : null,
  });

  const rawName = String(order.req_full_name || order.customer_name || 'Customer');

  return {
    tracking: {
      id: order.id,
      order_number: order.order_number,
      status: order.status,
      currency: order.currency,
      amount_paise: order.amount_paise,
      product_snapshot_title: order.product_snapshot_title,
      reference_order_number: order.reference_order_number || '',
      product_slug: order.product_slug,
      category_slug: order.category_slug,
      category_name: order.category_name,
      project_title: order.project_title,
      customer_full_name: includeFullPii ? rawName : maskPersonName(rawName),
      customer_email: order.req_email || order.customer_email,
      enrollment_number: includeFullPii ? order.enrollment_number || '' : '',
      turnaround_days: order.turnaround_days,
      revision_count: order.revision_count,
      revision_limit: order.revision_limit,
      paid_at: order.paid_at,
      approved_at: order.approved_at,
      delivered_at: order.delivered_at,
      created_at: order.created_at,
      canDownload,
      delivery: delivery
        ? {
            version_number: delivery.version_number,
            original_filename: delivery.original_filename,
            size_bytes: delivery.size_bytes,
            release_note: delivery.release_note,
            delivered_at: delivery.delivered_at,
          }
        : null,
    },
    history,
  };
}

const TRACKING_BASE_SELECT = `SELECT o.id, o.order_number, o.user_id, o.product_id, o.status, o.currency, o.amount_paise,
        o.product_snapshot_title, o.reference_order_number, o.revision_count, o.customer_revision_notes,
        o.paid_at, o.approved_at, o.delivered_at, o.created_at, o.updated_at,
        u.email as customer_email, u.full_name as customer_name,
        p.slug as product_slug, p.turnaround_days, p.revision_limit,
        c.slug as category_slug, c.name as category_name,
        r.project_title, r.customer_full_name as req_full_name, r.customer_email as req_email, r.enrollment_number
 FROM orders o
 JOIN users u ON u.id = o.user_id
 JOIN products p ON p.id = o.product_id
 JOIN categories c ON c.id = p.category_id
 LEFT JOIN order_requirements r ON r.order_id = o.id`;

function respondTrackByEmail(
  db: ReturnType<typeof getDb>,
  rawEmail: string,
  req: import('express').Request,
  res: import('express').Response,
): void {
  const emailLower = rawEmail.trim().toLowerCase();
  if (!isValidEmailAddress(emailLower)) {
    res.status(400).json({ error: 'Please enter a valid customer email address.' });
    return;
  }

  const matchingOrders = db
    .prepare(
      `${TRACKING_BASE_SELECT}
       WHERE LOWER(u.email) = ? OR LOWER(r.customer_email) = ?
       ORDER BY o.id DESC
       LIMIT 50`,
    )
    .all(emailLower, emailLower) as Array<Record<string, any>>;

  if (matchingOrders.length === 0) {
    res.status(404).json({ error: `No orders found for ${emailLower}.` });
    return;
  }

  const payloads = matchingOrders.map((row) => {
    const includeFullPii = Boolean(
      req.authUser &&
        (req.authUser.id === row.user_id ||
          (req.authUser.role === 'admin' && isDesignatedOwnerEmail(req.authUser.email))),
    );
    return buildOrderTrackingPayload(db, row, includeFullPii);
  });
  res.json({
    orders: payloads,
    tracking: payloads[0].tracking,
    history: payloads[0].history,
  });
}

orderRouter.get('/track', trackLookupLimiter, (req, res) => {
  const db = getDb();
  const rawEmail =
    typeof req.query.email === 'string'
      ? req.query.email.trim()
      : typeof req.query.query === 'string'
        ? req.query.query.trim()
        : '';

  if (!rawEmail) {
    res.status(400).json({ error: 'Please enter your customer email address or order number.' });
    return;
  }

  if (isEmailLookupQuery(rawEmail)) {
    respondTrackByEmail(db, rawEmail, req, res);
    return;
  }

  // Fallback if caller passed an order number to /track?query=...
  const orderNumber = rawEmail.toUpperCase();
  const order = db
    .prepare(`${TRACKING_BASE_SELECT} WHERE UPPER(o.order_number) = ?`)
    .get(orderNumber) as Record<string, any> | undefined;

  if (!order) {
    res.status(404).json({
      error: 'Order not found. Enter your customer email address or email-based order number (e.g. PM-NAME-DOMAIN-01).',
    });
    return;
  }

  const isOwner = Boolean(
    req.authUser &&
      (req.authUser.id === order.user_id ||
        (req.authUser.role === 'admin' && isDesignatedOwnerEmail(req.authUser.email))),
  );
  if (!isOwner) {
    res.status(403).json({
      error: 'Please enter the customer email used for this order or sign in to view tracking details.',
      requiresVerification: true,
    });
    return;
  }

  const payload = buildOrderTrackingPayload(db, order, true);
  res.json({
    orders: [payload],
    tracking: payload.tracking,
    history: payload.history,
  });
});

orderRouter.get('/track/:orderNumber', trackLookupLimiter, (req, res) => {
  const db = getDb();
  const rawIdentifier = req.params.orderNumber.trim();
  const emailParam = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';

  if (isEmailLookupQuery(rawIdentifier)) {
    respondTrackByEmail(db, rawIdentifier, req, res);
    return;
  }

  const orderNumber = rawIdentifier.toUpperCase();
  const order = db
    .prepare(`${TRACKING_BASE_SELECT} WHERE UPPER(o.order_number) = ?`)
    .get(orderNumber) as Record<string, any> | undefined;

  if (!order) {
    res.status(404).json({
      error: 'Order not found. Enter your customer email address or order number (e.g. PM-NAME-DOMAIN-01).',
    });
    return;
  }

  const isOwner = Boolean(
    req.authUser &&
      (req.authUser.id === order.user_id ||
        (req.authUser.role === 'admin' && isDesignatedOwnerEmail(req.authUser.email))),
  );
  const emailMatches =
    emailParam &&
    (emailParam === String(order.customer_email).toLowerCase() ||
      (order.req_email && emailParam === String(order.req_email).toLowerCase()));

  if (!isOwner && !emailMatches) {
    res.status(403).json({
      error: 'Please enter the billing email used for this order or sign in to view tracking details.',
      requiresVerification: true,
    });
    return;
  }

  const payload = buildOrderTrackingPayload(db, order, isOwner);
  res.json({
    orders: [payload],
    tracking: payload.tracking,
    history: payload.history,
  });
});

orderRouter.get('/google-sheet-target', requireAuth, (req, res) => {
  // Never expose the storefront owner's private spreadsheet ID/metadata to customer accounts
  if (req.authUser!.role !== 'admin' || !isDesignatedOwnerEmail(req.authUser!.email)) {
    res.json({
      target: {
        configured: false,
        spreadsheetId: '',
        spreadsheetTitle: '',
        sheetName: 'Orders',
      },
    });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(
      'SELECT google_spreadsheet_id, google_spreadsheet_title, google_sheet_name FROM owner_integrations WHERE id = 1',
    )
    .get() as
    | {
        google_spreadsheet_id: string;
        google_spreadsheet_title: string;
        google_sheet_name: string;
      }
    | undefined;

  res.json({
    target: {
      configured: Boolean(row?.google_spreadsheet_id),
      spreadsheetId: row?.google_spreadsheet_id || '',
      spreadsheetTitle: row?.google_spreadsheet_title || '',
      sheetName: row?.google_sheet_name || 'Orders',
    },
  });
});

orderRouter.post('/:orderId/google-sheet-synced', requireAuth, (req, res) => {
  if (req.authUser!.role !== 'admin' || !isDesignatedOwnerEmail(req.authUser!.email)) {
    res.status(403).json({ error: 'Only the storefront owner can record Google Sheet sync status.' });
    return;
  }

  const orderId = Number(req.params.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const db = getDb();
  const order = db
    .prepare('SELECT id, user_id, status FROM orders WHERE id = ?')
    .get(orderId) as { id: number; user_id: number; status: OrderStatus } | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (!isOrderPaidOrBeyond(order.status)) {
    res.status(400).json({ error: 'Only paid orders can be recorded as synced.' });
    return;
  }

  db.prepare(
    "UPDATE owner_integrations SET last_synced_at = datetime('now'), updated_at = datetime('now') WHERE id = 1",
  ).run();

  res.json({ ok: true });
});

orderRouter.get('/:orderId', requireAuth, (req, res) => {
  const db = getDb();
  const idOrNumber = req.params.orderId.trim();
  const isNumeric = /^\d+$/.test(idOrNumber);

  const order = db
    .prepare(
      `SELECT o.*, u.email as customer_email, u.full_name as customer_name,
              p.slug as product_slug, p.turnaround_days, p.revision_limit, p.image_url,
              c.slug as category_slug, c.name as category_name
       FROM orders o
       JOIN users u ON u.id = o.user_id
       JOIN products p ON p.id = o.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE ${isNumeric ? 'o.id = ?' : 'UPPER(o.order_number) = UPPER(?)'}`,
    )
    .get(isNumeric ? Number(idOrNumber) : idOrNumber) as Record<string, any> | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (order.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const requirements = db
    .prepare(
      `SELECT id, order_id, customer_full_name, customer_email, enrollment_number,
              project_title, instructions, deadline_date, target_pages, citation_style, custom_fields_json
       FROM order_requirements WHERE order_id = ?`,
    )
    .get(order.id) as Record<string, any> | undefined;

  const attachments = db
    .prepare('SELECT id, original_filename, mime_type, size_bytes, created_at FROM customer_attachments WHERE order_id = ?')
    .all(order.id);

  const payment = db
    .prepare(
      `SELECT id, gateway, payment_method, razorpay_order_id, razorpay_payment_id,
              upi_utr, payer_upi_id, paypal_payer_email, usd_amount, verification_notes,
              amount_paise, currency, status, mode, verified_at, created_at
       FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
    )
    .get(order.id);

  const history = db
    .prepare('SELECT id, from_status, to_status, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY id ASC')
    .all(order.id);

  const delivery = db
    .prepare(
      `SELECT d.id, d.release_note, d.delivered_at, av.version_number, av.original_filename, av.size_bytes, av.review_status
       FROM deliveries d
       JOIN asset_versions av ON av.id = d.asset_version_id
       WHERE d.order_id = ? AND d.is_revoked = 0 AND av.review_status = 'approved'
       ORDER BY d.id DESC LIMIT 1`,
    )
    .get(order.id) as Record<string, any> | undefined;

  const canDownload = isCustomerDownloadAllowed({
    orderStatus: order.status as OrderStatus,
    deliveryExists: Boolean(delivery),
    deliveryRevoked: false,
    versionReviewStatus: delivery ? delivery.review_status : null,
  });

  res.json({
    order,
    requirements: requirements
      ? { ...requirements, custom_fields: JSON.parse(requirements.custom_fields_json || '{}') }
      : null,
    attachments,
    payment: payment || null,
    history,
    delivery: delivery || null,
    canDownload,
  });
});

const revisionSchema = z.object({
  notes: z.string().trim().min(5).max(2000),
});

orderRouter.post('/:id/revision', requireAuth, (req, res) => {
  const parsed = revisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please provide revision details.' });
    return;
  }

  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId)) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.*, p.revision_limit
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.id = ?`,
    )
    .get(orderId) as { id: number; user_id: number; status: OrderStatus; revision_count: number; revision_limit: number } | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.user_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (!canTransitionOrderStatus(order.status, 'REVISION_REQUIRED', 'customer')) {
    res.status(400).json({ error: `Cannot request a revision while order is in ${order.status} status.` });
    return;
  }
  if (order.revision_count >= order.revision_limit) {
    res.status(400).json({ error: `Revision limit (${order.revision_limit}) reached for this service.` });
    return;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE orders
       SET status = 'REVISION_REQUIRED',
           revision_count = revision_count + 1,
           customer_revision_notes = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(parsed.data.notes, orderId);

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, ?, 'REVISION_REQUIRED', ?, ?)`,
    ).run(orderId, order.status, req.authUser!.id, `Customer requested revision: ${parsed.data.notes}`);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const revOrderMeta = db
    .prepare(
      `SELECT o.order_number, o.product_snapshot_title, o.amount_paise,
              r.project_title, COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;
  if (revOrderMeta) {
    emitOrderStatusChange({
      orderId,
      orderNumber: revOrderMeta.order_number,
      userId: order.user_id,
      customerName: revOrderMeta.cname || req.authUser!.full_name,
      customerEmail: revOrderMeta.cemail || req.authUser!.email,
      serviceTitle: revOrderMeta.product_snapshot_title,
      projectTitle: revOrderMeta.project_title || revOrderMeta.product_snapshot_title,
      amountPaise: revOrderMeta.amount_paise,
      isFreeEdit: Number(revOrderMeta.amount_paise) === 0,
      previousStatus: order.status,
      newStatus: 'REVISION_REQUIRED',
      note: `Customer requested revision: ${parsed.data.notes}`,
    });
  }

  res.json({ ok: true, status: 'REVISION_REQUIRED' });
});

orderRouter.get('/:id/attachments/:attachmentId/download', requireAuth, (req, res) => {
  const orderId = Number(req.params.id);
  const attachmentId = Number(req.params.attachmentId);
  const db = getDb();

  const row = db
    .prepare(
      `SELECT ca.*, o.user_id as order_user_id
       FROM customer_attachments ca
       JOIN orders o ON o.id = ca.order_id
       WHERE ca.id = ? AND ca.order_id = ?`,
    )
    .get(attachmentId, orderId) as
    | {
        original_filename: string;
        stored_filename: string;
        mime_type: string;
        order_user_id: number;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Attachment not found.' });
    return;
  }
  if (row.order_user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }

  let filePath = '';
  try {
    filePath = resolvePrivateFilePath('attachments', row.stored_filename);
  } catch {
    res.status(404).json({ error: 'Attachment file not found on server.' });
    return;
  }
  const safeName = sanitizeHeaderFilename(row.original_filename);
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).json({ error: 'Unable to read attachment file.' });
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
});

interface DownloadableOrderRecord {
  id: number;
  order_number: string;
  user_id: number;
  status: OrderStatus;
  product_snapshot_title: string;
  amount_paise: number;
  project_title: string | null;
  customer_name: string | null;
  customer_email: string | null;
  account_email: string | null;
  req_email: string | null;
}

interface DownloadableDeliveryRecord {
  delivery_id: number;
  is_revoked: number;
  asset_version_id: number;
  stored_filename: string;
  original_filename: string;
  review_status: 'pending_review' | 'approved' | 'revision_required' | 'rejected';
  version_number: number;
}

function loadOrderAndDeliveryForDownload(orderId: number): {
  order?: DownloadableOrderRecord;
  delivery?: DownloadableDeliveryRecord;
} {
  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.id, o.order_number, o.user_id, o.status, o.product_snapshot_title, o.amount_paise,
              r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as customer_name,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as customer_email,
              u.email as account_email,
              r.customer_email as req_email
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as DownloadableOrderRecord | undefined;

  if (!order) {
    return {};
  }

  const delivery = db
    .prepare(
      `SELECT d.id as delivery_id, d.is_revoked, d.asset_version_id,
              av.stored_filename, av.original_filename, av.review_status, av.version_number
       FROM deliveries d
       JOIN asset_versions av ON av.id = d.asset_version_id
       WHERE d.order_id = ? AND d.is_revoked = 0
       ORDER BY d.id DESC LIMIT 1`,
    )
    .get(orderId) as DownloadableDeliveryRecord | undefined;

  return { order, delivery };
}

orderRouter.post('/:id/download-ticket', downloadTicketLimiter, (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const { order, delivery } = loadOrderAndDeliveryForDownload(orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  const suppliedEmail =
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const isAccountOwner = Boolean(req.authUser && req.authUser.id === order.user_id);
  const emailMatches = Boolean(
    suppliedEmail &&
      isValidEmailAddress(suppliedEmail) &&
      (suppliedEmail === String(order.account_email || '').toLowerCase() ||
        (order.req_email && suppliedEmail === String(order.req_email).toLowerCase())),
  );

  if (!isAccountOwner && !emailMatches) {
    recordSecurityAuditEvent({
      eventType: 'order_download_ticket_denied',
      severity: 'warning',
      req,
      targetType: 'order',
      targetId: orderId,
    });
    res.status(req.authUser ? 403 : 401).json({
      error: req.authUser
        ? 'Forbidden: you can only download your own approved orders.'
        : 'Please provide the customer email associated with this order or sign in to download your approved PDF.',
    });
    return;
  }

  const allowed = isCustomerDownloadAllowed({
    orderStatus: order.status,
    deliveryExists: Boolean(delivery),
    deliveryRevoked: delivery ? Boolean(delivery.is_revoked) : true,
    versionReviewStatus: delivery ? delivery.review_status : null,
  });

  if (!allowed || !delivery) {
    res.status(403).json({
      error: 'Download is locked until the administrator manually uploads and explicitly approves your final PDF.',
    });
    return;
  }

  let filePath = '';
  try {
    filePath = resolvePrivateFilePath('deliverables', delivery.stored_filename);
  } catch {
    res.status(404).json({ error: 'Approved deliverable PDF file is missing on server.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const filename = sanitizeHeaderFilename(
    buildCustomerPdfFilename(
      order.order_number,
      delivery.version_number,
      order.project_title || order.product_snapshot_title,
    ),
  );

  const { ticket, expiresAt } = createOrderDownloadTicket({
    orderId: order.id,
    userId: order.user_id,
    deliveryId: delivery.delivery_id,
    ttlMs: 300_000,
  });

  res.json({
    ticket,
    expiresAt,
    filename,
    sizeBytes: stat.size,
    versionNumber: delivery.version_number,
    downloadUrl: `/api/orders/${order.id}/download?ticket=${encodeURIComponent(ticket)}`,
  });
});

function handleOrderPdfDownload(req: import('express').Request, res: import('express').Response): void {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const ticketParam = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
  const ticketCheck = ticketParam ? verifyOrderDownloadTicket(ticketParam, orderId) : null;

  if (ticketParam && !ticketCheck?.valid) {
    res.status(401).json({ error: ticketCheck?.reason || 'Invalid or expired download link.' });
    return;
  }

  if (!req.authUser && !ticketCheck?.valid) {
    res.status(401).json({ error: 'Authentication required. Please sign in to download your approved PDF.' });
    return;
  }

  if (
    req.authUser &&
    ticketCheck?.valid &&
    ticketCheck.userId !== req.authUser.id &&
    req.authUser.role !== 'admin'
  ) {
    res.status(403).json({ error: 'Forbidden: download ticket belongs to a different account.' });
    return;
  }

  const effectiveUserId = ticketCheck?.valid ? ticketCheck.userId! : req.authUser!.id;
  const { order, delivery } = loadOrderAndDeliveryForDownload(orderId);

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.user_id !== effectiveUserId) {
    res.status(403).json({ error: 'Forbidden: you can only download your own approved orders.' });
    return;
  }

  if (ticketCheck?.valid && delivery && delivery.delivery_id !== ticketCheck.deliveryId) {
    res.status(403).json({ error: 'A newer version of this PDF is available. Please refresh and try downloading again.' });
    return;
  }

  const allowed = isCustomerDownloadAllowed({
    orderStatus: order.status,
    deliveryExists: Boolean(delivery),
    deliveryRevoked: delivery ? Boolean(delivery.is_revoked) : true,
    versionReviewStatus: delivery ? delivery.review_status : null,
  });

  if (!allowed || !delivery) {
    res.status(403).json({
      error: 'Download is locked until the administrator manually uploads and explicitly approves your final PDF.',
    });
    return;
  }

  let filePath = '';
  try {
    filePath = resolvePrivateFilePath('deliverables', delivery.stored_filename);
  } catch {
    res.status(404).json({ error: 'Approved deliverable PDF file not found.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const downloadName = sanitizeHeaderFilename(
    buildCustomerPdfFilename(
      order.order_number,
      delivery.version_number,
      order.project_title || order.product_snapshot_title,
    ),
  );

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${downloadName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
  );
  res.setHeader('X-Suggested-Filename', downloadName);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(stat.size));
    res.status(200).end();
    return;
  }

  const parsedRange = parseHttpByteRange(req.headers.range, stat.size);
  const rangeStart = parsedRange ? parsedRange.start : 0;
  const rangeEnd = parsedRange ? parsedRange.end : Math.max(0, stat.size - 1);
  const isPartial = Boolean(parsedRange);

  // Only log initial download / full download (avoid duplicate rows on multi-chunk range requests)
  if (!isPartial || rangeStart === 0) {
    const db = getDb();
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || '';
    const ua = String(req.headers['user-agent'] || '').slice(0, 250);
    const prevStatus = order.status;

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO download_logs (delivery_id, order_id, user_id, asset_version_id, ip_address, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(delivery.delivery_id, order.id, effectiveUserId, delivery.asset_version_id, ip, ua);

      if (prevStatus === 'APPROVED') {
        db.prepare(
          "UPDATE orders SET status = 'DELIVERED', delivered_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
        ).run(order.id);
        db.prepare(
          `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
           VALUES (?, 'APPROVED', 'DELIVERED', ?, ?)`,
        ).run(order.id, effectiveUserId, `Customer downloaded approved PDF v${delivery.version_number}.`);
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    if (prevStatus === 'APPROVED') {
      emitOrderStatusChange({
        orderId: order.id,
        orderNumber: order.order_number,
        userId: order.user_id,
        customerName: order.customer_name || req.authUser?.full_name || 'Customer',
        customerEmail: order.customer_email || req.authUser?.email || '',
        serviceTitle: order.product_snapshot_title,
        projectTitle: order.project_title || order.product_snapshot_title,
        amountPaise: order.amount_paise,
        isFreeEdit: Number(order.amount_paise) === 0,
        previousStatus: 'APPROVED',
        newStatus: 'DELIVERED',
        note: `Customer downloaded approved PDF v${delivery.version_number}.`,
      });
    }
  }

  const stream = isPartial
    ? fs.createReadStream(filePath, { start: rangeStart, end: rangeEnd })
    : fs.createReadStream(filePath);

  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).json({ error: 'Unable to read deliverable PDF.' });
    } else {
      res.destroy();
    }
  });

  if (isPartial) {
    const chunkSize = rangeEnd - rangeStart + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${rangeStart}-${rangeEnd}/${stat.size}`);
    res.setHeader('Content-Length', String(chunkSize));
  } else {
    res.setHeader('Content-Length', String(stat.size));
  }
  stream.pipe(res);
}

orderRouter.head('/:id/download', handleOrderPdfDownload);
orderRouter.get('/:id/download', handleOrderPdfDownload);
