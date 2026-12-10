import { ORDER_STATUS_META, type OrderStatus } from './orderLogic';

export const REPORT_PROGRESS_STEPS = [
  'Applied & Eligible',
  'Payment Verified',
  'In Progress',
  'Quality Review',
  'Approved & Ready',
  'Delivered',
] as const;

export interface ReportProgressSummary {
  stepIndex: number;
  percent: number;
  stageLabel: DocumentStage;
  downloadUnlocked: boolean;
  isTerminalNegative: boolean;
  statusDescription: string;
}

export type InfoTabFilter = 'all' | 'in_progress' | 'ready';

export function getReportProgressSummary(
  status: OrderStatus | string,
  hasApprovedDelivery: boolean,
): ReportProgressSummary {
  const meta = ORDER_STATUS_META[status as OrderStatus];
  const stageLabel = mapOrderStatusToDocumentStage(status);
  const stepIndex = meta?.stepIndex ?? 0;
  const isTerminalNegative =
    status === 'ELIGIBILITY_REJECTED' ||
    status === 'CANCELLED' ||
    status === 'REFUND_PENDING' ||
    status === 'REFUNDED';
  const downloadUnlocked =
    (status === 'APPROVED' || status === 'DELIVERED') && Boolean(hasApprovedDelivery);

  let percent = 0;
  if (!isTerminalNegative) {
    if (status === 'DELIVERED' || downloadUnlocked) {
      percent = 100;
    } else if (status === 'APPLIED') {
      percent = 10;
    } else if (stepIndex <= 0) {
      percent = 20;
    } else if (stepIndex === 1) {
      percent = 35;
    } else if (stepIndex === 2) {
      percent = 55;
    } else if (stepIndex === 3) {
      percent = 78;
    } else if (stepIndex >= 4) {
      percent = 95;
    }
  }

  return {
    stepIndex,
    percent,
    stageLabel,
    downloadUnlocked,
    isTerminalNegative,
    statusDescription:
      meta?.description || 'Tracking your custom report progress in real time.',
  };
}

export function filterCustomerReportOrders<
  T extends { status: OrderStatus | string; approved_delivery_id?: number | null },
>(orders: T[], filter: InfoTabFilter): T[] {
  if (filter === 'all') return orders;
  if (filter === 'ready') {
    return orders.filter(
      (o) =>
        (o.status === 'APPROVED' || o.status === 'DELIVERED') &&
        Boolean(o.approved_delivery_id),
    );
  }
  return orders.filter(
    (o) =>
      o.status === 'PAID' ||
      o.status === 'IN_PROGRESS' ||
      o.status === 'PDF_UPLOADED' ||
      o.status === 'UNDER_REVIEW' ||
      o.status === 'REVISION_REQUIRED',
  );
}

export const DOCUMENT_STAGES = [
  'Applied',
  'Pending Payment',
  'Queued',
  'In Progress',
  'Under Review',
  'Revision Required',
  'Ready',
  'Delivered',
  'Not Eligible',
  'Cancelled',
  'Refunded',
] as const;

export type DocumentStage = (typeof DOCUMENT_STAGES)[number];

export type AdminNotificationType = 'new_order' | 'payment_submitted' | 'revision_requested';

const SAFE_ID_PATTERN = /[^A-Za-z0-9_-]/g;

export function sanitizeFirestoreId(raw: string, fallback = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(SAFE_ID_PATTERN, '_')
    .slice(0, 120);
  if (cleaned.length >= 3) return cleaned;
  return `${fallback}_${cleaned || 'item'}`.slice(0, 120);
}

export function mapOrderStatusToDocumentStage(status: OrderStatus | string): DocumentStage {
  switch (status) {
    case 'APPLIED':
      return 'Applied';
    case 'PENDING_PAYMENT':
      return 'Pending Payment';
    case 'PAID':
      return 'Queued';
    case 'IN_PROGRESS':
      return 'In Progress';
    case 'PDF_UPLOADED':
    case 'UNDER_REVIEW':
      return 'Under Review';
    case 'REVISION_REQUIRED':
      return 'Revision Required';
    case 'APPROVED':
      return 'Ready';
    case 'DELIVERED':
      return 'Delivered';
    case 'ELIGIBILITY_REJECTED':
      return 'Not Eligible';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REFUND_PENDING':
    case 'REFUNDED':
      return 'Refunded';
    default:
      return 'In Progress';
  }
}

export function isPaymentRequestedTransition(
  prevStatusOrStage: string | null | undefined,
  nextStatusOrStage: string | null | undefined,
): boolean {
  const nextStage = isDocumentStage(nextStatusOrStage)
    ? nextStatusOrStage
    : mapOrderStatusToDocumentStage(String(nextStatusOrStage || ''));
  if (nextStage !== 'Pending Payment') return false;

  if (!prevStatusOrStage) return true;
  const prevStage = isDocumentStage(prevStatusOrStage)
    ? prevStatusOrStage
    : mapOrderStatusToDocumentStage(prevStatusOrStage);

  return prevStage === 'Applied' || prevStage === 'Not Eligible';
}

