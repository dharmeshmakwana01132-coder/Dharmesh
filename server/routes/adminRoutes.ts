import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  canTransitionOrderStatus,
  isOrderPaidOrBeyond,
  ORDER_STATUSES,
  validatePdfBytes,
  type OrderStatus,
} from '../../src/shared/orderLogic';
import { isValidUpiId } from '../../src/shared/paymentLogic';
import { recordSecurityAuditEvent } from '../auditLog';
import { getDb } from '../db';
import { requireAdmin, requireAuth } from '../middleware/authMiddleware';
import { testRazorpayConnection } from '../razorpay';
import { emitOrderStatusChange } from '../realtimeEvents';
import { sanitizeHeaderFilename } from '../security';
import { deletePrivateFile, resolvePrivateFilePath, savePrivateFile } from '../storage';
import { getOwnerPaymentConfig } from './paymentRoutes';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB max PDF deliverable
    files: 1,
  },
});

adminRouter.get('/stats', (_req, res) => {
  const db = getDb();
  const revenueRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) as total_paise, COUNT(*) as paid_count
       FROM orders
       WHERE status IN ('PAID', 'IN_PROGRESS', 'PDF_UPLOADED', 'UNDER_REVIEW', 'REVISION_REQUIRED', 'APPROVED', 'DELIVERED')`,
    )
    .get() as { total_paise: number; paid_count: number };

  const statusCounts = db
    .prepare('SELECT status, COUNT(*) as count FROM orders GROUP BY status')
    .all() as Array<{ status: string; count: number }>;

  const customerCount = db
    .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'customer'")
    .get() as { count: number };

  const openTickets = db
    .prepare("SELECT COUNT(*) as count FROM support_tickets WHERE status != 'resolved'")
    .get() as { count: number };

  const downloadCount = db.prepare('SELECT COUNT(*) as count FROM download_logs').get() as {
    count: number;
  };

  res.json({
    stats: {
      totalRevenuePaise: revenueRow.total_paise,
      paidOrdersCount: revenueRow.paid_count,
      customersCount: customerCount.count,
      openTicketsCount: openTickets.count,
      totalDownloadsCount: downloadCount.count,
      byStatus: Object.fromEntries(statusCounts.map((r) => [r.status, r.count])),
    },
  });
});

adminRouter.get('/orders', (req, res) => {
  const db = getDb();
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  let sql = `
    SELECT o.*, COALESCE(NULLIF(r.customer_email, ''), u.email) as customer_email,
           COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as customer_name,
           r.enrollment_number,
           p.slug as product_slug, p.turnaround_days,
           c.slug as category_slug, c.name as category_name,
           r.project_title, r.deadline_date, r.target_pages, r.citation_style, r.instructions, r.custom_fields_json,
           (SELECT GROUP_CONCAT(ca.original_filename, ', ') FROM customer_attachments ca WHERE ca.order_id = o.id) as attachment_filenames,
           (SELECT COUNT(*) FROM asset_versions av WHERE av.order_id = o.id) as version_count,
           (SELECT av.review_status FROM asset_versions av WHERE av.order_id = o.id ORDER BY av.version_number DESC LIMIT 1) as latest_review_status
    FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN products p ON p.id = o.product_id
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN order_requirements r ON r.order_id = o.id
    WHERE 1=1
  `;
  const params: string[] = [];

  if (status && status !== 'ALL') {
    sql += ' AND o.status = ?';
    params.push(status);
  }
  if (search) {
    sql += ' AND (LOWER(o.order_number) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(r.customer_full_name) LIKE ? OR LOWER(r.customer_email) LIKE ? OR LOWER(r.enrollment_number) LIKE ? OR LOWER(r.project_title) LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like, like);
  }

  sql += ' ORDER BY o.created_at DESC, o.id DESC';
  const rows = db.prepare(sql).all(...params) as Array<Record<string, any>>;
  const orders = rows.map((row) => ({
    ...row,
    custom_fields: JSON.parse(row.custom_fields_json || '{}'),
  }));
  res.json({ orders });
});

adminRouter.get('/orders/:id', (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId)) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.*, u.email as customer_email, u.full_name as customer_name,
              cp.phone as customer_phone, cp.organization as customer_organization,
              p.slug as product_slug, p.turnaround_days, p.revision_limit,
              c.slug as category_slug, c.name as category_name
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN customer_profiles cp ON cp.user_id = u.id
       JOIN products p ON p.id = o.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE o.id = ?`,
    )
    .get(orderId) as Record<string, any> | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  const requirements = db
    .prepare('SELECT * FROM order_requirements WHERE order_id = ?')
    .get(orderId) as Record<string, any> | undefined;

  const attachments = db
    .prepare('SELECT id, original_filename, mime_type, size_bytes, sha256_hash, created_at FROM customer_attachments WHERE order_id = ?')
    .all(orderId);

  const versions = db
    .prepare(
      `SELECT av.id, av.version_number, av.original_filename, av.size_bytes, av.sha256_hash,
              av.review_status, av.review_notes, av.reviewed_at, av.created_at,
              uploader.full_name as uploaded_by_name,
              reviewer.full_name as reviewed_by_name
       FROM asset_versions av
       JOIN users uploader ON uploader.id = av.uploaded_by_user_id
       LEFT JOIN users reviewer ON reviewer.id = av.reviewed_by_user_id
       WHERE av.order_id = ?
       ORDER BY av.version_number DESC`,
    )
    .all(orderId);

  const payments = db
    .prepare(
      `SELECT id, gateway, payment_method, razorpay_order_id, razorpay_payment_id,
              upi_utr, payer_upi_id, paypal_payer_email, usd_amount, verification_notes,
              amount_paise, currency, status, mode, verified_at, created_at
       FROM payments WHERE order_id = ? ORDER BY id DESC`,
    )
    .all(orderId);

  const history = db
    .prepare(
      `SELECT h.*, u.full_name as actor_name, u.role as actor_role
       FROM order_status_history h
       LEFT JOIN users u ON u.id = h.changed_by_user_id
       WHERE h.order_id = ?
       ORDER BY h.id ASC`,
    )
    .all(orderId);

  const deliveries = db
    .prepare('SELECT id, asset_version_id, release_note, is_revoked, delivered_at FROM deliveries WHERE order_id = ? ORDER BY id DESC')
    .all(orderId);

  const downloadLogs = db
    .prepare('SELECT id, delivery_id, asset_version_id, ip_address, user_agent, downloaded_at FROM download_logs WHERE order_id = ? ORDER BY id DESC')
    .all(orderId);

  res.json({
    order,
    requirements: requirements
      ? { ...requirements, custom_fields: JSON.parse(requirements.custom_fields_json || '{}') }
      : null,
    attachments,
    versions,
    payments,
    history,
    deliveries,
    downloadLogs,
  });
});

const statusUpdateSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  note: z.string().trim().max(1000).optional().default(''),
});

adminRouter.patch('/orders/:id/status', (req, res) => {
  const orderId = Number(req.params.id);
  const parsed = statusUpdateSchema.safeParse(req.body);
  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status update payload.' });
    return;
  }

  const db = getDb();
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId) as
    | { id: number; status: OrderStatus }
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (!canTransitionOrderStatus(order.status, parsed.data.status, 'admin')) {
    res.status(400).json({
      error: `Invalid transition from ${order.status} to ${parsed.data.status}.`,
    });
    return;
  }

  // Approval must go through an uploaded & reviewed PDF asset version
  if (parsed.data.status === 'APPROVED') {
    const approvedVer = db
      .prepare("SELECT id FROM asset_versions WHERE order_id = ? AND review_status = 'approved' LIMIT 1")
      .get(orderId);
    if (!approvedVer) {
      res.status(400).json({
        error: 'Upload and explicitly approve a PDF version before marking this order APPROVED.',
      });
      return;
    }
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE orders
       SET status = ?,
           admin_notes = CASE WHEN ? != '' THEN ? ELSE admin_notes END,
           approved_at = CASE WHEN ? = 'APPROVED' THEN COALESCE(approved_at, datetime('now')) ELSE approved_at END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      parsed.data.status,
      parsed.data.note,
      parsed.data.note,
      parsed.data.status,
      orderId,
    );
    if (parsed.data.status === 'APPROVED') {
      const latestApprovedVer = db
        .prepare(
          `SELECT id, version_number FROM asset_versions
           WHERE order_id = ? AND review_status = 'approved'
           ORDER BY id DESC LIMIT 1`,
        )
        .get(orderId) as { id: number; version_number: number } | undefined;
      const activeDelivery = db
        .prepare(
          `SELECT d.id FROM deliveries d
           JOIN asset_versions av ON av.id = d.asset_version_id
           WHERE d.order_id = ? AND d.is_revoked = 0 AND av.review_status = 'approved'
           LIMIT 1`,
        )
        .get(orderId);
      const ordOwner = db.prepare('SELECT user_id FROM orders WHERE id = ?').get(orderId) as
        | { user_id: number }
        | undefined;
      if (latestApprovedVer && !activeDelivery && ordOwner) {
        db.prepare(
          `INSERT INTO deliveries (order_id, asset_version_id, approved_by_user_id, delivered_to_user_id, release_note)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(
          orderId,
          latestApprovedVer.id,
          req.authUser!.id,
          ordOwner.user_id,
          parsed.data.note || `Approved PDF v${latestApprovedVer.version_number}`,
        );
      }
    }
    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(orderId, order.status, parsed.data.status, req.authUser!.id, parsed.data.note || `Status updated to ${parsed.data.status}`);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const orderMeta = db
    .prepare(
      `SELECT o.order_number, o.user_id, o.product_snapshot_title, o.amount_paise, r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;
  if (orderMeta) {
    emitOrderStatusChange({
      orderId,
      orderNumber: orderMeta.order_number,
      userId: orderMeta.user_id,
      customerName: orderMeta.cname || 'Customer',
      customerEmail: orderMeta.cemail || '',
      serviceTitle: orderMeta.product_snapshot_title,
      projectTitle: orderMeta.project_title || orderMeta.product_snapshot_title,
      amountPaise: orderMeta.amount_paise,
      isFreeEdit: Number(orderMeta.amount_paise) === 0,
      previousStatus: order.status,
      newStatus: parsed.data.status,
      note: parsed.data.note || `Status updated to ${parsed.data.status}`,
    });
  }

  recordSecurityAuditEvent({
    eventType: 'admin_order_status_updated',
    severity: 'info',
    req,
    targetType: 'order',
    targetId: orderId,
    details: { fromStatus: order.status, toStatus: parsed.data.status },
  });

  res.json({ ok: true, status: parsed.data.status });
});

const eligibilityDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(1000).optional().default(''),
});

