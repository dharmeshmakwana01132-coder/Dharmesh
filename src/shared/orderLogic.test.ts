import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmailBasedOrderNumber,
  buildEmailOrderPrefix,
  canTransitionOrderStatus,
  formatAmountDisplayFromPaise,
  formatINR,
  formatPriceDisplay,
  isAcademicCategory,
  isCustomerDownloadAllowed,
  isEditDocumentCategory,
  isEmailLookupQuery,
  isOrderPaidOrBeyond,
  isOrderPrePaymentEditable,
  isValidEmailAddress,
  paiseFromInr,
  validateAttachmentBytes,
  validateCustomerOrderSubmission,
  validatePdfBytes,
  type ProductCustomField,
} from './orderLogic';

test('order state machine enforces apply-first eligibility gate and manual fulfilment flow', () => {
  // Customers and payment system CANNOT bypass owner eligibility approval from APPLIED
  assert.equal(canTransitionOrderStatus('APPLIED', 'PAID', 'system'), false);
  assert.equal(canTransitionOrderStatus('APPLIED', 'PAID', 'customer'), false);
  assert.equal(canTransitionOrderStatus('APPLIED', 'PENDING_PAYMENT', 'customer'), false);
  assert.equal(canTransitionOrderStatus('APPLIED', 'PENDING_PAYMENT', 'system'), false);
  // Only admin can approve eligibility (APPLIED -> PENDING_PAYMENT) or reject eligibility
  assert.equal(canTransitionOrderStatus('APPLIED', 'PENDING_PAYMENT', 'admin'), true);
  assert.equal(canTransitionOrderStatus('APPLIED', 'ELIGIBILITY_REJECTED', 'admin'), true);
  assert.equal(canTransitionOrderStatus('ELIGIBILITY_REJECTED', 'PENDING_PAYMENT', 'admin'), true);
  // Payment transitions PENDING_PAYMENT -> PAID via system only after eligibility approval
  assert.equal(canTransitionOrderStatus('PENDING_PAYMENT', 'PAID', 'system'), true);
  // Customer cannot mark own order PAID or APPROVED
  assert.equal(canTransitionOrderStatus('PENDING_PAYMENT', 'PAID', 'customer'), false);
  assert.equal(canTransitionOrderStatus('IN_PROGRESS', 'APPROVED', 'customer'), false);
  // Admin workflow: PAID -> IN_PROGRESS -> PDF_UPLOADED -> UNDER_REVIEW -> APPROVED -> DELIVERED
  assert.equal(canTransitionOrderStatus('PAID', 'IN_PROGRESS', 'admin'), true);
  assert.equal(canTransitionOrderStatus('IN_PROGRESS', 'PDF_UPLOADED', 'admin'), true);
  assert.equal(canTransitionOrderStatus('PDF_UPLOADED', 'UNDER_REVIEW', 'admin'), true);
  assert.equal(canTransitionOrderStatus('UNDER_REVIEW', 'APPROVED', 'admin'), true);
  assert.equal(canTransitionOrderStatus('APPROVED', 'DELIVERED', 'admin'), true);
  // Customer can request revision only after APPROVED or DELIVERED
  assert.equal(canTransitionOrderStatus('APPROVED', 'REVISION_REQUIRED', 'customer'), true);
  assert.equal(canTransitionOrderStatus('DELIVERED', 'REVISION_REQUIRED', 'customer'), true);
  assert.equal(canTransitionOrderStatus('PAID', 'REVISION_REQUIRED', 'customer'), false);
  // Terminal statuses cannot transition arbitrarily
  assert.equal(canTransitionOrderStatus('REFUNDED', 'PAID', 'admin'), false);
  // Predicates distinguish APPLIED / PENDING_PAYMENT from paid production orders
  assert.equal(isOrderPrePaymentEditable('APPLIED'), true);
  assert.equal(isOrderPrePaymentEditable('PENDING_PAYMENT'), true);
  assert.equal(isOrderPrePaymentEditable('PAID'), false);
  assert.equal(isOrderPaidOrBeyond('APPLIED'), false);
  assert.equal(isOrderPaidOrBeyond('PENDING_PAYMENT'), false);
  assert.equal(isOrderPaidOrBeyond('ELIGIBILITY_REJECTED'), false);
  assert.equal(isOrderPaidOrBeyond('PAID'), true);
});

