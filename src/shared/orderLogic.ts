export const ORDER_STATUSES = [
  'APPLIED',
  'PENDING_PAYMENT',
  'PAID',
  'IN_PROGRESS',
  'PDF_UPLOADED',
  'UNDER_REVIEW',
  'REVISION_REQUIRED',
  'APPROVED',
  'DELIVERED',
  'ELIGIBILITY_REJECTED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type ActorRole = 'customer' | 'admin' | 'system';

export interface StatusMeta {
  label: string;
  description: string;
  tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  stepIndex: number; // 0..5 for tracking timeline, -1 for terminal cancellation/rejection/refund
}

export const ORDER_STATUS_META: Record<OrderStatus, StatusMeta> = {
  APPLIED: {
    label: 'Applied · Eligibility Review',
    description:
      'Application submitted. The storefront owner will verify your eligibility before requesting payment.',
    tone: 'info',
    stepIndex: 0,
  },
  PENDING_PAYMENT: {
    label: 'Eligible · Payment Requested',
    description:
      'Eligibility approved by storefront owner. Complete payment via Razorpay or any UPI app to start manual production.',
    tone: 'warning',
    stepIndex: 0,
  },
  PAID: {
    label: 'Paid & Queued',
    description: 'Payment verified. Your requirements are queued for manual specialist review.',
    tone: 'info',
    stepIndex: 1,
  },
  IN_PROGRESS: {
    label: 'In Progress',
    description: 'Our specialist is manually authoring and formatting your custom PDF.',
    tone: 'info',
    stepIndex: 2,
  },
  PDF_UPLOADED: {
    label: 'Draft PDF Uploaded',
    description: 'Initial PDF draft has been uploaded internally and awaits quality review.',
    tone: 'info',
    stepIndex: 3,
  },
  UNDER_REVIEW: {
    label: 'Under Quality Review',
    description: 'Administrator is inspecting layout, citations, and formatting before release.',
    tone: 'info',
    stepIndex: 3,
  },
  REVISION_REQUIRED: {
    label: 'Revision Requested',
    description: 'Revisions are being applied before final administrator approval.',
    tone: 'warning',
    stepIndex: 2,
  },
  APPROVED: {
    label: 'Ready',
    description: 'Administrator approved your final PDF. Your document is Ready for download.',
    tone: 'success',
    stepIndex: 4,
  },
  DELIVERED: {
    label: 'Delivered',
    description: 'Approved PDF delivered securely and logged in your account.',
    tone: 'success',
    stepIndex: 5,
  },
  ELIGIBILITY_REJECTED: {
    label: 'Not Eligible',
    description: 'Application was declined after storefront owner eligibility review. No payment was charged.',
    tone: 'danger',
    stepIndex: -1,
  },
  CANCELLED: {
    label: 'Cancelled',
    description: 'Order was cancelled before fulfilment.',
    tone: 'danger',
    stepIndex: -1,
  },
  REFUND_PENDING: {
    label: 'Refund Pending',
    description: 'Refund initiated and awaiting settlement.',
    tone: 'warning',
    stepIndex: -1,
  },
  REFUNDED: {
    label: 'Refunded',
    description: 'INR payment has been refunded.',
    tone: 'neutral',
    stepIndex: -1,
  },
};

const ADMIN_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  APPLIED: ['PENDING_PAYMENT', 'ELIGIBILITY_REJECTED', 'CANCELLED'],
  PENDING_PAYMENT: ['CANCELLED', 'ELIGIBILITY_REJECTED'],
  PAID: ['IN_PROGRESS', 'PDF_UPLOADED', 'CANCELLED', 'REFUND_PENDING'],
  IN_PROGRESS: ['PDF_UPLOADED', 'UNDER_REVIEW', 'REVISION_REQUIRED', 'CANCELLED', 'REFUND_PENDING'],
  PDF_UPLOADED: ['UNDER_REVIEW', 'APPROVED', 'REVISION_REQUIRED', 'IN_PROGRESS'],
  UNDER_REVIEW: ['APPROVED', 'REVISION_REQUIRED', 'IN_PROGRESS', 'PDF_UPLOADED'],
  REVISION_REQUIRED: ['IN_PROGRESS', 'PDF_UPLOADED', 'UNDER_REVIEW', 'REFUND_PENDING'],
  APPROVED: ['DELIVERED', 'REVISION_REQUIRED', 'REFUND_PENDING'],
  DELIVERED: ['REVISION_REQUIRED', 'REFUND_PENDING'],
  ELIGIBILITY_REJECTED: ['PENDING_PAYMENT'],
  CANCELLED: [],
  REFUND_PENDING: ['REFUNDED'],
  REFUNDED: [],
};