adminRouter.post('/orders/:id/eligibility', (req, res) => {
  const orderId = Number(req.params.id);
  const parsed = eligibilityDecisionSchema.safeParse(req.body);
  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid eligibility review payload.' });
    return;
  }

  const db = getDb();
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId) as
    | { id: number; status: OrderStatus }
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order application not found.' });
    return;
  }

  const targetStatus: OrderStatus =
    parsed.data.decision === 'approve' ? 'PENDING_PAYMENT' : 'ELIGIBILITY_REJECTED';

  if (!canTransitionOrderStatus(order.status, targetStatus, 'admin')) {
    res.status(400).json({
      error: `Cannot ${parsed.data.decision} eligibility when order is in ${order.status} status.`,
    });
    return;
  }

  const defaultNote =
    parsed.data.decision === 'approve'
      ? 'Eligibility approved by storefront owner. Payment has been requested from the customer.'
      : 'Application declined as not eligible by storefront owner. No payment will be requested.';
  const finalNote = parsed.data.note || defaultNote;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE orders
       SET status = ?,
           admin_notes = CASE WHEN ? != '' THEN ? ELSE admin_notes END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(targetStatus, parsed.data.note, parsed.data.note, orderId);

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(orderId, order.status, targetStatus, req.authUser!.id, finalNote);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const orderMeta = db
    .prepare(
      `SELECT o.order_number, o.user_id, o.product_snapshot_title, o.amount_paise, r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;

  if (orderMeta) {
    emitOrderStatusChange({
      orderId,
      orderNumber: orderMeta.order_number,
      userId: orderMeta.user_id,
      customerName: orderMeta.cname || 'Customer',
      customerEmail: orderMeta.cemail || '',
      serviceTitle: orderMeta.product_snapshot_title,
      projectTitle: orderMeta.project_title || orderMeta.product_snapshot_title,
      amountPaise: orderMeta.amount_paise,
      isFreeEdit: Number(orderMeta.amount_paise) === 0,
      previousStatus: order.status,
      newStatus: targetStatus,
      note: finalNote,
    });
  }

  recordSecurityAuditEvent({
    eventType:
      parsed.data.decision === 'approve'
        ? 'admin_eligibility_approved'
        : 'admin_eligibility_rejected',
    severity: 'info',
    req,
    targetType: 'order',
    targetId: orderId,
    details: { fromStatus: order.status, toStatus: targetStatus },
  });

  res.json({ ok: true, status: targetStatus, note: finalNote });
});

adminRouter.post('/orders/:id/upload-pdf', pdfUpload.single('pdf'), (req, res) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId)) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }

  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Please select a PDF file to upload.' });
    return;
  }

  // Strictly validate PDF magic bytes (%PDF- and %%EOF)
  const pdfCheck = validatePdfBytes(new Uint8Array(file.buffer));
  if (!pdfCheck.valid) {
    res.status(400).json({ error: pdfCheck.reason || 'Invalid PDF file.' });
    return;
  }

  const db = getDb();
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId) as
    | { id: number; status: OrderStatus }
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  if (!isOrderPaidOrBeyond(order.status)) {
    res.status(400).json({ error: `Cannot upload deliverable PDF while order is ${order.status}.` });
    return;
  }

  const saved = savePrivateFile('deliverables', '.pdf', file.buffer);
  const safeOriginal = sanitizeHeaderFilename(file.originalname.endsWith('.pdf') ? file.originalname : `${file.originalname}.pdf`);

  db.exec('BEGIN IMMEDIATE;');
  let versionId: number;
  let nextVersionNumber: number;
  try {
    let asset = db.prepare('SELECT id FROM digital_assets WHERE order_id = ?').get(orderId) as
      | { id: number }
      | undefined;

    if (!asset) {
      const assetInfo = db.prepare('INSERT INTO digital_assets (order_id) VALUES (?)').run(orderId);
      asset = { id: Number(assetInfo.lastInsertRowid) };
    }

    const maxVer = db
      .prepare('SELECT COALESCE(MAX(version_number), 0) as max_v FROM asset_versions WHERE digital_asset_id = ?')
      .get(asset.id) as { max_v: number };
    nextVersionNumber = maxVer.max_v + 1;

    const verInfo = db
      .prepare(
        `INSERT INTO asset_versions (
          digital_asset_id, order_id, version_number, original_filename, stored_filename,
          mime_type, size_bytes, sha256_hash, uploaded_by_user_id, review_status
        ) VALUES (?, ?, ?, ?, ?, 'application/pdf', ?, ?, ?, 'pending_review')`,
      )
      .run(
        asset.id,
        orderId,
        nextVersionNumber,
        safeOriginal,
        saved.storedFilename,
        saved.sizeBytes,
        saved.sha256Hash,
        req.authUser!.id,
      );
    versionId = Number(verInfo.lastInsertRowid);

    db.prepare(
      "UPDATE digital_assets SET current_version_id = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(versionId, asset.id);

    const targetStatus: OrderStatus = canTransitionOrderStatus(order.status, 'UNDER_REVIEW', 'admin')
      ? 'UNDER_REVIEW'
      : 'PDF_UPLOADED';

    db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
      targetStatus,
      orderId,
    );

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      orderId,
      order.status,
      targetStatus,
      req.authUser!.id,
      `Manual PDF v${nextVersionNumber} (${safeOriginal}) uploaded for administrator review.`,
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    try {
      deletePrivateFile('deliverables', saved.storedFilename);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }

  recordSecurityAuditEvent({
    eventType: 'admin_pdf_uploaded',
    severity: 'info',
    req,
    targetType: 'order',
    targetId: orderId,
    details: { versionId, versionNumber: nextVersionNumber, sizeBytes: saved.sizeBytes },
  });

  const uploadMeta = db
    .prepare(
      `SELECT o.order_number, o.user_id, o.status as current_status, o.product_snapshot_title, o.amount_paise, r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;
  if (uploadMeta) {
    emitOrderStatusChange({
      orderId,
      orderNumber: uploadMeta.order_number,
      userId: uploadMeta.user_id,
      customerName: uploadMeta.cname || 'Customer',
      customerEmail: uploadMeta.cemail || '',
      serviceTitle: uploadMeta.product_snapshot_title,
      projectTitle: uploadMeta.project_title || uploadMeta.product_snapshot_title,
      amountPaise: uploadMeta.amount_paise,
      isFreeEdit: Number(uploadMeta.amount_paise) === 0,
      previousStatus: order.status,
      newStatus: uploadMeta.current_status,
      note: `Manual PDF v${nextVersionNumber} uploaded for review.`,
    });
  }

  const version = db.prepare('SELECT id, version_number, original_filename, size_bytes, review_status, created_at FROM asset_versions WHERE id = ?').get(versionId);
  res.status(201).json({ version });
});