test('customer download gate blocks unapproved or revoked assets', () => {
  assert.equal(
    isCustomerDownloadAllowed({
      orderStatus: 'PDF_UPLOADED',
      deliveryExists: false,
      deliveryRevoked: false,
      versionReviewStatus: 'pending_review',
    }),
    false,
  );
  assert.equal(
    isCustomerDownloadAllowed({
      orderStatus: 'APPROVED',
      deliveryExists: true,
      deliveryRevoked: false,
      versionReviewStatus: 'pending_review',
    }),
    false,
  );
  assert.equal(
    isCustomerDownloadAllowed({
      orderStatus: 'APPROVED',
      deliveryExists: true,
      deliveryRevoked: true,
      versionReviewStatus: 'approved',
    }),
    false,
  );
  assert.equal(
    isCustomerDownloadAllowed({
      orderStatus: 'APPROVED',
      deliveryExists: true,
      deliveryRevoked: false,
      versionReviewStatus: 'approved',
    }),
    true,
  );
  assert.equal(
    isCustomerDownloadAllowed({
      orderStatus: 'DELIVERED',
      deliveryExists: true,
      deliveryRevoked: false,
      versionReviewStatus: 'approved',
    }),
    true,
  );
});

test('PDF magic byte validation rejects spoofed files and accepts valid PDFs', () => {
  const validPdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
  assert.equal(validatePdfBytes(validPdf).valid, true);

  const spoofedText = new TextEncoder().encode('Hello I am not a real PDF %%EOF');
  assert.equal(validatePdfBytes(spoofedText).valid, false);

  const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00]);
  assert.equal(validatePdfBytes(exeBytes).valid, false);

  const truncatedPdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj');
  assert.equal(validatePdfBytes(truncatedPdf).valid, false);
});

test('attachment signature validation verifies PNG, JPEG, DOCX, DOC, and rejects unsupported types', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(validateAttachmentBytes(png, '.png').valid, true);
  assert.equal(validateAttachmentBytes(png, '.jpg').valid, false);

  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.equal(validateAttachmentBytes(jpg, '.jpg').valid, true);
  assert.equal(validateAttachmentBytes(jpg, '.jpeg').valid, true);

  const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  assert.equal(validateAttachmentBytes(docx, '.docx').valid, true);
  assert.equal(validateAttachmentBytes(docx, '.doc').valid, false);

  const doc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert.equal(validateAttachmentBytes(doc, '.doc').valid, true);
  assert.equal(validateAttachmentBytes(doc, '.docx').valid, false);

  const binaryInTxt = new Uint8Array([0x41, 0x42, 0x00, 0x43]);
  assert.equal(validateAttachmentBytes(binaryInTxt, '.txt').valid, false);

  // Mach-O binary, shell script shebang, and active HTML/SVG payloads must be rejected
  const machO = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(validatePdfBytes(machO).valid, false);
  assert.equal(validateAttachmentBytes(machO, '.png').valid, false);

  const shebang = new TextEncoder().encode('#!/bin/sh\nrm -rf /\n');
  assert.equal(validatePdfBytes(shebang).valid, false);
  assert.equal(validateAttachmentBytes(shebang, '.jpg').valid, false);

  const svgPolyglot = new TextEncoder().encode('<svg onload="alert(1)"><script>alert(1)</script></svg>');
  assert.equal(validatePdfBytes(svgPolyglot).valid, false);
  assert.equal(validateAttachmentBytes(svgPolyglot, '.png').valid, false);

  const htmlPayload = new TextEncoder().encode('<!DOCTYPE html><html><script>fetch("/api/auth/me")</script></html>');
  assert.equal(validateAttachmentBytes(htmlPayload, '.pdf').valid, false);
});