export function isReadyStatusTransition(
  prevStatusOrStage: string | null | undefined,
  nextStatusOrStage: string | null | undefined,
): boolean {
  const nextStage = isDocumentStage(nextStatusOrStage)
    ? nextStatusOrStage
    : mapOrderStatusToDocumentStage(String(nextStatusOrStage || ''));
  if (nextStage !== 'Ready') return false;

  if (!prevStatusOrStage) return true;
  const prevStage = isDocumentStage(prevStatusOrStage)
    ? prevStatusOrStage
    : mapOrderStatusToDocumentStage(prevStatusOrStage);

  return prevStage !== 'Ready' && prevStage !== 'Delivered';
}

export function isDocumentStage(val: string | null | undefined): val is DocumentStage {
  return Boolean(val && (DOCUMENT_STAGES as readonly string[]).includes(val));
}

export function isWorkingDocumentStage(stage: DocumentStage): boolean {
  return stage === 'Queued' || stage === 'In Progress' || stage === 'Under Review';
}

function clampText(value: unknown, maxLen: number, fallback = ''): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function normalizeEmail(email: unknown): string {
  const cleaned = String(email ?? '').trim().toLowerCase().slice(0, 180);
  return cleaned.length >= 5 && cleaned.includes('@') ? cleaned : 'customer@projectmarket.in';
}

export interface SanitizedOrderStatusFields {
  orderNumber: string;
  backendOrderId: number;
  customerUid: string;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  status: OrderStatus;
  documentStage: DocumentStage;
  previousStage: string;
  amountPaise: number;
  isFreeEdit: boolean;
  updatedByRole: 'customer' | 'admin' | 'system';
  note: string;
}

export function sanitizeOrderStatusPayload(input: {
  orderNumber: string;
  backendOrderId: number;
  customerUid?: string | null;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  status: OrderStatus;
  previousStage?: string;
  amountPaise: number;
  isFreeEdit?: boolean;
  updatedByRole: 'customer' | 'admin' | 'system';
  note?: string;
}): SanitizedOrderStatusFields {
  const orderNumber = sanitizeFirestoreId(input.orderNumber, 'PM-ORDER').slice(0, 40);
  const rawUid = String(input.customerUid || '').trim().replace(SAFE_ID_PATTERN, '');
  const customerUid = rawUid.length >= 1 ? rawUid.slice(0, 128) : 'unlinked';
  const backendOrderId = Math.max(1, Math.trunc(Number(input.backendOrderId) || 1));
  const amountPaise = Math.max(0, Math.trunc(Number(input.amountPaise) || 0));

  return {
    orderNumber,
    backendOrderId,
    customerUid,
    customerEmail: normalizeEmail(input.customerEmail),
    customerName: clampText(input.customerName, 120, 'Customer'),
    serviceTitle: clampText(input.serviceTitle, 180, 'Academic Project Report'),
    projectTitle: clampText(input.projectTitle, 200, 'Custom PDF Document'),
    status: input.status,
    documentStage: mapOrderStatusToDocumentStage(input.status),
    previousStage: clampText(input.previousStage, 40, ''),
    amountPaise,
    isFreeEdit: Boolean(input.isFreeEdit),
    updatedByRole: input.updatedByRole,
    note: clampText(input.note, 500, ''),
  };
}

export interface SanitizedAdminNotificationFields {
  notificationId: string;
  type: AdminNotificationType;
  orderNumber: string;
  backendOrderId: number;
  customerUid: string;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  message: string;
  isRead: false;
}

export function sanitizeAdminNotificationPayload(input: {
  notificationId: string;
  type: AdminNotificationType;
  orderNumber: string;
  backendOrderId: number;
  customerUid?: string | null;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit?: boolean;
  message: string;
}): SanitizedAdminNotificationFields {
  const rawUid = String(input.customerUid || '').trim().replace(SAFE_ID_PATTERN, '');
  return {
    notificationId: sanitizeFirestoreId(input.notificationId, 'adm_notif'),
    type: input.type,
    orderNumber: sanitizeFirestoreId(input.orderNumber, 'PM-ORDER').slice(0, 40),
    backendOrderId: Math.max(1, Math.trunc(Number(input.backendOrderId) || 1)),
    customerUid: rawUid.length >= 1 ? rawUid.slice(0, 128) : 'unlinked',
    customerEmail: normalizeEmail(input.customerEmail),
    customerName: clampText(input.customerName, 120, 'Customer'),
    serviceTitle: clampText(input.serviceTitle, 180, 'Academic Project Report'),
    projectTitle: clampText(input.projectTitle, 200, 'Custom PDF Document'),
    amountPaise: Math.max(0, Math.trunc(Number(input.amountPaise) || 0)),
    isFreeEdit: Boolean(input.isFreeEdit),
    message: clampText(input.message, 400, 'New customer order received.'),
    isRead: false,
  };
}

export interface SanitizedCustomerNotificationFields {
  notificationId: string;
  orderNumber: string;
  backendOrderId: number;
  customerUid: string;
  customerEmail: string;
  projectTitle: string;
  fromStage: string;
  toStage: string;
  status: OrderStatus;
  message: string;
  isRead: false;
}

