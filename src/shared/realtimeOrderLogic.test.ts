import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCustomerConfirmPaymentInFirestore,
  canCustomerCreateOrderInFirestore,
  filterCustomerReportOrders,
  getReportProgressSummary,
  isPaymentRequestedTransition,
  isReadyStatusTransition,
  mapOrderStatusToDocumentStage,
  sanitizeAdminNotificationPayload,
  sanitizeCustomerNotificationPayload,
  sanitizeOrderStatusPayload,
  shouldApplyFirestoreOrderOverlay,
  shouldAttachAdminFirestoreListeners,
  shouldAttachCustomerFirestoreListeners,
} from './realtimeOrderLogic';

test('mapOrderStatusToDocumentStage maps Applied, Eligibility, and Ready milestones accurately', () => {
  assert.equal(mapOrderStatusToDocumentStage('APPLIED'), 'Applied');
  assert.equal(mapOrderStatusToDocumentStage('PENDING_PAYMENT'), 'Pending Payment');
  assert.equal(mapOrderStatusToDocumentStage('PAID'), 'Queued');
  assert.equal(mapOrderStatusToDocumentStage('IN_PROGRESS'), 'In Progress');
  assert.equal(mapOrderStatusToDocumentStage('PDF_UPLOADED'), 'Under Review');
  assert.equal(mapOrderStatusToDocumentStage('UNDER_REVIEW'), 'Under Review');
  assert.equal(mapOrderStatusToDocumentStage('REVISION_REQUIRED'), 'Revision Required');
  assert.equal(mapOrderStatusToDocumentStage('APPROVED'), 'Ready');
  assert.equal(mapOrderStatusToDocumentStage('DELIVERED'), 'Delivered');
  assert.equal(mapOrderStatusToDocumentStage('ELIGIBILITY_REJECTED'), 'Not Eligible');
  assert.equal(mapOrderStatusToDocumentStage('CANCELLED'), 'Cancelled');
  assert.equal(mapOrderStatusToDocumentStage('REFUNDED'), 'Refunded');
});

test('isReadyStatusTransition and isPaymentRequestedTransition trigger on exact milestones', () => {
  assert.equal(isPaymentRequestedTransition('APPLIED', 'PENDING_PAYMENT'), true);
  assert.equal(isPaymentRequestedTransition('ELIGIBILITY_REJECTED', 'PENDING_PAYMENT'), true);
  assert.equal(isPaymentRequestedTransition('PENDING_PAYMENT', 'PENDING_PAYMENT'), false);
  assert.equal(isPaymentRequestedTransition('PAID', 'PENDING_PAYMENT'), false);
  assert.equal(isReadyStatusTransition('IN_PROGRESS', 'APPROVED'), true);
  assert.equal(isReadyStatusTransition('In Progress', 'Ready'), true);
  assert.equal(isReadyStatusTransition('UNDER_REVIEW', 'APPROVED'), true);
  assert.equal(isReadyStatusTransition('PAID', 'IN_PROGRESS'), false);
  assert.equal(isReadyStatusTransition('APPROVED', 'APPROVED'), false);
  assert.equal(isReadyStatusTransition('DELIVERED', 'APPROVED'), false);
});