adminRouter.get('/orders/:id/versions/:versionId/preview', (req, res) => {
  const orderId = Number(req.params.id);
  const versionId = Number(req.params.versionId);
  const db = getDb();

  const version = db
    .prepare('SELECT id, stored_filename, original_filename, version_number FROM asset_versions WHERE id = ? AND order_id = ?')
    .get(versionId, orderId) as
    | { id: number; stored_filename: string; original_filename: string; version_number: number }
    | undefined;

  if (!version) {
    res.status(404).json({ error: 'PDF version not found.' });
    return;
  }

  let filePath = '';
  try {
    filePath = resolvePrivateFilePath('deliverables', version.stored_filename);
  } catch {
    res.status(404).json({ error: 'PDF deliverable file not found in private storage.' });
    return;
  }
  const safeName = sanitizeHeaderFilename(version.original_filename);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).json({ error: 'Unable to read PDF deliverable.' });
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
});

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject', 'request_revision']),
  notes: z.string().trim().max(1500).optional().default(''),
});

adminRouter.post('/orders/:id/versions/:versionId/review', (req, res) => {
  const orderId = Number(req.params.id);
  const versionId = Number(req.params.versionId);
  const parsed = reviewSchema.safeParse(req.body);
  if (!Number.isInteger(orderId) || !Number.isInteger(versionId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid review decision payload.' });
    return;
  }

  const db = getDb();
  const order = db.prepare('SELECT id, user_id, status FROM orders WHERE id = ?').get(orderId) as
    | { id: number; user_id: number; status: OrderStatus }
    | undefined;
  const version = db
    .prepare('SELECT id, version_number, review_status FROM asset_versions WHERE id = ? AND order_id = ?')
    .get(versionId, orderId) as
    | { id: number; version_number: number; review_status: string }
    | undefined;

  if (!order || !version) {
    res.status(404).json({ error: 'Order or PDF version not found.' });
    return;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (parsed.data.action === 'approve') {
      db.prepare(
        `UPDATE asset_versions
         SET review_status = 'approved',
             review_notes = ?,
             reviewed_by_user_id = ?,
             reviewed_at = datetime('now')
         WHERE id = ?`,
      ).run(parsed.data.notes || 'Approved for customer delivery.', req.authUser!.id, versionId);

      // Revoke older delivery records so only the newly approved version is downloadable
      db.prepare('UPDATE deliveries SET is_revoked = 1 WHERE order_id = ?').run(orderId);

      db.prepare(
        `INSERT INTO deliveries (order_id, asset_version_id, approved_by_user_id, delivered_to_user_id, release_note)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(orderId, versionId, req.authUser!.id, order.user_id, parsed.data.notes || `Approved PDF v${version.version_number}`);

      db.prepare(
        "UPDATE orders SET status = 'APPROVED', approved_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ).run(orderId);

      db.prepare(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
         VALUES (?, ?, 'APPROVED', ?, ?)`,
      ).run(
        orderId,
        order.status,
        req.authUser!.id,
        `Administrator approved PDF v${version.version_number} for secure customer delivery.`,
      );
    } else {
      const nextReviewStatus = parsed.data.action === 'reject' ? 'rejected' : 'revision_required';
      const nextOrderStatus: OrderStatus = 'REVISION_REQUIRED';

      db.prepare(
        `UPDATE asset_versions
         SET review_status = ?,
             review_notes = ?,
             reviewed_by_user_id = ?,
             reviewed_at = datetime('now')
         WHERE id = ?`,
      ).run(nextReviewStatus, parsed.data.notes || 'Revision required prior to release.', req.authUser!.id, versionId);

      db.prepare("UPDATE orders SET status = ?, admin_notes = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextOrderStatus,
        parsed.data.notes,
        orderId,
      );

      db.prepare(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        orderId,
        order.status,
        nextOrderStatus,
        req.authUser!.id,
        `Administrator flagged PDF v${version.version_number} (${parsed.data.action}): ${parsed.data.notes || 'Needs revision'}`,
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const revMeta = db
    .prepare(
      `SELECT o.order_number, o.user_id, o.status as current_status, o.product_snapshot_title, o.amount_paise, r.project_title,
              COALESCE(NULLIF(r.customer_full_name, ''), u.full_name) as cname,
              COALESCE(NULLIF(r.customer_email, ''), u.email) as cemail
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_requirements r ON r.order_id = o.id
       WHERE o.id = ?`,
    )
    .get(orderId) as any;
  if (revMeta) {
    emitOrderStatusChange({
      orderId,
      orderNumber: revMeta.order_number,
      userId: revMeta.user_id,
      customerName: revMeta.cname || 'Customer',
      customerEmail: revMeta.cemail || '',
      serviceTitle: revMeta.product_snapshot_title,
      projectTitle: revMeta.project_title || revMeta.product_snapshot_title,
      amountPaise: revMeta.amount_paise,
      isFreeEdit: Number(revMeta.amount_paise) === 0,
      previousStatus: order.status,
      newStatus: revMeta.current_status,
      note:
        parsed.data.action === 'approve'
          ? parsed.data.notes || `PDF v${version.version_number} approved and Ready for download.`
          : parsed.data.notes || `PDF v${version.version_number} requires revision.`,
    });
  }

  recordSecurityAuditEvent({
    eventType: `admin_pdf_${parsed.data.action}`,
    severity: 'info',
    req,
    targetType: 'order',
    targetId: orderId,
    details: { versionId, versionNumber: version.version_number },
  });

  res.json({ ok: true });
});

adminRouter.get('/products', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, c.slug as category_slug, c.name as category_name,
              c.is_under_maintenance as category_under_maintenance
       FROM products p
       JOIN categories c ON c.id = p.category_id
       ORDER BY c.display_order ASC, p.id ASC`,
    )
    .all() as Array<Record<string, any>>;

  res.json({
    products: rows.map((r) => ({
      ...r,
      form_schema: JSON.parse(r.form_schema_json || '[]'),
      deliverables: JSON.parse(r.deliverables_json || '[]'),
    })),
  });
});

const productPatchSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  subtitle: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(10).max(2000).optional(),
  price_inr: z.coerce.number().int().min(0).max(500000).optional(),
  turnaround_days: z.coerce.number().int().min(1).max(60).optional(),
  revision_limit: z.coerce.number().int().min(0).max(20).optional(),
  is_active: z.boolean().optional(),
});

adminRouter.patch('/products/:id', (req, res) => {
  const productId = Number(req.params.id);
  const parsed = productPatchSchema.safeParse(req.body);
  if (!Number.isInteger(productId) || !parsed.success) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Invalid product update.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const d = parsed.data;
  db.prepare(
    `UPDATE products
     SET title = ?,
         subtitle = ?,
         description = ?,
         price_inr = ?,
         turnaround_days = ?,
         revision_limit = ?,
         is_active = ?,
         updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    d.title ?? existing.title,
    d.subtitle ?? existing.subtitle,
    d.description ?? existing.description,
    d.price_inr ?? existing.price_inr,
    d.turnaround_days ?? existing.turnaround_days,
    d.revision_limit ?? existing.revision_limit,
    d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
    productId,
  );

  const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  res.json({ product: updated });
});

const createProductSchema = z.object({
  categoryId: z.coerce.number().int().positive(),
  title: z.string().trim().min(3).max(120),
  subtitle: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(2000),
  price_inr: z.coerce.number().int().min(0).max(500000),
  turnaround_days: z.coerce.number().int().min(1).max(60),
  revision_limit: z.coerce.number().int().min(0).max(20),
});

adminRouter.post('/products', (req, res) => {
  const parsed = createProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid product payload.' });
    return;
  }

  const db = getDb();
  const slugBase = parsed.data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const slug = `${slugBase}-${Date.now().toString().slice(-4)}`;

  const info = db
    .prepare(
      `INSERT INTO products (
        category_id, slug, title, subtitle, description, price_inr, turnaround_days, revision_limit,
        image_url, form_schema_json, deliverables_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      parsed.data.categoryId,
      slug,
      parsed.data.title,
      parsed.data.subtitle,
      parsed.data.description,
      parsed.data.price_inr,
      parsed.data.turnaround_days,
      parsed.data.revision_limit,
      '/src/assets/images/service_custom_pdf_1795836849277.jpg',
      JSON.stringify([
        { key: 'scope', label: 'Project Scope & Key Sections', type: 'textarea', required: true, placeholder: 'Describe key requirements' },
      ]),
      JSON.stringify(['Manually authored bespoke PDF deliverable', 'Verified formatting & layout review']),
    );

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ product });
});

adminRouter.get('/customers', (_req, res) => {
  const db = getDb();
  const customers = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.is_active, u.terms_accepted, u.terms_accepted_at, u.terms_version, u.created_at,
              cp.phone, cp.organization, cp.academic_level,
              COUNT(o.id) as orders_count,
              COALESCE(SUM(CASE WHEN o.status IN ('PAID','IN_PROGRESS','PDF_UPLOADED','UNDER_REVIEW','REVISION_REQUIRED','APPROVED','DELIVERED') THEN o.amount_paise ELSE 0 END), 0) as total_spent_paise,
              (SELECT r2.enrollment_number FROM orders o2
               JOIN order_requirements r2 ON r2.order_id = o2.id
               WHERE o2.user_id = u.id AND TRIM(r2.enrollment_number) != ''
               ORDER BY o2.id DESC LIMIT 1) as latest_enrollment_number,
              (SELECT o3.order_number FROM orders o3 WHERE o3.user_id = u.id ORDER BY o3.id DESC LIMIT 1) as latest_order_number,
              (SELECT o4.status FROM orders o4 WHERE o4.user_id = u.id ORDER BY o4.id DESC LIMIT 1) as latest_order_status
       FROM users u
       LEFT JOIN customer_profiles cp ON cp.user_id = u.id
       LEFT JOIN orders o ON o.user_id = u.id
       WHERE u.role = 'customer'
       GROUP BY u.id
       ORDER BY u.created_at DESC`,
    )
    .all();
  res.json({ customers });
});

adminRouter.get('/google-sheets-config', (_req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM owner_integrations WHERE id = 1').get() as
    | {
        google_spreadsheet_id: string;
        google_spreadsheet_title: string;
        google_sheet_name: string;
        google_customers_sheet_name: string;
        auto_sync_customers: number;
        last_synced_at: string | null;
        last_customers_synced_at: string | null;
      }
    | undefined;
  res.json({
    config: row || {
      google_spreadsheet_id: '',
      google_spreadsheet_title: '',
      google_sheet_name: '',
      google_customers_sheet_name: 'Customers',
      auto_sync_customers: 1,
      last_synced_at: null,
      last_customers_synced_at: null,
    },
  });
});

const googleSheetsConfigSchema = z.object({
  spreadsheetId: z.string().trim().max(180),
  spreadsheetTitle: z.string().trim().max(200).optional().default(''),
  sheetName: z.string().trim().max(120).optional().default(''),
  customersSheetName: z.string().trim().max(120).optional(),
  autoSyncCustomers: z.boolean().optional(),
  markSynced: z.boolean().optional().default(false),
  markCustomersSynced: z.boolean().optional().default(false),
});

adminRouter.put('/google-sheets-config', (req, res) => {
  const parsed = googleSheetsConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Google Sheets config.' });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare(
      'SELECT last_synced_at, google_customers_sheet_name, auto_sync_customers, last_customers_synced_at FROM owner_integrations WHERE id = 1',
    )
    .get() as
    | {
        last_synced_at: string | null;
        google_customers_sheet_name: string;
        auto_sync_customers: number;
        last_customers_synced_at: string | null;
      }
    | undefined;

  const nextCustomersTab =
    parsed.data.customersSheetName !== undefined
      ? parsed.data.customersSheetName || 'Customers'
      : existing?.google_customers_sheet_name || 'Customers';
  const nextAutoSync =
    parsed.data.autoSyncCustomers !== undefined
      ? parsed.data.autoSyncCustomers
        ? 1
        : 0
      : existing?.auto_sync_customers ?? 1;

  db.prepare(
    `INSERT INTO owner_integrations (
      id, google_spreadsheet_id, google_spreadsheet_title, google_sheet_name,
      google_customers_sheet_name, auto_sync_customers,
      last_synced_at, last_customers_synced_at, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      google_spreadsheet_id = excluded.google_spreadsheet_id,
      google_spreadsheet_title = excluded.google_spreadsheet_title,
      google_sheet_name = excluded.google_sheet_name,
      google_customers_sheet_name = excluded.google_customers_sheet_name,
      auto_sync_customers = excluded.auto_sync_customers,
      last_synced_at = CASE WHEN ? = 1 THEN datetime('now') ELSE owner_integrations.last_synced_at END,
      last_customers_synced_at = CASE WHEN ? = 1 THEN datetime('now') ELSE owner_integrations.last_customers_synced_at END,
      updated_at = datetime('now')`,
  ).run(
    parsed.data.spreadsheetId,
    parsed.data.spreadsheetTitle,
    parsed.data.sheetName,
    nextCustomersTab,
    nextAutoSync,
    parsed.data.markSynced ? new Date().toISOString() : existing?.last_synced_at ?? null,
    parsed.data.markCustomersSynced
      ? new Date().toISOString()
      : existing?.last_customers_synced_at ?? null,
    parsed.data.markSynced ? 1 : 0,
    parsed.data.markCustomersSynced ? 1 : 0,
  );

  const updated = db.prepare('SELECT * FROM owner_integrations WHERE id = 1').get();
  res.json({ config: updated });
});

