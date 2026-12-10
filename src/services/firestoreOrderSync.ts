import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { OrderStatus } from '../shared/orderLogic';
import {
  canCustomerConfirmPaymentInFirestore,
  canCustomerCreateOrderInFirestore,
  isPaymentRequestedTransition,
  isReadyStatusTransition,
  mapOrderStatusToDocumentStage,
  sanitizeAdminNotificationPayload,
  sanitizeCustomerNotificationPayload,
  sanitizeFirestoreId,
  sanitizeOrderStatusPayload,
  type AdminNotificationType,
  type DocumentStage,
} from '../shared/realtimeOrderLogic';

export interface FirestoreOrderStatusDoc {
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
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FirestoreAdminNotificationDoc {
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
  isRead: boolean;
  createdAtMs: number;
}

export interface FirestoreCustomerNotificationDoc {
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
  isRead: boolean;
  createdAtMs: number;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as any).toMillis === 'function') return (val as any).toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

export async function checkIsFirebaseAdmin(user = auth.currentUser): Promise<boolean> {
  if (!user || !user.emailVerified || !user.email) return false;
  try {
    await getDocsFromServer(query(collection(db, 'admins'), limit(1)));
    return true;
  } catch {
    return false;
  }
}

export async function publishNewOrderToFirestore(input: {
  orderNumber: string;
  backendOrderId: number;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  status: OrderStatus;
  amountPaise: number;
  isFreeEdit?: boolean;
  note?: string;
}): Promise<{ synced: boolean }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    return { synced: false };
  }

  const callerEmail = user.email.trim().toLowerCase();
  const safeCustomerEmail = callerEmail;
  const safeCustomerUid = user.uid;

  const orderFields = sanitizeOrderStatusPayload({
    orderNumber: input.orderNumber,
    backendOrderId: input.backendOrderId,
    customerUid: safeCustomerUid,
    customerEmail: safeCustomerEmail,
    customerName: input.customerName,
    serviceTitle: input.serviceTitle,
    projectTitle: input.projectTitle,
    status: input.status,
    previousStage: '',
    amountPaise: input.amountPaise,
    isFreeEdit: input.isFreeEdit,
    updatedByRole: 'customer',
    note:
      input.note ||
      (input.isFreeEdit
        ? 'Free Edit Document request queued.'
        : input.status === 'APPLIED'
          ? 'Application submitted. Awaiting owner eligibility review before payment.'
          : 'New order created.'),
  });

  const notifId = sanitizeFirestoreId(`new_${orderFields.orderNumber}_${Date.now()}`);
  const notifFields = sanitizeAdminNotificationPayload({
    notificationId: notifId,
    type: 'new_order',
    orderNumber: orderFields.orderNumber,
    backendOrderId: orderFields.backendOrderId,
    customerUid: safeCustomerUid,
    customerEmail: safeCustomerEmail,
    customerName: input.customerName,
    serviceTitle: input.serviceTitle,
    projectTitle: input.projectTitle,
    amountPaise: orderFields.amountPaise,
    isFreeEdit: orderFields.isFreeEdit,
    message: orderFields.isFreeEdit
      ? `New FREE Edit Document order ${orderFields.orderNumber} from ${orderFields.customerName}`
      : orderFields.status === 'APPLIED'
        ? `New application ${orderFields.orderNumber} (${orderFields.serviceTitle}) from ${orderFields.customerName} awaiting eligibility approval`
        : `New order ${orderFields.orderNumber} (${orderFields.serviceTitle}) received from ${orderFields.customerName}`,
  });

  const orderRef = doc(db, 'order_statuses', orderFields.orderNumber);
  let existingSnap;
  try {
    existingSnap = await getDocFromServer(orderRef);
  } catch {
    return { synced: false };
  }

  const existingData = existingSnap.exists()
    ? (existingSnap.data() as { status?: string; backendOrderId?: number })
    : null;
  const decision = canCustomerCreateOrderInFirestore(
    existingData,
    orderFields.status,
    orderFields.backendOrderId,
  );
  if (decision.action === 'already_synced') {
    return { synced: true };
  }
  if (decision.action === 'skip') {
    return { synced: false };
  }

  const notifRef = doc(db, 'admin_notifications', notifFields.notificationId);
  const batch = writeBatch(db);
  batch.set(orderRef, {
    ...orderFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(notifRef, {
    ...notifFields,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { synced: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `order_statuses/${orderFields.orderNumber}`);
  }
}

export async function publishPaymentConfirmedToFirestore(input: {
  orderNumber: string;
  backendOrderId: number;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  note?: string;
}): Promise<{ synced: boolean }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    return { synced: false };
  }

  const callerEmail = user.email.trim().toLowerCase();
  const orderNumber = sanitizeFirestoreId(input.orderNumber, 'PM-ORDER').slice(0, 40);
  const orderRef = doc(db, 'order_statuses', orderNumber);

  let existingSnap;
  try {
    existingSnap = await getDocFromServer(orderRef);
  } catch {
    return { synced: false };
  }

  const existingData = existingSnap.exists()
    ? (existingSnap.data() as { status?: string; documentStage?: string })
    : null;
  const decision = canCustomerConfirmPaymentInFirestore(existingData);
  if (decision.action === 'already_paid') {
    return { synced: true };
  }
  if (decision.action !== 'update_to_paid') {
    return { synced: false };
  }

  const notifId = sanitizeFirestoreId(`paid_${orderNumber}_${Date.now()}`);
  const notifFields = sanitizeAdminNotificationPayload({
    notificationId: notifId,
    type: 'payment_submitted',
    orderNumber,
    backendOrderId: input.backendOrderId,
    customerUid: user.uid,
    customerEmail: callerEmail,
    customerName: input.customerName,
    serviceTitle: input.serviceTitle,
    projectTitle: input.projectTitle,
    amountPaise: input.amountPaise,
    isFreeEdit: false,
    message: `Payment confirmed for order ${orderNumber} by ${input.customerName}. Ready for production.`,
  });

  const batch = writeBatch(db);
  batch.update(orderRef, {
    status: 'PAID',
    documentStage: 'Queued',
    previousStage: String(existingData?.documentStage || 'Pending Payment'),
    updatedByRole: 'customer',
    note: String(input.note || 'Payment confirmed and queued for specialist fulfilment.').slice(0, 500),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'admin_notifications', notifFields.notificationId), {
    ...notifFields,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { synced: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `order_statuses/${orderNumber}`);
  }
}

export async function publishAdminStatusChangeToFirestore(input: {
  orderNumber: string;
  backendOrderId: number;
  customerEmail: string;
  customerName: string;
  serviceTitle: string;
  projectTitle: string;
  previousStatus?: OrderStatus | string;
  newStatus: OrderStatus;
  amountPaise: number;
  isFreeEdit?: boolean;
  note?: string;
}): Promise<{ synced: boolean; customerNotified: boolean }> {
  const user = auth.currentUser;
  if (!user || !(await checkIsFirebaseAdmin(user))) {
    return { synced: false, customerNotified: false };
  }

  const orderNumber = sanitizeFirestoreId(input.orderNumber, 'PM-ORDER').slice(0, 40);
  const orderRef = doc(db, 'order_statuses', orderNumber);

  let existingData: Record<string, any> | null = null;
  try {
    const snap = await getDocFromServer(orderRef);
    if (snap.exists()) existingData = snap.data();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `order_statuses/${orderNumber}`);
  }

  const previousStage =
    existingData?.documentStage ||
    (input.previousStatus ? mapOrderStatusToDocumentStage(input.previousStatus) : 'In Progress');
  const nextStage = mapOrderStatusToDocumentStage(input.newStatus);

  const sanitized = sanitizeOrderStatusPayload({
    orderNumber,
    backendOrderId: input.backendOrderId,
    customerUid: existingData?.customerUid || 'unlinked',
    customerEmail: existingData?.customerEmail || input.customerEmail,
    customerName: input.customerName,
    serviceTitle: input.serviceTitle,
    projectTitle: input.projectTitle,
    status: input.newStatus,
    previousStage,
    amountPaise: input.amountPaise,
    isFreeEdit: input.isFreeEdit,
    updatedByRole: 'admin',
    note: input.note || `Order status updated to ${nextStage}.`,
  });

  const batch = writeBatch(db);
  if (existingData) {
    batch.update(orderRef, {
      status: sanitized.status,
      documentStage: sanitized.documentStage,
      previousStage: sanitized.previousStage,
      updatedByRole: 'admin',
      note: sanitized.note,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(orderRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const shouldNotifyReady =
    nextStage === 'Ready' && isReadyStatusTransition(previousStage, nextStage);
  const shouldNotifyPaymentRequested =
    nextStage === 'Pending Payment' &&
    isPaymentRequestedTransition(previousStage, nextStage);
  const shouldNotifyCustomer = shouldNotifyReady || shouldNotifyPaymentRequested;

  if (shouldNotifyCustomer) {
    const custNotifId = sanitizeFirestoreId(
      `${shouldNotifyPaymentRequested ? 'pay' : 'ready'}_${orderNumber}_${Date.now()}`,
    );
    const custNotif = sanitizeCustomerNotificationPayload({
      notificationId: custNotifId,
      orderNumber,
      backendOrderId: sanitized.backendOrderId,
      customerUid: sanitized.customerUid,
      customerEmail: sanitized.customerEmail,
      projectTitle: sanitized.projectTitle,
      fromStage: previousStage || (shouldNotifyPaymentRequested ? 'Applied' : 'In Progress'),
      toStage: shouldNotifyPaymentRequested ? 'Pending Payment' : 'Ready',
      status: sanitized.status,
      message: shouldNotifyPaymentRequested
        ? `Your application "${sanitized.projectTitle}" (${orderNumber}) was approved as eligible! Please complete payment.`
        : `Your document "${sanitized.projectTitle}" (${orderNumber}) is now Ready for download!`,
    });
    batch.set(doc(db, 'customer_notifications', custNotif.notificationId), {
      ...custNotif,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { synced: true, customerNotified: shouldNotifyCustomer };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `order_statuses/${orderNumber}`);
  }
}

export async function markAdminNotificationRead(notificationId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !(await checkIsFirebaseAdmin(user))) return;
  const path = `admin_notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'admin_notifications', notificationId), { isRead: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markCustomerNotificationRead(notificationId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const path = `customer_notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'customer_notifications', notificationId), { isRead: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeCustomerRealtimeUpdates(params: {
  uid: string;
  email: string;
  onOrderStatuses: (docs: FirestoreOrderStatusDoc[]) => void;
  onNotifications: (docs: FirestoreCustomerNotificationDoc[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const activeUser = auth.currentUser;
  if (!activeUser || !activeUser.emailVerified || activeUser.uid !== params.uid) {
    return () => {};
  }
  const callerEmailLower = activeUser.email?.trim().toLowerCase() || '';
  const requestedEmailLower = params.email.trim().toLowerCase();
  const emailLower =
    requestedEmailLower && callerEmailLower && requestedEmailLower === callerEmailLower
      ? requestedEmailLower
      : callerEmailLower;
  const statusMap = new Map<string, FirestoreOrderStatusDoc>();
  const notifMap = new Map<string, FirestoreCustomerNotificationDoc>();

  const emitStatuses = () => {
    const sorted = Array.from(statusMap.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    params.onOrderStatuses(sorted);
  };

  const emitNotifs = () => {
    const sorted = Array.from(notifMap.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
    params.onNotifications(sorted);
  };

  const handleListenerError = (path: string, error: unknown) => {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (wrapped: any) {
      params.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  const mapOrderSnap = (docSnap: any): FirestoreOrderStatusDoc => {
    const d = docSnap.data();
    return {
      orderNumber: String(d.orderNumber || docSnap.id),
      backendOrderId: Number(d.backendOrderId || 0),
      customerUid: String(d.customerUid || 'unlinked'),
      customerEmail: String(d.customerEmail || ''),
      customerName: String(d.customerName || ''),
      serviceTitle: String(d.serviceTitle || ''),
      projectTitle: String(d.projectTitle || ''),
      status: d.status as OrderStatus,
      documentStage: d.documentStage as DocumentStage,
      previousStage: String(d.previousStage || ''),
      amountPaise: Number(d.amountPaise || 0),
      isFreeEdit: Boolean(d.isFreeEdit),
      updatedByRole: d.updatedByRole || 'system',
      note: String(d.note || ''),
      createdAtMs: toMillis(d.createdAt),
      updatedAtMs: toMillis(d.updatedAt),
    };
  };

  const mapNotifSnap = (docSnap: any): FirestoreCustomerNotificationDoc => {
    const d = docSnap.data();
    return {
      notificationId: String(d.notificationId || docSnap.id),
      orderNumber: String(d.orderNumber || ''),
      backendOrderId: Number(d.backendOrderId || 0),
      customerUid: String(d.customerUid || ''),
      customerEmail: String(d.customerEmail || ''),
      projectTitle: String(d.projectTitle || ''),
      fromStage: String(d.fromStage || 'In Progress'),
      toStage: String(d.toStage || 'Ready'),
      status: d.status as OrderStatus,
      message: String(d.message || ''),
      isRead: Boolean(d.isRead),
      createdAtMs: toMillis(d.createdAt),
    };
  };

  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      query(collection(db, 'order_statuses'), where('customerUid', '==', params.uid), limit(100)),
      (snap) => {
        for (const docSnap of snap.docs) {
          const mapped = mapOrderSnap(docSnap);
          statusMap.set(mapped.orderNumber, mapped);
        }
        emitStatuses();
      },
      (err) => handleListenerError('order_statuses', err),
    ),
  );

  if (emailLower) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'order_statuses'), where('customerEmail', '==', emailLower), limit(100)),
        (snap) => {
          for (const docSnap of snap.docs) {
            const mapped = mapOrderSnap(docSnap);
            statusMap.set(mapped.orderNumber, mapped);
          }
          emitStatuses();
        },
        (err) => handleListenerError('order_statuses', err),
      ),
    );
  }

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'customer_notifications'),
        where('customerUid', '==', params.uid),
        limit(100),
      ),
      (snap) => {
        for (const docSnap of snap.docs) {
          const mapped = mapNotifSnap(docSnap);
          notifMap.set(mapped.notificationId, mapped);
        }
        emitNotifs();
      },
      (err) => handleListenerError('customer_notifications', err),
    ),
  );

  if (emailLower) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'customer_notifications'),
          where('customerEmail', '==', emailLower),
          limit(100),
        ),
        (snap) => {
          for (const docSnap of snap.docs) {
            const mapped = mapNotifSnap(docSnap);
            notifMap.set(mapped.notificationId, mapped);
          }
          emitNotifs();
        },
        (err) => handleListenerError('customer_notifications', err),
      ),
    );
  }

  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