test('customer information validation enforces Full Name, Email, and conditional Enrollment Number', () => {
  const academicSchema: ProductCustomField[] = [
    { key: 'university', label: 'University', type: 'text', required: true },
    { key: 'report_format', label: 'Format', type: 'radio', required: true, options: ['University Standard Bind', 'IEEE Capstone Format'] },
  ];

  assert.equal(isAcademicCategory('academic-project-reports'), true);
  assert.equal(isAcademicCategory('research-papers'), false);
  assert.equal(isValidEmailAddress('student@iit.ac.in'), true);
  assert.equal(isValidEmailAddress('not-an-email'), false);

  // Academic order fails when enrollmentNumber is blank
  const missingEnrollment = validateCustomerOrderSubmission({
    categorySlug: 'academic-project-reports',
    customerFullName: 'Aarav Sharma',
    customerEmail: 'aarav@university.edu',
    enrollmentNumber: '   ',
    projectTitle: 'Autonomous Robotics Capstone',
    instructions: 'Include chapter-wise architecture and test metrics.',
    schemaFields: academicSchema,
    customFields: { university: 'VTU', report_format: 'University Standard Bind' },
  });
  assert.equal(missingEnrollment.valid, false);
  assert.match(missingEnrollment.error || '', /Enrollment Number/i);

  // Academic order passes when enrollmentNumber is present
  const validAcademic = validateCustomerOrderSubmission({
    categorySlug: 'academic-project-reports',
    customerFullName: 'Aarav Sharma',
    customerEmail: 'Aarav@University.edu',
    enrollmentNumber: 'ENG-2026-0412',
    projectTitle: 'Autonomous Robotics Capstone',
    instructions: 'Include chapter-wise architecture and test metrics.',
    schemaFields: academicSchema,
    customFields: { university: 'VTU', report_format: 'IEEE Capstone Format' },
  });
  assert.equal(validAcademic.valid, true);
  assert.equal(validAcademic.normalized.enrollmentNumber, 'ENG-2026-0412');
  assert.equal(validAcademic.normalized.customerEmail, 'aarav@university.edu');

  // Non-academic order (Research Paper) passes without enrollmentNumber and strips any passed enrollmentNumber
  const validResearch = validateCustomerOrderSubmission({
    categorySlug: 'research-papers',
    customerFullName: 'Dr. Meera Iyer',
    customerEmail: 'meera@research.org',
    enrollmentNumber: 'SHOULD-BE-CLEARED',
    projectTitle: 'Transformer Compression Paper',
    instructions: 'Format into double column IEEE camera ready PDF.',
    schemaFields: [{ key: 'target_venue', label: 'Venue', type: 'select', required: true, options: ['IEEE Two-Column'] }],
    customFields: { target_venue: 'IEEE Two-Column', marksheet: 'ignored' },
  });
  assert.equal(validResearch.valid, true);
  assert.equal(validResearch.normalized.enrollmentNumber, '');
  assert.equal(validResearch.normalized.customFields.marksheet, undefined);

  // Invalid email fails for all categories
  const invalidEmail = validateCustomerOrderSubmission({
    categorySlug: 'custom-pdf-documents',
    customerFullName: 'Rohan Patel',
    customerEmail: 'rohan@invalid',
    projectTitle: 'Series A Pitch Dossier',
    instructions: 'Design a 16-page dark investor memo with charts.',
    schemaFields: [],
    customFields: {},
  });
  assert.equal(invalidEmail.valid, false);

  // Detailed Instructions & Scope is optional (empty or omitted passes)
  const emptyInstructions = validateCustomerOrderSubmission({
    categorySlug: 'custom-pdf-documents',
    customerFullName: 'Rohan Patel',
    customerEmail: 'rohan@company.com',
    projectTitle: 'Series A Pitch Dossier',
    instructions: '   ',
    schemaFields: [],
    customFields: {},
  });
  assert.equal(emptyInstructions.valid, true);
  assert.equal(emptyInstructions.normalized.instructions, '');

  // Instructions over 6000 chars are rejected
  const oversizedInstructions = validateCustomerOrderSubmission({
    categorySlug: 'custom-pdf-documents',
    customerFullName: 'Rohan Patel',
    customerEmail: 'rohan@company.com',
    projectTitle: 'Series A Pitch Dossier',
    instructions: 'a'.repeat(6001),
    schemaFields: [],
    customFields: {},
  });
  assert.equal(oversizedInstructions.valid, false);
});

test('INR pricing, ₹0 free service display, and paise conversion', () => {
  assert.equal(paiseFromInr(999), 99900);
  assert.equal(paiseFromInr(299), 29900);
  assert.equal(paiseFromInr(0), 0);
  assert.throws(() => paiseFromInr(-1));
  assert.equal(formatINR(999), '₹999');
  assert.equal(formatPriceDisplay(0), 'Free (₹0)');
  assert.equal(formatPriceDisplay(999), '₹999');
  assert.equal(formatAmountDisplayFromPaise(0), 'Free (₹0)');
  assert.equal(formatAmountDisplayFromPaise(99900), '₹999');
});