export function sanitizeCustomerNotificationPayload(input: {
  notificationId: string;
  orderNumber: string;
  backendOrderId: number;
  customerUid?: string | null;
  customerEmail: string;
  projectTitle: string;
  fromStage: string;
  toStage: string;
  status: OrderStatus;
  message: string;
}): SanitizedCustomerNotificationFields {
  const rawUid = String(input.customerUid || '').trim().replace(SAFE_ID_PATTERN, '');
  return {
    notificationId: sanitizeFirestoreId(input.notificationId, 'cust_notif'),
    orderNumber: sanitizeFirestoreId(input.orderNumber, 'PM-ORDER').slice(0, 40),
    backendOrderId: Math.max(1, Math.trunc(Number(input.backendOrderId) || 1)),
    customerUid: rawUid.length >= 1 ? rawUid.slice(0, 128) : 'unlinked',
    customerEmail: normalizeEmail(input.customerEmail),
    projectTitle: clampText(input.projectTitle, 200, 'Custom PDF Document'),
    fromStage: clampText(input.fromStage, 40, 'In Progress'),
    toStage: clampText(input.toStage, 40, 'Ready'),
    status: input.status,
    message: clampText(input.message, 400, 'Your document is now Ready for download.'),
    isRead: false,
  };
}

const PAID_OR_BEYOND_STATUSES = new Set<string>([
  'PAID',
  'IN_PROGRESS',
  'PDF_UPLOADED',
  'UNDER_REVIEW',
  'REVISION_REQUIRED',
  'APPROVED',
  'DELIVERED',
]);

export function canCustomerCreateOrderInFirestore(
  existingDoc: { status?: string; backendOrderId?: number } | null | undefined,
  nextStatus: OrderStatus | string,
  nextBackendOrderId: number,
): { action: 'create' | 'already_synced' | 'skip' } {
  if (!existingDoc) {
    return { action: 'create' };
  }
  if (
    Number(existingDoc.backendOrderId) === Number(nextBackendOrderId) &&
    String(existingDoc.status || '') === String(nextStatus)
  ) {
    return { action: 'already_synced' };
  }
  return { action: 'skip' };
}

export function canCustomerConfirmPaymentInFirestore(
  existingDoc: { status?: string } | null | undefined,
): { action: 'update_to_paid' | 'already_paid' | 'skip' } {
  if (!existingDoc) {
    return { action: 'skip' };
  }
  const existingStatus = String(existingDoc.status || '');
  if (PAID_OR_BEYOND_STATUSES.has(existingStatus)) {
    return { action: 'already_paid' };
  }
  if (existingStatus === 'PENDING_PAYMENT') {
    return { action: 'update_to_paid' };
  }
  return { action: 'skip' };
}

function parseSqliteOrIsoTimestampMs(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function shouldApplyFirestoreOrderOverlay(
  firestoreDoc: { backendOrderId: number; updatedAtMs: number; status: OrderStatus | string },
  sqliteOrder: { id: number; status: OrderStatus | string; created_at?: string | null },
): boolean {
  if (
    Number(firestoreDoc.backendOrderId) > 0 &&
    Number(sqliteOrder.id) > 0 &&
    Number(firestoreDoc.backendOrderId) !== Number(sqliteOrder.id)
  ) {
    return false;
  }
  const sqliteCreatedMs = parseSqliteOrIsoTimestampMs(sqliteOrder.created_at);
  if (sqliteCreatedMs !== null && Number(firestoreDoc.updatedAtMs) > 0) {
    if (Number(firestoreDoc.updatedAtMs) < sqliteCreatedMs - 120_000) {
      return false;
    }
  }
  return true;
}

export function shouldAttachAdminFirestoreListeners(params: {
  authLoading: boolean;
  isOwnerUser: boolean;
  isVerifiedFirebaseUser: boolean;
  isFirebaseAdmin: boolean;
  firestoreReachable: boolean;
  firebaseEmail?: string | null;
  backendEmail?: string | null;
}): boolean {
  if (
    params.authLoading ||
    !params.isOwnerUser ||
    !params.isVerifiedFirebaseUser ||
    !params.isFirebaseAdmin ||
    !params.firestoreReachable
  ) {
    return false;
  }
  const fbEmail = String(params.firebaseEmail || '').trim().toLowerCase();
  const beEmail = String(params.backendEmail || '').trim().toLowerCase();
  return Boolean(fbEmail && beEmail && fbEmail === beEmail);
}

export function shouldAttachCustomerFirestoreListeners(params: {
  authLoading: boolean;
  hasBackendUser: boolean;
  isVerifiedFirebaseUser: boolean;
  firestoreReachable: boolean;
  firebaseUid?: string | null;
  firebaseEmail?: string | null;
}): boolean {
  if (
    params.authLoading ||
    !params.hasBackendUser ||
    !params.isVerifiedFirebaseUser ||
    !params.firestoreReachable
  ) {
    return false;
  }
  return Boolean(String(params.firebaseUid || '').trim() && String(params.firebaseEmail || '').trim());
}