adminRouter.get('/payment-config', (_req, res) => {
  res.json({ config: getOwnerPaymentConfig() });
});

const paymentConfigSchema = z.object({
  upiId: z.string().trim().max(100),
  upiPayeeName: z.string().trim().min(2).max(80),
});

adminRouter.put('/payment-config', (req, res) => {
  const parsed = paymentConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment configuration.' });
    return;
  }

  const upiId = parsed.data.upiId.trim();
  if (upiId && !isValidUpiId(upiId)) {
    res.status(400).json({ error: 'UPI ID must be a valid handle (e.g. yourname@okaxis or yourname@ybl).' });
    return;
  }

  const db = getDb();
  db.prepare(
    `INSERT INTO owner_integrations (
       id, upi_id, upi_payee_name, updated_at
     ) VALUES (1, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
       upi_id = excluded.upi_id,
       upi_payee_name = excluded.upi_payee_name,
       updated_at = datetime('now')`,
  ).run(upiId, parsed.data.upiPayeeName.trim());

  recordSecurityAuditEvent({
    eventType: 'admin_payment_config_updated',
    severity: 'high',
    req,
    targetType: 'config',
    targetId: 'payment',
    details: { upiConfigured: Boolean(upiId) },
  });

  res.json({ config: getOwnerPaymentConfig() });
});