test('Edit Document category requires reference Academic order number and preserves optional instructions', () => {
  const editSchema: ProductCustomField[] = [
    { key: 'sections_to_edit', label: 'Chapters / Sections / Pages to Edit', type: 'text', required: true },
    { key: 'requested_changes', label: 'Exact Changes Needed', type: 'textarea', required: true },
    { key: 'edit_scope_type', label: 'Edit Scope Type', type: 'radio', required: true, options: ['Text / Formatting Fix', 'Diagram / Result Update', 'Chapter / Content Revision'] },
  ];

  assert.equal(isEditDocumentCategory('edit-document'), true);
  assert.equal(isEditDocumentCategory('academic-project-reports'), false);

  const missingRefOrder = validateCustomerOrderSubmission({
    categorySlug: 'edit-document',
    customerFullName: 'Aarav Sharma',
    customerEmail: 'aarav@university.edu',
    enrollmentNumber: 'ENG-2026-0412',
    referenceOrderNumber: '',
    projectTitle: 'Edit Chapter 3 Diagram',
    instructions: '',
    schemaFields: editSchema,
    customFields: {
      sections_to_edit: 'Chapter 3',
      requested_changes: 'Update block diagram labels.',
      edit_scope_type: 'Diagram / Result Update',
    },
  });
  assert.equal(missingRefOrder.valid, false);
  assert.match(missingRefOrder.error || '', /Academic Project Report order number/i);

  const validEditOrder = validateCustomerOrderSubmission({
    categorySlug: 'edit-document',
    customerFullName: 'Aarav Sharma',
    customerEmail: 'aarav@university.edu',
    enrollmentNumber: 'ENG-2026-0412',
    referenceOrderNumber: 'pm-2026-100001',
    projectTitle: 'Edit Chapter 3 Diagram',
    instructions: '',
    schemaFields: editSchema,
    customFields: {
      sections_to_edit: 'Chapter 3',
      requested_changes: 'Update block diagram labels.',
      edit_scope_type: 'Diagram / Result Update',
    },
  });
  assert.equal(validEditOrder.valid, true);
  assert.equal(validEditOrder.normalized.referenceOrderNumber, 'PM-2026-100001');
  assert.equal(validEditOrder.normalized.enrollmentNumber, 'ENG-2026-0412');
  assert.equal(validEditOrder.normalized.customFields.reference_academic_order, 'PM-2026-100001');
});

test('email-based order numbers derive cleanly from customer email and guarantee Firestore/filename safety', () => {
  assert.equal(buildEmailOrderPrefix('kiran.patel@uni.edu'), 'PM-KIRAN_PATEL-UNI');
  assert.equal(buildEmailBasedOrderNumber('kiran.patel@uni.edu', []), 'PM-KIRAN_PATEL-UNI-01');
  assert.equal(
    buildEmailBasedOrderNumber('Kiran.Patel@UNI.edu', ['PM-KIRAN_PATEL-UNI-01']),
    'PM-KIRAN_PATEL-UNI-02',
  );
  assert.equal(
    buildEmailBasedOrderNumber('kiran.patel@uni.edu', ['PM-KIRAN_PATEL-UNI-01', 'PM-KIRAN_PATEL-UNI-09']),
    'PM-KIRAN_PATEL-UNI-10',
  );

  // Very long emails remain <= 32 chars and match strict Firestore ID regex ^[A-Za-z0-9_-]+$
  const longOrder = buildEmailBasedOrderNumber(
    'very.long.student.identifier+2026@engineering-college.edu.in',
    [],
  );
  assert.ok(longOrder.length >= 3 && longOrder.length <= 32);
  assert.match(longOrder, /^[A-Za-z0-9_-]+$/);

  // Unicode-only local part produces deterministic safe fallback
  const unicodeOrder = buildEmailBasedOrderNumber('用户@example.com', []);
  assert.ok(unicodeOrder.length >= 3 && unicodeOrder.length <= 32);
  assert.match(unicodeOrder, /^[A-Za-z0-9_-]+$/);

  // Email vs Order Number query detection
  assert.equal(isEmailLookupQuery('kiran.patel@uni.edu'), true);
  assert.equal(isEmailLookupQuery('  Aarav@College.edu  '), true);
  assert.equal(isEmailLookupQuery('PM-KIRAN_PATEL-UNI-01'), false);
  assert.equal(isEmailLookupQuery('invalid@'), false);
});