export function subscribeAdminRealtimeUpdates(params: {
  onNotifications: (docs: FirestoreAdminNotificationDoc[]) => void;
  onOrderStatuses: (docs: FirestoreOrderStatusDoc[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const activeUser = auth.currentUser;
  if (!activeUser || !activeUser.emailVerified || !activeUser.email) {
    return () => {};
  }
  const handleListenerError = (path: string, error: unknown) => {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (wrapped: any) {
      params.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  const unsubNotifs = onSnapshot(
    query(collection(db, 'admin_notifications'), limit(100)),
    (snap) => {
      const list: FirestoreAdminNotificationDoc[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            notificationId: String(d.notificationId || docSnap.id),
            type: d.type as AdminNotificationType,
            orderNumber: String(d.orderNumber || ''),
            backendOrderId: Number(d.backendOrderId || 0),
            customerUid: String(d.customerUid || ''),
            customerEmail: String(d.customerEmail || ''),
            customerName: String(d.customerName || ''),
            serviceTitle: String(d.serviceTitle || ''),
            projectTitle: String(d.projectTitle || ''),
            amountPaise: Number(d.amountPaise || 0),
            isFreeEdit: Boolean(d.isFreeEdit),
            message: String(d.message || ''),
            isRead: Boolean(d.isRead),
            createdAtMs: toMillis(d.createdAt),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      params.onNotifications(list);
    },
    (err) => handleListenerError('admin_notifications', err),
  );

  const unsubOrders = onSnapshot(
    query(collection(db, 'order_statuses'), limit(100)),
    (snap) => {
      const list: FirestoreOrderStatusDoc[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            orderNumber: String(d.orderNumber || docSnap.id),
            backendOrderId: Number(d.backendOrderId || 0),
            customerUid: String(d.customerUid || ''),
            customerEmail: String(d.customerEmail || ''),
            customerName: String(d.customerName || ''),
            serviceTitle: String(d.serviceTitle || ''),
            projectTitle: String(d.projectTitle || ''),
            status: d.status as OrderStatus,
            documentStage: d.documentStage as DocumentStage,
            previousStage: String(d.previousStage || ''),
            amountPaise: Number(d.amountPaise || 0),
            isFreeEdit: Boolean(d.isFreeEdit),
            updatedByRole: d.updatedByRole || 'system',
            note: String(d.note || ''),
            createdAtMs: toMillis(d.createdAt),
            updatedAtMs: toMillis(d.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      params.onOrderStatuses(list);
    },
    (err) => handleListenerError('order_statuses', err),
  );

  return () => {
    unsubNotifs();
    unsubOrders();
  };
}