adminRouter.post('/payments/test-razorpay', async (_req, res, next) => {
  try {
    const result = await testRazorpayConnection();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

function handleVerifyManualPayment(req: any, res: any): void {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    res.status(400).json({ error: 'Invalid payment ID.' });
    return;
  }

  const db = getDb();
  const payment = db
    .prepare(
      `SELECT p.*, o.status as order_status, o.order_number
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE p.id = ? AND p.gateway = 'upi'`,
    )
    .get(paymentId) as
    | {
        id: number;
        order_id: number;
        gateway: string;
        status: string;
        upi_utr: string;
        order_status: OrderStatus;
        order_number: string;
      }
    | undefined;

  if (!payment) {
    res.status(404).json({ error: 'UPI payment record not found.' });
    return;
  }
  if (payment.status === 'captured') {
    res.json({ verified: true, status: payment.order_status, alreadyVerified: true });
    return;
  }

  const referenceId = payment.upi_utr || '';
  if (!referenceId) {
    res.status(400).json({
      error: 'Customer has not submitted a UPI UTR reference number yet.',
    });
    return;
  }
  if (!canTransitionOrderStatus(payment.order_status, 'PAID', 'system')) {
    res.status(400).json({ error: `Cannot mark order Paid from status ${payment.order_status}.` });
    return;
  }

  const historyNote = `Owner verified UPI UTR (${referenceId}). Order marked Paid and queued for manual PDF creation.`;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE payments
       SET status = 'captured',
           verification_notes = 'Verified by store owner',
           verified_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(payment.id);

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
    ).run(payment.order_id, req.authUser!.id, historyNote);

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
      note: historyNote,
    });
  }

  recordSecurityAuditEvent({
    eventType: 'admin_manual_payment_verified',
    severity: 'info',
    req,
    targetType: 'payment',
    targetId: payment.id,
    details: { orderId: payment.order_id, gateway: payment.gateway },
  });

  res.json({ verified: true, status: 'PAID' });
}