test('payload sanitizers enforce firestore-blueprint length, charset, and default constraints', () => {
  const longText = 'X'.repeat(800);
  const orderRec = sanitizeOrderStatusPayload({
    orderNumber: 'PM-2026-100200!@#',
    backendOrderId: 42,
    customerUid: 'user_abc_123',
    customerEmail: '  Student@Example.COM ',
    customerName: longText,
    serviceTitle: 'Academic Project Report',
    projectTitle: longText,
    status: 'IN_PROGRESS',
    previousStage: 'Queued',
    amountPaise: 99900,
    isFreeEdit: false,
    updatedByRole: 'admin',
    note: longText,
  });

  assert.match(orderRec.orderNumber, /^[A-Za-z0-9_-]+$/);
  assert.equal(orderRec.customerEmail, 'student@example.com');
  assert.equal(orderRec.documentStage, 'In Progress');
  assert.equal(orderRec.customerName.length, 120);
  assert.equal(orderRec.projectTitle.length, 200);
  assert.equal(orderRec.note.length, 500);

  const adminNotif = sanitizeAdminNotificationPayload({
    notificationId: 'new_order_PM-2026-100200',
    type: 'new_order',
    orderNumber: 'PM-2026-100200',
    backendOrderId: 42,
    customerUid: '',
    customerEmail: 'student@example.com',
    customerName: 'Aarav',
    serviceTitle: 'Academic Project Report',
    projectTitle: 'AI Traffic System',
    amountPaise: 99900,
    isFreeEdit: false,
    message: longText,
  });
  assert.equal(adminNotif.customerUid, 'unlinked');
  assert.equal(adminNotif.isRead, false);
  assert.equal(adminNotif.message.length, 400);

  const custNotif = sanitizeCustomerNotificationPayload({
    notificationId: 'ready_PM-2026-100200_1',
    orderNumber: 'PM-2026-100200',
    backendOrderId: 42,
    customerUid: 'uid-99',
    customerEmail: 'STUDENT@EXAMPLE.COM',
    projectTitle: 'AI Traffic System',
    fromStage: 'In Progress',
    toStage: 'Ready',
    status: 'APPROVED',
    message: 'Your Academic Project Report is Ready for download!',
  });
  assert.equal(custNotif.customerEmail, 'student@example.com');
  assert.equal(custNotif.fromStage, 'In Progress');
  assert.equal(custNotif.toStage, 'Ready');
  assert.equal(custNotif.status, 'APPROVED');
  assert.equal(custNotif.isRead, false);
});

test('getReportProgressSummary tracks progress stages and locks download until approved', () => {
  const inProg = getReportProgressSummary('IN_PROGRESS', false);
  assert.equal(inProg.stepIndex, 2);
  assert.equal(inProg.percent, 55);
  assert.equal(inProg.stageLabel, 'In Progress');
  assert.equal(inProg.downloadUnlocked, false);
  assert.equal(inProg.isTerminalNegative, false);

  const approvedNoFile = getReportProgressSummary('APPROVED', false);
  assert.equal(approvedNoFile.downloadUnlocked, false);
  assert.equal(approvedNoFile.percent, 95);

  const approvedReady = getReportProgressSummary('APPROVED', true);
  assert.equal(approvedReady.downloadUnlocked, true);
  assert.equal(approvedReady.percent, 100);
  assert.equal(approvedReady.stageLabel, 'Ready');

  const delivered = getReportProgressSummary('DELIVERED', true);
  assert.equal(delivered.downloadUnlocked, true);
  assert.equal(delivered.percent, 100);

  const cancelled = getReportProgressSummary('CANCELLED', false);
  assert.equal(cancelled.isTerminalNegative, true);
  assert.equal(cancelled.downloadUnlocked, false);
});

test('filterCustomerReportOrders filters reports cleanly by In Progress and Ready status', () => {
  const sample = [
    { id: 1, status: 'PENDING_PAYMENT', approved_delivery_id: null },
    { id: 2, status: 'IN_PROGRESS', approved_delivery_id: null },
    { id: 3, status: 'UNDER_REVIEW', approved_delivery_id: null },
    { id: 4, status: 'APPROVED', approved_delivery_id: 99 },
    { id: 5, status: 'APPROVED', approved_delivery_id: null },
    { id: 6, status: 'DELIVERED', approved_delivery_id: 101 },
  ];

  assert.equal(filterCustomerReportOrders(sample, 'all').length, 6);
  assert.deepEqual(
    filterCustomerReportOrders(sample, 'in_progress').map((o) => o.id),
    [2, 3],
  );
  assert.deepEqual(
    filterCustomerReportOrders(sample, 'ready').map((o) => o.id),
    [4, 6],
  );
});

