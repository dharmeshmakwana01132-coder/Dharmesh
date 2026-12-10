import type { Response } from 'express';
import type { OrderStatus } from '../src/shared/orderLogic';
import {
  isPaymentRequestedTransition,
  isReadyStatusTransition,
  mapOrderStatusToDocumentStage,
  type DocumentStage,
} from '../src/shared/realtimeOrderLogic';

export interface LiveStreamClient {
  id: string;
  userId: number;
  role: 'customer' | 'admin';
  res: Response;
}

export interface LiveOrderEventPayload {
  eventId: string;
  kind:
    | 'admin_new_order'
    | 'admin_new_user'
    | 'admin_payment_submitted'
    | 'order_status_updated'
    | 'customer_document_ready';
  orderId: number;
  orderNumber: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  previousStatus: string;
  newStatus: OrderStatus;
  previousStage: string;
  documentStage: DocumentStage;
  message: string;
  createdAt: string;
}

const clients = new Map<string, LiveStreamClient>();

export function registerSseClient(client: LiveStreamClient): () => void {
  clients.set(client.id, client);
  const heartbeat = setInterval(() => {
    try {
      client.res.write(': keepalive\n\n');
    } catch {
      clients.delete(client.id);
      clearInterval(heartbeat);
    }
  }, 25000);

  return () => {
    clearInterval(heartbeat);
    clients.delete(client.id);
  };
}

function sendSse(res: Response, eventName: string, data: LiveOrderEventPayload): void {
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function emitNewOrderToAdmins(params: {
  orderId: number;
  orderNumber: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  status: OrderStatus;
}): void {
  const documentStage = mapOrderStatusToDocumentStage(params.status);
  const payload: LiveOrderEventPayload = {
    eventId: `adm_new_${params.orderNumber}_${Date.now()}`,
    kind: 'admin_new_order',
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    userId: params.userId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    serviceTitle: params.serviceTitle,
    projectTitle: params.projectTitle,
    amountPaise: params.amountPaise,
    isFreeEdit: params.isFreeEdit,
    previousStatus: '',
    newStatus: params.status,
    previousStage: '',
    documentStage,
    message: params.isFreeEdit
      ? `New FREE Edit Document order ${params.orderNumber} from ${params.customerName} (${params.projectTitle})`
      : params.status === 'APPLIED'
        ? `New application ${params.orderNumber} (${params.serviceTitle}) from ${params.customerName} awaiting eligibility approval.`
        : `New order ${params.orderNumber} (${params.serviceTitle}) received from ${params.customerName}`,
    createdAt: new Date().toISOString(),
  };

  for (const c of clients.values()) {
    if (c.role === 'admin') {
      try {
        sendSse(c.res, 'order_event', payload);
      } catch {
        clients.delete(c.id);
      }
    }
  }
}

export function emitNewUserToAdmins(params: {
  userId: number;
  fullName: string;
  email: string;
  phone?: string;
  organization?: string;
  createdAt?: string;
}): void {
  const payload: LiveOrderEventPayload = {
    eventId: `adm_user_${params.userId}_${Date.now()}`,
    kind: 'admin_new_user',
    orderId: 0,
    orderNumber: `USR-${params.userId}`,
    userId: params.userId,
    customerName: params.fullName,
    customerEmail: params.email,
    serviceTitle: params.organization || 'New Customer Registration',
    projectTitle: params.phone || 'Customer Account',
    amountPaise: 0,
    isFreeEdit: false,
    previousStatus: '',
    newStatus: 'PAID',
    previousStage: '',
    documentStage: 'Queued',
    message: `New user registered: ${params.fullName} (${params.email}).`,
    createdAt: params.createdAt || new Date().toISOString(),
  };

  for (const c of clients.values()) {
    if (c.role === 'admin') {
      try {
        sendSse(c.res, 'order_event', payload);
      } catch {
        clients.delete(c.id);
      }
    }
  }
}

export function emitOrderStatusChange(params: {
  orderId: number;
  orderNumber: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  previousStatus: OrderStatus | string;
  newStatus: OrderStatus;
  note?: string;
}): void {
  const previousStage = params.previousStatus
    ? mapOrderStatusToDocumentStage(params.previousStatus)
    : 'In Progress';
  const documentStage = mapOrderStatusToDocumentStage(params.newStatus);
  const readyTransition =
    documentStage === 'Ready' && isReadyStatusTransition(previousStage, documentStage);
  const paymentRequested =
    params.newStatus === 'PENDING_PAYMENT' &&
    isPaymentRequestedTransition(previousStage, documentStage);

  const payload: LiveOrderEventPayload = {
    eventId: `st_${params.orderNumber}_${params.newStatus}_${Date.now()}`,
    kind: readyTransition ? 'customer_document_ready' : 'order_status_updated',
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    userId: params.userId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    serviceTitle: params.serviceTitle,
    projectTitle: params.projectTitle,
    amountPaise: params.amountPaise,
    isFreeEdit: params.isFreeEdit,
    previousStatus: String(params.previousStatus || ''),
    newStatus: params.newStatus,
    previousStage,
    documentStage,
    message: readyTransition
      ? `Your document "${params.projectTitle}" (${params.orderNumber}) changed from ${previousStage} to Ready for download!`
      : paymentRequested
        ? `Your application "${params.projectTitle}" (${params.orderNumber}) was approved as eligible! Complete payment to start PDF preparation.`
        : params.note || `Order ${params.orderNumber} status updated to ${documentStage}.`,
    createdAt: new Date().toISOString(),
  };

  for (const c of clients.values()) {
    if (c.userId === params.userId || c.role === 'admin') {
      try {
        sendSse(c.res, 'order_event', payload);
      } catch {
        clients.delete(c.id);
      }
    }
  }
}

export function emitAdminPaymentSubmitted(params: {
  orderId: number;
  orderNumber: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  status: OrderStatus;
  gatewayLabel: string;
}): void {
  const payload: LiveOrderEventPayload = {
    eventId: `pay_${params.orderNumber}_${Date.now()}`,
    kind: 'admin_payment_submitted',
    orderId: params.orderId,
    orderNumber: params.orderNumber,
    userId: params.userId,
    customerName: params.customerName,
    customerEmail: params.customerEmail,
    serviceTitle: params.serviceTitle,
    projectTitle: params.projectTitle,
    amountPaise: params.amountPaise,
    isFreeEdit: false,
    previousStatus: 'PENDING_PAYMENT',
    newStatus: params.status,
    previousStage: 'Pending Payment',
    documentStage: mapOrderStatusToDocumentStage(params.status),
    message: `${params.gatewayLabel} confirmed/submitted for order ${params.orderNumber} (${params.customerName}).`,
    createdAt: new Date().toISOString(),
  };

  for (const c of clients.values()) {
    if (c.role === 'admin' || c.userId === params.userId) {
      try {
        sendSse(c.res, 'order_event', payload);
      } catch {
        clients.delete(c.id);
      }
    }
  }
}