adminRouter.post('/payments/:id/verify-upi', (req, res) => {
  handleVerifyManualPayment(req, res);
});

adminRouter.post('/payments/:id/verify-manual', (req, res) => {
  handleVerifyManualPayment(req, res);
});

const rejectManualSchema = z.object({
  note: z.string().trim().min(3).max(400).optional(),
});

function handleRejectManualPayment(req: any, res: any): void {
  const paymentId = Number(req.params.id);
  const parsed = rejectManualSchema.safeParse(req.body || {});
  if (!Number.isInteger(paymentId) || paymentId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid rejection request.' });
    return;
  }

  const db = getDb();
  const payment = db
    .prepare(
      "SELECT id, order_id, gateway, status, upi_utr FROM payments WHERE id = ? AND gateway = 'upi'",
    )
    .get(paymentId) as
    | {
        id: number;
        order_id: number;
        gateway: string;
        status: string;
        upi_utr: string;
      }
    | undefined;

  if (!payment) {
    res.status(404).json({ error: 'UPI payment record not found.' });
    return;
  }
  if (payment.status === 'captured') {
    res.status(400).json({ error: 'Captured payments cannot be rejected.' });
    return;
  }

  const refLabel = `UPI UTR (${payment.upi_utr || 'N/A'})`;
  const note =
    parsed.data.note ||
    `Submitted ${refLabel} could not be matched. Please verify and resubmit.`;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE payments
       SET status = 'failed',
           verification_notes = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(note, payment.id);

    db.prepare(
      `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by_user_id, note)
       VALUES (?, 'PENDING_PAYMENT', 'PENDING_PAYMENT', ?, ?)`,
    ).run(payment.order_id, req.authUser!.id, note);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordSecurityAuditEvent({
    eventType: 'admin_manual_payment_rejected',
    severity: 'warning',
    req,
    targetType: 'payment',
    targetId: payment.id,
    details: { orderId: payment.order_id, gateway: payment.gateway },
  });

  res.json({ rejected: true });
}