const CUSTOMER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  APPLIED: ['CANCELLED'],
  PENDING_PAYMENT: ['CANCELLED'],
  PAID: [],
  IN_PROGRESS: [],
  PDF_UPLOADED: [],
  UNDER_REVIEW: [],
  REVISION_REQUIRED: [],
  APPROVED: ['REVISION_REQUIRED'],
  DELIVERED: ['REVISION_REQUIRED'],
  ELIGIBILITY_REJECTED: [],
  CANCELLED: [],
  REFUND_PENDING: [],
  REFUNDED: [],
};

const SYSTEM_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  APPLIED: ['CANCELLED'],
  PENDING_PAYMENT: ['PAID', 'CANCELLED'],
  PAID: ['REFUND_PENDING', 'REFUNDED'],
  IN_PROGRESS: ['REFUND_PENDING', 'REFUNDED'],
  PDF_UPLOADED: ['REFUND_PENDING', 'REFUNDED'],
  UNDER_REVIEW: ['REFUND_PENDING', 'REFUNDED'],
  REVISION_REQUIRED: ['REFUND_PENDING', 'REFUNDED'],
  APPROVED: ['DELIVERED', 'REFUND_PENDING', 'REFUNDED'],
  DELIVERED: ['REFUND_PENDING', 'REFUNDED'],
  ELIGIBILITY_REJECTED: [],
  CANCELLED: [],
  REFUND_PENDING: ['REFUNDED'],
  REFUNDED: [],
};

export function isOrderPrePaymentEditable(status: OrderStatus | string): boolean {
  return status === 'APPLIED' || status === 'PENDING_PAYMENT';
}

export function isOrderPaidOrBeyond(status: OrderStatus | string): boolean {
  return (
    status === 'PAID' ||
    status === 'IN_PROGRESS' ||
    status === 'PDF_UPLOADED' ||
    status === 'UNDER_REVIEW' ||
    status === 'REVISION_REQUIRED' ||
    status === 'APPROVED' ||
    status === 'DELIVERED'
  );
}

export function canTransitionOrderStatus(
  from: OrderStatus,
  to: OrderStatus,
  actor: ActorRole,
): boolean {
  if (from === to) return false;
  if (actor === 'admin') {
    return ADMIN_TRANSITIONS[from]?.includes(to) ?? false;
  }
  if (actor === 'customer') {
    return CUSTOMER_TRANSITIONS[from]?.includes(to) ?? false;
  }
  return SYSTEM_TRANSITIONS[from]?.includes(to) ?? false;
}

export function getNextAllowedStatuses(from: OrderStatus, actor: ActorRole): OrderStatus[] {
  if (actor === 'admin') return ADMIN_TRANSITIONS[from] ?? [];
  if (actor === 'customer') return CUSTOMER_TRANSITIONS[from] ?? [];
  return SYSTEM_TRANSITIONS[from] ?? [];
}

export function isCustomerDownloadAllowed(params: {
  orderStatus: OrderStatus;
  deliveryExists: boolean;
  deliveryRevoked: boolean;
  versionReviewStatus: 'pending_review' | 'approved' | 'revision_required' | 'rejected' | null;
}): boolean {
  if (params.orderStatus !== 'APPROVED' && params.orderStatus !== 'DELIVERED') {
    return false;
  }
  if (!params.deliveryExists || params.deliveryRevoked) {
    return false;
  }
  return params.versionReviewStatus === 'approved';
}

export function formatINR(amountInRupees: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amountInRupees);
}

export function formatINRFromPaise(amountPaise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: amountPaise % 100 === 0 ? 0 : 2,
  }).format(amountPaise / 100);
}