test('Firestore sync guards prevent duplicate overwrites and disallowed state transitions', () => {
  assert.deepEqual(canCustomerCreateOrderInFirestore(null, 'APPLIED', 1), { action: 'create' });
  assert.deepEqual(
    canCustomerCreateOrderInFirestore({ status: 'APPLIED', backendOrderId: 1 }, 'APPLIED', 1),
    { action: 'already_synced' },
  );
  assert.deepEqual(
    canCustomerCreateOrderInFirestore({ status: 'PAID', backendOrderId: 1 }, 'APPLIED', 1),
    { action: 'skip' },
  );
  assert.deepEqual(
    canCustomerCreateOrderInFirestore({ status: 'APPLIED', backendOrderId: 99 }, 'APPLIED', 1),
    { action: 'skip' },
  );

  assert.deepEqual(canCustomerConfirmPaymentInFirestore(null), { action: 'skip' });
  assert.deepEqual(canCustomerConfirmPaymentInFirestore({ status: 'APPLIED' }), {
    action: 'skip',
  });
  assert.deepEqual(canCustomerConfirmPaymentInFirestore({ status: 'PENDING_PAYMENT' }), {
    action: 'update_to_paid',
  });
  assert.deepEqual(canCustomerConfirmPaymentInFirestore({ status: 'PAID' }), {
    action: 'already_paid',
  });
  assert.deepEqual(canCustomerConfirmPaymentInFirestore({ status: 'APPROVED' }), {
    action: 'already_paid',
  });
});

test('shouldApplyFirestoreOrderOverlay ignores stale pre-reset Firestore documents', () => {
  const freshCreated = '2026-12-08 03:00:00';
  const freshCreatedMs = Date.parse('2026-12-08T03:00:00Z');

  assert.equal(
    shouldApplyFirestoreOrderOverlay(
      { backendOrderId: 1, updatedAtMs: freshCreatedMs - 600_000, status: 'DELIVERED' },
      { id: 1, status: 'APPLIED', created_at: freshCreated },
    ),
    false,
  );
  assert.equal(
    shouldApplyFirestoreOrderOverlay(
      { backendOrderId: 2, updatedAtMs: freshCreatedMs + 5000, status: 'PAID' },
      { id: 1, status: 'APPLIED', created_at: freshCreated },
    ),
    false,
  );
  assert.equal(
    shouldApplyFirestoreOrderOverlay(
      { backendOrderId: 1, updatedAtMs: freshCreatedMs + 5000, status: 'PENDING_PAYMENT' },
      { id: 1, status: 'APPLIED', created_at: freshCreated },
    ),
    true,
  );
});

test('shouldAttachAdminFirestoreListeners rejects offline state, non-admins, and mismatched emails', () => {
  const validBase = {
    authLoading: false,
    isOwnerUser: true,
    isVerifiedFirebaseUser: true,
    isFirebaseAdmin: true,
    firestoreReachable: true,
    firebaseEmail: 'Owner@Example.com',
    backendEmail: 'owner@example.com',
  };

  assert.equal(shouldAttachAdminFirestoreListeners(validBase), true);
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, firestoreReachable: false }), false);
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, isFirebaseAdmin: false }), false);
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, isOwnerUser: false }), false);
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, isVerifiedFirebaseUser: false }), false);
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, authLoading: true }), false);
  assert.equal(
    shouldAttachAdminFirestoreListeners({ ...validBase, firebaseEmail: 'customer@example.com' }),
    false,
  );
  assert.equal(shouldAttachAdminFirestoreListeners({ ...validBase, firebaseEmail: '' }), false);
});

test('shouldAttachCustomerFirestoreListeners requires reachable Firestore and verified Firebase user', () => {
  const validCustomer = {
    authLoading: false,
    hasBackendUser: true,
    isVerifiedFirebaseUser: true,
    firestoreReachable: true,
    firebaseUid: 'uid-123',
    firebaseEmail: 'student@example.com',
  };

  assert.equal(shouldAttachCustomerFirestoreListeners(validCustomer), true);
  assert.equal(shouldAttachCustomerFirestoreListeners({ ...validCustomer, firestoreReachable: false }), false);
  assert.equal(shouldAttachCustomerFirestoreListeners({ ...validCustomer, isVerifiedFirebaseUser: false }), false);
  assert.equal(shouldAttachCustomerFirestoreListeners({ ...validCustomer, hasBackendUser: false }), false);
  assert.equal(shouldAttachCustomerFirestoreListeners({ ...validCustomer, firebaseUid: '' }), false);
  assert.equal(shouldAttachCustomerFirestoreListeners({ ...validCustomer, firebaseEmail: '' }), false);
});