adminRouter.post('/payments/:id/reject-upi', (req, res) => {
  handleRejectManualPayment(req, res);
});

adminRouter.post('/payments/:id/reject-manual', (req, res) => {
  handleRejectManualPayment(req, res);
});

adminRouter.get('/payments', (_req, res) => {
  const db = getDb();
  const payments = db
    .prepare(
      `SELECT p.*, o.order_number, o.status as order_status, u.email as customer_email, u.full_name as customer_name
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN users u ON u.id = p.user_id
       ORDER BY p.created_at DESC`,
    )
    .all();

  const webhooks = db
    .prepare('SELECT id, event_id, event_type, signature_valid, processed, processed_at, created_at FROM webhook_events ORDER BY id DESC LIMIT 50')
    .all();

  res.json({ payments, webhooks, config: getOwnerPaymentConfig() });
});

adminRouter.get('/download-logs', (_req, res) => {
  const db = getDb();
  const logs = db
    .prepare(
      `SELECT dl.id, dl.downloaded_at, dl.ip_address, dl.user_agent,
              o.order_number, u.email as customer_email, av.version_number, av.original_filename
       FROM download_logs dl
       JOIN orders o ON o.id = dl.order_id
       JOIN users u ON u.id = dl.user_id
       JOIN asset_versions av ON av.id = dl.asset_version_id
       ORDER BY dl.downloaded_at DESC LIMIT 100`,
    )
    .all();
  res.json({ logs });
});

adminRouter.get('/support-tickets', (_req, res) => {
  const db = getDb();
  const tickets = db
    .prepare(
      `SELECT t.*, u.email as customer_email, u.full_name as customer_name, o.order_number
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN orders o ON o.id = t.order_id
       ORDER BY t.created_at DESC`,
    )
    .all();
  res.json({ tickets });
});

const ticketReplySchema = z.object({
  status: z.enum(['open', 'in_review', 'resolved']),
  admin_reply: z.string().trim().max(3000),
});

adminRouter.patch('/support-tickets/:id', (req, res) => {
  const ticketId = Number(req.params.id);
  const parsed = ticketReplySchema.safeParse(req.body);
  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid ticket update payload.' });
    return;
  }

  const db = getDb();
  const info = db
    .prepare("UPDATE support_tickets SET status = ?, admin_reply = ?, updated_at = datetime('now') WHERE id = ?")
    .run(parsed.data.status, parsed.data.admin_reply, ticketId);

  if (info.changes === 0) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }

  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId);
  res.json({ ticket });
});

adminRouter.get('/security-audit-logs', (_req, res) => {
  const db = getDb();
  const logs = db
    .prepare(
      `SELECT id, event_type, severity, actor_user_id, actor_email, actor_role,
              target_type, target_id, ip_address, user_agent, details_json, created_at
       FROM security_audit_logs
       ORDER BY id DESC
       LIMIT 100`,
    )
    .all() as Array<Record<string, any>>;

  res.json({
    logs: logs.map((entry) => ({
      ...entry,
      details: JSON.parse(entry.details_json || '{}'),
    })),
  });
});