export function formatPriceDisplay(priceInr: number): string {
  if (Number(priceInr) === 0) return 'Free (₹0)';
  return formatINR(priceInr);
}

export function formatAmountDisplayFromPaise(amountPaise: number): string {
  if (Number(amountPaise) === 0) return 'Free (₹0)';
  return formatINRFromPaise(amountPaise);
}

export function paiseFromInr(priceInr: number): number {
  if (!Number.isFinite(priceInr) || priceInr < 0) {
    throw new Error('Price must be a non-negative INR amount');
  }
  return Math.round(priceInr * 100);
}

export const DEFAULT_ATTACHMENT_LIMITS = {
  maxFiles: 5,
  maxFileSizeMb: 10,
  maxFileSizeBytes: 10 * 1024 * 1024,
  allowedExtensions: ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png'] as const,
};

function detectForbiddenExecutableOrScript(bytes: Uint8Array): string | null {
  // Windows PE (MZ) or Linux ELF executables
  if (
    (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) ||
    (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46)
  ) {
    return 'Executable binaries are strictly prohibited.';
  }

  // Mach-O 32/64 & universal fat binaries
  if (bytes.length >= 4) {
    const u32 =
      ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    if (
      u32 === 0xfeedface ||
      u32 === 0xfeedfacf ||
      u32 === 0xcefaedfe ||
      u32 === 0xcffaedfe ||
      u32 === 0xcafebabe
    ) {
      return 'Executable binaries are strictly prohibited.';
    }
  }

  // Unix shell / script shebang (#!)
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) {
    return 'Script files are strictly prohibited.';
  }

  // Active HTML / SVG / script markup inside leading header bytes
  const headText = new TextDecoder('latin1')
    .decode(bytes.subarray(0, Math.min(bytes.length, 512)))
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<svg') ||
    (headText.startsWith('<?xml') && headText.includes('<svg'))
  ) {
    return 'Active HTML, SVG, or script payloads are strictly prohibited.';
  }

  return null;
}

export function validatePdfBytes(bytes: Uint8Array): { valid: boolean; reason?: string } {
  if (bytes.length < 16) {
    return { valid: false, reason: 'File is too small to be a valid PDF document.' };
  }
  const forbidden = detectForbiddenExecutableOrScript(bytes);
  if (forbidden) {
    return { valid: false, reason: forbidden };
  }
  // Check %PDF- magic header (0x25 0x50 0x44 0x46 0x2D)
  const hasPdfHeader =
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  if (!hasPdfHeader) {
    return { valid: false, reason: 'Invalid PDF signature: file header must begin with %PDF-.' };
  }
  // Check for %%EOF marker in the tail 4096 bytes
  const tailStart = Math.max(0, bytes.length - 4096);
  const tailText = new TextDecoder('latin1').decode(bytes.subarray(tailStart));
  if (!tailText.includes('%%EOF')) {
    return { valid: false, reason: 'Corrupted or truncated PDF: missing %%EOF trailer.' };
  }
  return { valid: true };
}

export function validateAttachmentBytes(
  bytes: Uint8Array,
  extension: string,
): { valid: boolean; detectedType?: string; reason?: string } {
  if (bytes.length === 0) {
    return { valid: false, reason: 'Empty files are not allowed.' };
  }
  const forbidden = detectForbiddenExecutableOrScript(bytes);
  if (forbidden) {
    return { valid: false, reason: forbidden };
  }

  const ext = extension.toLowerCase();
  if (ext === '.pdf') {
    const res = validatePdfBytes(bytes);
    return res.valid ? { valid: true, detectedType: 'application/pdf' } : res;
  }
  if (ext === '.png') {
    const isPng =
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    return isPng
      ? { valid: true, detectedType: 'image/png' }
      : { valid: false, reason: 'File signature does not match PNG.' };
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    return isJpeg
      ? { valid: true, detectedType: 'image/jpeg' }
      : { valid: false, reason: 'File signature does not match JPEG.' };
  }
  if (ext === '.docx') {
    const isZip =
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04;
    return isZip
      ? {
          valid: true,
          detectedType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }
      : { valid: false, reason: 'File signature does not match DOCX.' };
  }
  if (ext === '.doc') {
    // Legacy Microsoft Word (.doc) uses OLE2 Compound File header: D0 CF 11 E0 A1 B1 1A E1
    const isOle2 =
      bytes.length >= 8 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 &&
      bytes[5] === 0xb1 &&
      bytes[6] === 0x1a &&
      bytes[7] === 0xe1;
    return isOle2
      ? { valid: true, detectedType: 'application/msword' }
      : { valid: false, reason: 'File signature does not match DOC.' };
  }
  return {
    valid: false,
    reason: 'Unsupported attachment type. Allowed: PDF, DOCX, DOC, JPG, PNG.',
  };
}

export interface ProductCustomField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'radio' | 'number' | 'date';
  required: boolean;
  placeholder?: string;
  options?: string[];
}

export function isAcademicCategory(categorySlug: string | undefined | null): boolean {
  return String(categorySlug || '').trim().toLowerCase() === 'academic-project-reports';
}

export function isEditDocumentCategory(categorySlug: string | undefined | null): boolean {
  return String(categorySlug || '').trim().toLowerCase() === 'edit-document';
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 180) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

function sanitizeEmailSegment(raw: string, maxLen: number): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen)
    .replace(/^_+|_+$/g, '');
}

function shortEmailHash(email: string): string {
  let hash = 2166136261;
  for (let i = 0; i < email.length; i += 1) {
    hash ^= email.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(4, '0').slice(0, 6);
}

/**
 * Derives a URL-safe, Firestore-safe order prefix from a customer's email address.
 * Format: PM-<LOCAL_SLUG>-<DOMAIN_SLUG>
 */
export function buildEmailOrderPrefix(customerEmail: string): string {
  const normalized = String(customerEmail || '').trim().toLowerCase();
  const atIdx = normalized.indexOf('@');
  const rawLocal = atIdx > 0 ? normalized.slice(0, atIdx) : normalized;
  const rawDomain = atIdx > 0 ? normalized.slice(atIdx + 1) : '';
  const domainMain = rawDomain.split('.')[0] || rawDomain;

  const localSlug =
    sanitizeEmailSegment(rawLocal, 16) || `USR${shortEmailHash(normalized || 'guest')}`;
  const domainSlug = sanitizeEmailSegment(domainMain, 6) || 'MAIL';

  return `PM-${localSlug}-${domainSlug}`;
}

/**
 * Generates a unique order number derived from the customer's email address.
 * Keeps output strictly within ^[A-Za-z0-9_-]+$ and <= 32 chars for Firestore ID & PDF filename compatibility.
 */
export function buildEmailBasedOrderNumber(
  customerEmail: string,
  existingOrderNumbers: readonly string[] = [],
): string {
  const prefix = buildEmailOrderPrefix(customerEmail);
  const existingSet = new Set(
    existingOrderNumbers.map((ord) => String(ord || '').trim().toUpperCase()),
  );

  let maxSeq = 0;
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const seqPattern = new RegExp(`^${escapedPrefix}-(\\d+)$`);
  for (const existing of existingSet) {
    const match = existing.match(seqPattern);
    if (match) {
      const seqNum = Number.parseInt(match[1], 10);
      if (Number.isInteger(seqNum) && seqNum > maxSeq) {
        maxSeq = seqNum;
      }
    }
  }

  let candidateSeq = maxSeq + 1;
  while (true) {
    const seqStr = String(candidateSeq).padStart(2, '0');
    const candidate = `${prefix}-${seqStr}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
    candidateSeq += 1;
  }
}

export function isEmailLookupQuery(value: string): boolean {
  const trimmed = String(value || '').trim();
  return trimmed.includes('@') && isValidEmailAddress(trimmed);
}

const DISALLOWED_MARKSHEET_KEY_PATTERN = /marksheet|mark_sheet|academic_result|grade_card|transcript/i;

export interface CustomerOrderValidationInput {
  categorySlug: string;
  customerFullName: string;
  customerEmail: string;
  enrollmentNumber?: string;
  referenceOrderNumber?: string;
  projectTitle: string;
  instructions?: string;
  deadlineDate?: string;
  schemaFields: ProductCustomField[];
  customFields: Record<string, string>;
}

export function validateCustomerOrderSubmission(input: CustomerOrderValidationInput): {
  valid: boolean;
  error?: string;
  normalized: {
    customerFullName: string;
    customerEmail: string;
    enrollmentNumber: string;
    referenceOrderNumber: string;
    projectTitle: string;
    instructions: string;
    deadlineDate: string;
    customFields: Record<string, string>;
  };
} {
  const customerFullName = input.customerFullName.trim();
  const customerEmail = input.customerEmail.trim().toLowerCase();
  const academic = isAcademicCategory(input.categorySlug);
  const editDocument = isEditDocumentCategory(input.categorySlug);
  const enrollmentNumber = (academic || editDocument) ? String(input.enrollmentNumber || '').trim() : '';
  const referenceOrderNumber = editDocument ? String(input.referenceOrderNumber || '').trim().toUpperCase() : '';
  const projectTitle = input.projectTitle.trim();
  const instructions = String(input.instructions || '').trim();
  const deadlineDate = String(input.deadlineDate || '').trim();

  const makeNormalized = (custom: Record<string, string> = {}) => ({
    customerFullName,
    customerEmail,
    enrollmentNumber,
    referenceOrderNumber,
    projectTitle,
    instructions,
    deadlineDate,
    customFields: custom,
  });

  if (customerFullName.length < 2 || customerFullName.length > 120) {
    return {
      valid: false,
      error: 'Full Name is required (between 2 and 120 characters).',
      normalized: makeNormalized(),
    };
  }

  if (!isValidEmailAddress(customerEmail)) {
    return {
      valid: false,
      error: 'Please provide a valid Email Address.',
      normalized: makeNormalized(),
    };
  }

  if (academic && enrollmentNumber.length === 0) {
    return {
      valid: false,
      error: 'Student Enrollment Number is compulsory for Academic Project Reports.',
      normalized: makeNormalized(),
    };
  }

  if ((academic || editDocument) && enrollmentNumber.length > 64) {
    return {
      valid: false,
      error: 'Student Enrollment Number must be 64 characters or fewer.',
      normalized: makeNormalized(),
    };
  }

  if (editDocument && !referenceOrderNumber) {
    return {
      valid: false,
      error: 'Please select your paid and received Academic Project Report order number.',
      normalized: makeNormalized(),
    };
  }

  if (projectTitle.length < 3 || projectTitle.length > 180) {
    return {
      valid: false,
      error: 'Document / Project Title is required (at least 3 characters).',
      normalized: makeNormalized(),
    };
  }

  if (deadlineDate && !/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)) {
    return {
      valid: false,
      error: 'Preferred Deadline must be a valid date (YYYY-MM-DD).',
      normalized: makeNormalized(),
    };
  }

  if (instructions.length > 6000) {
    return {
      valid: false,
      error: 'Detailed Instructions & Scope must be 6000 characters or fewer.',
      normalized: makeNormalized(),
    };
  }

  const sanitizedCustom: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.customFields || {})) {
    if (DISALLOWED_MARKSHEET_KEY_PATTERN.test(k)) continue;
    sanitizedCustom[String(k).slice(0, 80)] = String(v ?? '').trim().slice(0, 2000);
  }
  if (editDocument && referenceOrderNumber) {
    sanitizedCustom.reference_academic_order = referenceOrderNumber;
  }

  for (const field of input.schemaFields) {
    if (DISALLOWED_MARKSHEET_KEY_PATTERN.test(field.key)) continue;
    const val = String(sanitizedCustom[field.key] || '').trim();
    if (field.required && !val) {
      return {
        valid: false,
        error: `Required field missing: ${field.label}`,
        normalized: makeNormalized(sanitizedCustom),
      };
    }
    if (val && (field.type === 'select' || field.type === 'radio') && field.options?.length) {
      if (!field.options.includes(val)) {
        return {
          valid: false,
          error: `Invalid selection for ${field.label}.`,
          normalized: makeNormalized(sanitizedCustom),
        };
      }
    }
  }

  return {
    valid: true,
    normalized: makeNormalized(sanitizedCustom),
  };
}
