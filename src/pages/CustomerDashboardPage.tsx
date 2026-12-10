import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  HardDriveDownload,
  LifeBuoy,
  LogOut,
  Radio,
  RotateCcw,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { CustomerInfoTab } from '../components/CustomerInfoTab';
import {
  DeviceDownloadModal,
  type DownloadTargetOrder,
} from '../components/DeviceDownloadModal';
import { StatusText } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import { apiRequest, requestBrowserStoragePermission } from '../lib/api';
import { subscribeLiveOrderStream } from '../lib/sseClient';
import {
  markCustomerNotificationRead,
  subscribeCustomerRealtimeUpdates,
  type FirestoreCustomerNotificationDoc,
  type FirestoreOrderStatusDoc,
} from '../services/firestoreOrderSync';
import {
  clearDeviceStoragePermission,
  detectDeviceDownloadCapabilities,
  readDeviceStoragePermission,
  type DeviceStoragePermissionState,
} from '../shared/deviceDownload';
import {
  formatAmountDisplayFromPaise,
  isOrderPrePaymentEditable,
  type OrderStatus,
} from '../shared/orderLogic';
import {
  isPaymentRequestedTransition,
  isReadyStatusTransition,
  shouldApplyFirestoreOrderOverlay,
  shouldAttachCustomerFirestoreListeners,
} from '../shared/realtimeOrderLogic';
import type { OrderSummary, SupportTicket } from '../types/marketplace';

interface CustomerDashboardPageProps {
  initialTab?: 'orders' | 'info' | 'profile' | 'support';
  onNavigate: (path: string) => void;
}

interface UnifiedCustomerAlert {
  id: string;
  source: 'firestore' | 'live_stream';
  orderId: number;
  orderNumber: string;
  projectTitle: string;
  fromStage: string;
  toStage: string;
  message: string;
  isRead: boolean;
  createdAtMs: number;
}

export function CustomerDashboardPage({
  initialTab = 'orders',
  onNavigate,
}: CustomerDashboardPageProps) {
  const { user, profile, loading: authLoading, logout, refreshAuth } = useAuth();
  const {
    firebaseUser,
    isAuthReady,
    isVerifiedFirebaseUser,
    firestoreReachable,
    signingInGoogle,
    signInWithGoogleLiveSync,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<'orders' | 'info' | 'profile' | 'support'>(initialTab);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  // Real-time Firestore + SSE notifications state
  const [sseConnected, setSseConnected] = useState(false);
  const [firestoreListening, setFirestoreListening] = useState(false);
  const [firestoreStatusByOrder, setFirestoreStatusByOrder] = useState<
    Map<string, FirestoreOrderStatusDoc>
  >(() => new Map());
  const [firestoreAlerts, setFirestoreAlerts] = useState<UnifiedCustomerAlert[]>([]);
  const [streamAlerts, setStreamAlerts] = useState<UnifiedCustomerAlert[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const [showAllAlerts, setShowAllAlerts] = useState(false);

  const selectedOrderIdRef = useRef<number | null>(null);
  const ordersStatusRef = useRef<Map<string, OrderStatus>>(new Map());
  const firestorePrevStageRef = useRef<Map<string, string>>(new Map());

  // Revision form
  const [revisionNotes, setRevisionNotes] = useState('');
  const [requestingRevision, setRequestingRevision] = useState(false);

  // Profile form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [academicLevel, setAcademicLevel] = useState('');
  const [citationStyle, setCitationStyle] = useState('IEEE');
  const [billingState, setBillingState] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Support ticket form
  const [ticketOrderId, setTicketOrderId] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [creatingTicket, setCreatingTicket] = useState(false);

  // Device storage permission & download modal
  const [downloadTarget, setDownloadTarget] = useState<DownloadTargetOrder | null>(null);
  const [storagePermission, setStoragePermission] = useState<DeviceStoragePermissionState>(() =>
    readDeviceStoragePermission(),
  );
  const deviceCapabilities = useMemo(() => detectDeviceDownloadCapabilities(), []);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    selectedOrderIdRef.current = selectedOrder?.order?.id ?? null;
  }, [selectedOrder?.order?.id]);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || '');
    }
    if (profile) {
      setPhone(profile.phone || '');
      setOrganization(profile.organization || '');
      setAcademicLevel(profile.academic_level || '');
      setCitationStyle(profile.preferred_citation_style || 'IEEE');
      setBillingState(profile.billing_state || '');
    }
  }, [user, profile]);

  const loadDashboardData = useCallback(async (silent = false) => {
    if (!silent) setLoadingOrders(true);
    try {
      const [ordersRes, ticketsRes] = await Promise.all([
        apiRequest<{ orders: OrderSummary[] }>('/api/orders'),
        apiRequest<{ tickets: SupportTicket[] }>('/api/support/tickets'),
      ]);
      const nextMap = new Map<string, OrderStatus>();
      for (const o of ordersRes.orders) {
        nextMap.set(o.order_number, o.status);
      }
      ordersStatusRef.current = nextMap;
      setOrders(ordersRes.orders);
      setTickets(ticketsRes.tickets);
    } catch {
      // handled gracefully
    } finally {
      if (!silent) setLoadingOrders(false);
    }
  }, []);

  const openOrderDetail = useCallback(async (orderId: number, preserveBanner = false) => {
    if (!preserveBanner) {
      setActionError('');
      setActionSuccess('');
    }
    try {
      const detail = await apiRequest(`/api/orders/${orderId}`);
      setSelectedOrder(detail);
    } catch (err: any) {
      setActionError(err.message || 'Unable to load order details.');
    }
  }, []);

  useEffect(() => {
    if (!authLoading && user) {
      void loadDashboardData();
    } else if (!authLoading && !user) {
      setLoadingOrders(false);
    }
  }, [user, authLoading, loadDashboardData]);

  // Real-time Express SSE listener (works immediately for all authenticated customers)
  useEffect(() => {
    if (authLoading || !user) return;
    setSseConnected(false);

    const unsub = subscribeLiveOrderStream(
      (evt) => {
        if (evt.kind !== 'order_status_updated' && evt.kind !== 'customer_document_ready') {
          return;
        }

        const prevStatus = ordersStatusRef.current.get(evt.orderNumber) || evt.previousStatus;
        ordersStatusRef.current.set(evt.orderNumber, evt.newStatus);

        setOrders((prev) =>
          prev.map((ord) =>
            ord.order_number === evt.orderNumber || ord.id === evt.orderId
              ? { ...ord, status: evt.newStatus }
              : ord,
          ),
        );

        const openId = selectedOrderIdRef.current;
        if (openId === evt.orderId) {
          void openOrderDetail(openId, true);
        }

        const becameReady =
          evt.kind === 'customer_document_ready' ||
          isReadyStatusTransition(prevStatus, evt.newStatus);
        const becamePaymentRequested = isPaymentRequestedTransition(prevStatus, evt.newStatus);

        if (
          becameReady ||
          becamePaymentRequested ||
          evt.newStatus === 'APPROVED' ||
          evt.newStatus === 'DELIVERED' ||
          evt.newStatus === 'ELIGIBILITY_REJECTED'
        ) {
          void loadDashboardData(true);
        }

        if (becamePaymentRequested) {
          setStreamAlerts((prev) => {
            if (
              prev.some(
                (a) => a.orderNumber === evt.orderNumber && a.toStage === 'Pending Payment',
              )
            ) {
              return prev;
            }
            return [
              {
                id: evt.eventId || `${evt.orderNumber}_PENDING_PAYMENT`,
                source: 'live_stream',
                orderId: evt.orderId,
                orderNumber: evt.orderNumber,
                projectTitle: evt.projectTitle,
                fromStage: evt.previousStage || 'Applied',
                toStage: 'Pending Payment',
                message:
                  evt.message ||
                  `Your application (${evt.orderNumber}) was approved as eligible! Please complete payment.`,
                isRead: false,
                createdAtMs: Date.now(),
              },
              ...prev,
            ];
          });
        }

        if (becameReady) {
          setStreamAlerts((prev) => {
            const dedupeKey = `${evt.orderNumber}_${evt.newStatus}`;
            if (prev.some((a) => `${a.orderNumber}_${a.toStage}` === `${evt.orderNumber}_Ready`)) {
              return prev;
            }
            return [
              {
                id: evt.eventId || dedupeKey,
                source: 'live_stream',
                orderId: evt.orderId,
                orderNumber: evt.orderNumber,
                projectTitle: evt.projectTitle,
                fromStage: evt.previousStage || 'In Progress',
                toStage: 'Ready',
                message: evt.message,
                isRead: false,
                createdAtMs: Date.now(),
              },
              ...prev,
            ];
          });
        }
      },
      () => setSseConnected(true),
    );

    return () => {
      setSseConnected(false);
      unsub();
    };
  }, [authLoading, user?.id, loadDashboardData, openOrderDetail]);

  // Real-time Firestore onSnapshot listeners (strictly gated on verified Firebase Auth + reachable backend)
  useEffect(() => {
    if (
      !shouldAttachCustomerFirestoreListeners({
        authLoading,
        hasBackendUser: Boolean(user),
        isVerifiedFirebaseUser,
        firestoreReachable,
        firebaseUid: firebaseUser?.uid,
        firebaseEmail: firebaseUser?.email,
      }) ||
      !firebaseUser?.email
    ) {
      setFirestoreListening(false);
      return;
    }

    setFirestoreListening(true);
    const unsub = subscribeCustomerRealtimeUpdates({
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      onOrderStatuses: (docs: FirestoreOrderStatusDoc[]) => {
        if (docs.length === 0) return;

        let refreshNeeded = false;
        const statusByOrder = new Map<string, FirestoreOrderStatusDoc>();

        for (const docItem of docs) {
          statusByOrder.set(docItem.orderNumber, docItem);
          const prevKnown = firestorePrevStageRef.current.get(docItem.orderNumber);
          firestorePrevStageRef.current.set(docItem.orderNumber, docItem.documentStage);

          if (prevKnown && isPaymentRequestedTransition(prevKnown, docItem.documentStage)) {
            refreshNeeded = true;
            setStreamAlerts((prev) => {
              if (
                prev.some(
                  (a) => a.orderNumber === docItem.orderNumber && a.toStage === 'Pending Payment',
                )
              ) {
                return prev;
              }
              return [
                {
                  id: `fs_pay_${docItem.orderNumber}`,
                  source: 'live_stream',
                  orderId: docItem.backendOrderId,
                  orderNumber: docItem.orderNumber,
                  projectTitle: docItem.projectTitle,
                  fromStage: prevKnown,
                  toStage: 'Pending Payment',
                  message: `Your application "${docItem.projectTitle}" (${docItem.orderNumber}) was approved as eligible! Complete payment to start PDF preparation.`,
                  isRead: false,
                  createdAtMs: docItem.updatedAtMs || Date.now(),
                },
                ...prev,
              ];
            });
          }

          if (
            prevKnown &&
            prevKnown !== 'Ready' &&
            prevKnown !== 'Delivered' &&
            docItem.documentStage === 'Ready'
          ) {
            refreshNeeded = true;
            setStreamAlerts((prev) => {
              if (prev.some((a) => a.orderNumber === docItem.orderNumber && a.toStage === 'Ready')) {
                return prev;
              }
              return [
                {
                  id: `fs_ready_${docItem.orderNumber}`,
                  source: 'live_stream',
                  orderId: docItem.backendOrderId,
                  orderNumber: docItem.orderNumber,
                  projectTitle: docItem.projectTitle,
                  fromStage: prevKnown,
                  toStage: 'Ready',
                  message: `Your document "${docItem.projectTitle}" (${docItem.orderNumber}) changed from ${prevKnown} to Ready for download!`,
                  isRead: false,
                  createdAtMs: docItem.updatedAtMs || Date.now(),
                },
                ...prev,
              ];
            });
          }
        }

        setFirestoreStatusByOrder(statusByOrder);

        setOrders((prev) =>
          prev.map((ord) => {
            const match = statusByOrder.get(ord.order_number);
            if (!match || !shouldApplyFirestoreOrderOverlay(match, ord)) return ord;
            if (match.status !== ord.status) {
              refreshNeeded = true;
            }
            return { ...ord, status: match.status };
          }),
        );

        if (refreshNeeded) {
          void loadDashboardData(true);
          const openId = selectedOrderIdRef.current;
          if (openId) {
            void openOrderDetail(openId, true);
          }
        }
      },
      onNotifications: (docs: FirestoreCustomerNotificationDoc[]) => {
        setFirestoreAlerts(
          docs.map((n) => ({
            id: n.notificationId,
            source: 'firestore',
            orderId: n.backendOrderId,
            orderNumber: n.orderNumber,
            projectTitle: n.projectTitle,
            fromStage: n.fromStage,
            toStage: n.toStage,
            message: n.message,
            isRead: n.isRead,
            createdAtMs: n.createdAtMs,
          })),
        );
        if (
          docs.some(
            (n) => !n.isRead && (n.toStage === 'Ready' || n.toStage === 'Pending Payment'),
          )
        ) {
          void loadDashboardData(true);
        }
      },
      onError: () => {
        setFirestoreListening(false);
      },
    });

    return () => {
      setFirestoreListening(false);
      unsub();
    };
  }, [
    authLoading,
    user?.id,
    isVerifiedFirebaseUser,
    firestoreReachable,
    firebaseUser?.uid,
    firebaseUser?.email,
    loadDashboardData,
    openOrderDetail,
  ]);

  const notifications = useMemo(() => {
    const merged = new Map<string, UnifiedCustomerAlert>();
    for (const a of streamAlerts) {
      const key = `${a.orderNumber}_${a.toStage}`;
      merged.set(key, { ...a, isRead: a.isRead || Boolean(dismissedIds[a.id]) });
    }
    for (const a of firestoreAlerts) {
      const key = `${a.orderNumber}_${a.toStage}`;
      merged.set(key, { ...a, isRead: a.isRead || Boolean(dismissedIds[a.id]) });
    }
    return Array.from(merged.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [firestoreAlerts, streamAlerts, dismissedIds]);

  const unreadAlerts = useMemo(() => notifications.filter((n) => !n.isRead), [notifications]);

  const handleDismissAlert = async (alert: UnifiedCustomerAlert) => {
    setDismissedIds((prev) => ({ ...prev, [alert.id]: true }));
    if (alert.source === 'firestore') {
      await markCustomerNotificationRead(alert.id).catch(() => {});
    }
  };

  const handleDownloadPdf = (orderId: number, orderNumber: string, projectTitle?: string) => {
    setActionError('');
    setActionSuccess('');
    setDownloadTarget({ orderId, orderNumber, projectTitle });
  };

  const handleRevisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder?.order) return;
    setRequestingRevision(true);
    setActionError('');
    try {
      await apiRequest(`/api/orders/${selectedOrder.order.id}/revision`, {
        method: 'POST',
        body: { notes: revisionNotes },
      });
      setRevisionNotes('');
      setActionSuccess('Revision request submitted to our specialist team.');
      await loadDashboardData(true);
      await openOrderDetail(selectedOrder.order.id, true);
    } catch (err: any) {
      setActionError(err.message || 'Failed to submit revision request.');
    } finally {
      setRequestingRevision(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setActionError('');
    setActionSuccess('');
    try {
      await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: {
          fullName,
          phone,
          organization,
          academicLevel,
          preferredCitationStyle: citationStyle,
          billingState,
        },
      });
      await refreshAuth();
      setActionSuccess('Customer profile saved.');
    } catch (err: any) {
      setActionError(err.message || 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingTicket(true);
    setActionError('');
    setActionSuccess('');
    try {
      await apiRequest('/api/support/tickets', {
        method: 'POST',
        body: {
          orderId: ticketOrderId ? Number(ticketOrderId) : null,
          subject: ticketSubject,
          message: ticketMessage,
        },
      });
      setTicketSubject('');
      setTicketMessage('');
      setTicketOrderId('');
      setActionSuccess('Support ticket submitted. Our team will respond shortly.');
      await loadDashboardData(true);
    } catch (err: any) {
      setActionError(err.message || 'Failed to submit support ticket.');
    } finally {
      setCreatingTicket(false);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="h-64 animate-pulse rounded-xl border border-slate-800 bg-[#0B1022]" />
      </div>
    );
  }

  if (!user) {
    const loginTarget = initialTab === 'info' ? '/info' : initialTab === 'support' ? '/support' : '/dashboard';
    return (
      <div className="mx-auto max-w-xl px-4 py-10 sm:py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-white">
          {initialTab === 'info' ? 'Report Info & Downloads' : 'Customer Dashboard'}
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Sign in to view your report progress, approved PDF downloads, and order history.
        </p>
        <div className="mt-6 flex flex-col sm:flex-row justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(`/login?redirect=${encodeURIComponent(loginTarget)}`)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => onNavigate(`/register?redirect=${encodeURIComponent(loginTarget)}`)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200"
          >
            Register
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-7 sm:py-10 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-indigo-300">
            Customer Workspace
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl break-words">
            {user.role === 'admin' ? 'Storefront Owner' : user.full_name}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span className="break-all">
              {user.role === 'admin' ? 'Owner Workspace Preview' : user.email}
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {firestoreListening
                  ? 'Firestore Live Sync Active'
                  : sseConnected
                    ? 'Real-Time Updates Active'
                    : 'Connecting Live Updates...'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          {isAuthReady && !isVerifiedFirebaseUser && (
            <button
              type="button"
              disabled={signingInGoogle}
              onClick={() => {
                void signInWithGoogleLiveSync().catch((err: any) =>
                  setActionError(err?.message || 'Google sign-in cancelled.'),
                );
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/20 disabled:opacity-50"
            >
              <span>{signingInGoogle ? 'Connecting...' : 'Enable Google Firestore Sync'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAllAlerts((prev) => !prev)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B1022] px-3 py-2 text-xs font-medium text-slate-200 hover:border-indigo-400"
          >
            <Bell className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
            <span>Notifications</span>
            <span className="font-mono text-xs text-emerald-300 tabular-nums">
              ({unreadAlerts.length})
            </span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await logout();
              onNavigate('/');
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white sm:order-last"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>

          <div className="flex w-full sm:w-auto items-center gap-1 overflow-x-auto rounded-lg border border-slate-800 bg-[#0B1022] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`shrink-0 min-h-[38px] rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                activeTab === 'orders' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Order History
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('info')}
              className={`shrink-0 min-h-[38px] rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                activeTab === 'info' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Info
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`shrink-0 min-h-[38px] rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                activeTab === 'profile' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Profile
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('support')}
              className={`shrink-0 min-h-[38px] rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                activeTab === 'support' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Support ({tickets.length})
            </button>
          </div>
        </div>
      </div>

      {/* Real-Time Document Ready Alerts Banner */}
      {(unreadAlerts.length > 0 || showAllAlerts) && (
        <section aria-label="Order status notifications" className="mt-6 space-y-3">
          {unreadAlerts.length === 0 ? (
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#0B1022] px-4 py-3 text-xs text-slate-400">
              <span>No unread status notifications. You will be alerted immediately when an order moves from In Progress to Ready.</span>
              <button
                type="button"
                onClick={() => setShowAllAlerts(false)}
                className="text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
          ) : (
            unreadAlerts.map((alert) => {
              const isPaymentAlert = alert.toStage === 'Pending Payment';
              return (
                <div
                  key={alert.id}
                  role="status"
                  className={`flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
                    isPaymentAlert
                      ? 'border-indigo-500/50 bg-indigo-500/10'
                      : 'border-emerald-500/50 bg-emerald-500/10'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {isPaymentAlert ? (
                      <CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-indigo-300" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
                    )}
                    <div className="text-xs space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-semibold text-white">
                        <span>
                          {isPaymentAlert
                            ? 'Eligibility Approved · Payment Requested'
                            : 'Document Ready'}
                        </span>
                        <span
                          className={`font-mono ${
                            isPaymentAlert ? 'text-indigo-300' : 'text-emerald-300'
                          }`}
                        >
                          {alert.orderNumber}
                        </span>
                        <span className="text-slate-300">
                          ({alert.fromStage} → {alert.toStage})
                        </span>
                      </div>
                      <p className={isPaymentAlert ? 'text-indigo-100/90' : 'text-emerald-100/90'}>
                        {alert.message}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {alert.orderId > 0 &&
                      (isPaymentAlert ? (
                        <button
                          type="button"
                          onClick={() => onNavigate(`/checkout/${alert.orderId}`)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                        >
                          <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Complete Payment</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('orders');
                            void openOrderDetail(alert.orderId);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View &amp; Download</span>
                        </button>
                      ))}
                    <button
                      type="button"
                      aria-label="Dismiss notification"
                      onClick={() => handleDismissAlert(alert)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs ${
                        isPaymentAlert
                          ? 'border-indigo-500/40 text-indigo-100 hover:bg-indigo-500/20'
                          : 'border-emerald-500/40 text-emerald-100 hover:bg-emerald-500/20'
                      }`}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Dismiss</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>
      )}

      {actionError && (
        <div role="alert" className="mt-5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div role="status" className="mt-5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs text-emerald-200">
          {actionSuccess}
        </div>
      )}

      {activeTab === 'info' && (
        <CustomerInfoTab
          orders={orders}
          loadingOrders={loadingOrders}
          firestoreStatusByOrder={firestoreStatusByOrder}
          onDownloadPdf={(ordId, ordNum, title) => handleDownloadPdf(ordId, ordNum, title)}
          onInspectOrder={(ordId) => {
            setActiveTab('orders');
            void openOrderDetail(ordId);
          }}
          onNavigate={onNavigate}
        />
      )}

      {activeTab === 'orders' && (
        <div className="mt-6 sm:mt-8 grid gap-6 sm:gap-8 lg:grid-cols-12">
          <div className={selectedOrder ? 'min-w-0 lg:col-span-7' : 'min-w-0 lg:col-span-12'}>
            {loadingOrders ? (
              <div className="h-56 animate-pulse rounded-xl border border-slate-800 bg-[#0B1022]" />
            ) : orders.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-8 sm:p-12 text-center">
                <h2 className="font-display text-lg font-semibold text-white">No Orders Yet</h2>
                <p className="mt-1.5 text-sm text-slate-400">
                  Browse our bespoke PDF services to submit your first custom brief.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('/marketplace')}
                  className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-5 py-2.5 text-xs font-semibold text-white"
                >
                  Explore Services
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-3 sm:hidden">
                  {orders.map((ord) => (
                    <div
                      key={ord.id}
                      className="rounded-xl border border-slate-800 bg-[#0B1022] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs text-indigo-300 break-all">
                            {ord.order_number}
                          </div>
                          <div className="mt-0.5 font-medium text-sm text-white break-words">
                            {ord.product_snapshot_title}
                          </div>
                          <div className="text-xs text-slate-400 break-words">
                            {ord.project_title || 'Custom PDF brief'}
                          </div>
                        </div>
                        <div className="font-mono text-xs font-semibold text-white tabular-nums shrink-0">
                          {formatAmountDisplayFromPaise(ord.amount_paise)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3">
                        <StatusText status={ord.status} />
                        <div className="flex flex-wrap items-center gap-2">
                          {ord.status === 'PENDING_PAYMENT' && (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/checkout/${ord.id}`)}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-md bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              <CreditCard className="h-3 w-3" aria-hidden="true" />
                              <span>Pay</span>
                            </button>
                          )}
                          {(ord.status === 'APPROVED' || ord.status === 'DELIVERED') &&
                            ord.approved_delivery_id && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleDownloadPdf(
                                    ord.id,
                                    ord.order_number,
                                    ord.project_title || ord.product_snapshot_title,
                                  )
                                }
                                className="inline-flex min-h-[38px] items-center gap-1 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                              >
                                <Download className="h-3 w-3" aria-hidden="true" />
                                <span>PDF</span>
                              </button>
                            )}
                          {(ord.status === 'APPROVED' || ord.status === 'DELIVERED') &&
                            ord.category_slug === 'academic-project-reports' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigate(
                                    `/services/edit-academic-document?refOrder=${encodeURIComponent(ord.order_number)}`,
                                  )
                                }
                                className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                              >
                                <Edit3 className="h-3 w-3" aria-hidden="true" />
                                <span>Free Edit</span>
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => openOrderDetail(ord.id)}
                            className="inline-flex min-h-[38px] items-center rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-400"
                          >
                            Details
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-800 bg-[#0B1022]">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-800 bg-[#0F1631] text-xs font-medium text-slate-400">
                      <tr>
                        <th className="px-3.5 py-3">Order</th>
                        {!selectedOrder && <th className="px-3.5 py-3">Service</th>}
                        <th className="px-3.5 py-3">Status</th>
                        <th className="px-3.5 py-3 text-right">Amount</th>
                        <th className="px-3.5 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {orders.map((ord) => (
                        <tr key={ord.id} className="hover:bg-slate-900/40">
                          <td className="px-3.5 py-3.5 whitespace-nowrap">
                            <div className="font-mono text-xs text-indigo-300">{ord.order_number}</div>
                            {selectedOrder && (
                              <div className="mt-0.5 text-xs text-slate-300 truncate max-w-[160px]">
                                {ord.product_snapshot_title}
                              </div>
                            )}
                          </td>
                          {!selectedOrder && (
                            <td className="px-3.5 py-3.5 max-w-[200px]">
                              <div className="font-medium text-white truncate">{ord.product_snapshot_title}</div>
                              <div className="text-xs text-slate-400 truncate">
                                {ord.project_title || 'Custom PDF brief'}
                              </div>
                            </td>
                          )}
                          <td className="px-3.5 py-3.5 whitespace-nowrap">
                            <StatusText status={ord.status} />
                          </td>
                          <td className="px-3.5 py-3.5 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                            {formatAmountDisplayFromPaise(ord.amount_paise)}
                          </td>
                          <td className="px-3.5 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {ord.status === 'PENDING_PAYMENT' && (
                                <button
                                  type="button"
                                  onClick={() => onNavigate(`/checkout/${ord.id}`)}
                                  className="inline-flex items-center gap-1 rounded-md bg-indigo-500 px-2.5 py-1.5 text-xs font-semibold text-white"
                                >
                                  <CreditCard className="h-3 w-3" aria-hidden="true" />
                                  <span>Pay</span>
                                </button>
                              )}
                              {(ord.status === 'APPROVED' || ord.status === 'DELIVERED') &&
                                ord.approved_delivery_id && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDownloadPdf(
                                        ord.id,
                                        ord.order_number,
                                        ord.project_title || ord.product_snapshot_title,
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950"
                                  >
                                    <Download className="h-3 w-3" aria-hidden="true" />
                                    <span>PDF</span>
                                  </button>
                                )}
                              {(ord.status === 'APPROVED' || ord.status === 'DELIVERED') &&
                                ord.category_slug === 'academic-project-reports' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onNavigate(
                                        `/services/edit-academic-document?refOrder=${encodeURIComponent(ord.order_number)}`,
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                                  >
                                    <Edit3 className="h-3 w-3" aria-hidden="true" />
                                    <span>Free Edit</span>
                                  </button>
                                )}
                              <button
                                type="button"
                                onClick={() => openOrderDetail(ord.id)}
                                className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-400"
                              >
                                Details
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {selectedOrder && (
            <div className="min-w-0 lg:col-span-5">
              <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-4 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-indigo-300 break-all">
                      {selectedOrder.order.order_number}
                    </div>
                    <h2 className="mt-1 font-display text-lg font-bold text-white break-words">
                      {selectedOrder.requirements?.project_title ||
                        selectedOrder.order.product_snapshot_title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(null)}
                    className="shrink-0 min-h-[36px] px-2 text-xs text-slate-400 hover:text-white"
                  >
                    Close
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <StatusText status={selectedOrder.order.status as OrderStatus} showCode />
                  <button
                    type="button"
                    onClick={() => onNavigate(`/track/${selectedOrder.order.order_number}`)}
                    className="inline-flex min-h-[36px] items-center gap-1 text-indigo-300 hover:text-indigo-200"
                  >
                    <span>Tracking Timeline</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#060914] p-3 text-xs space-y-2">
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-300">
                    <span className="text-slate-400 shrink-0">Name:</span>
                    <span className="text-white font-medium sm:text-right break-words">
                      {selectedOrder.requirements?.customer_full_name || user.full_name}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-300">
                    <span className="text-slate-400 shrink-0">Email:</span>
                    <span className="text-slate-200 sm:text-right break-all">
                      {selectedOrder.requirements?.customer_email || user.email}
                    </span>
                  </div>
                  {selectedOrder.requirements?.enrollment_number && (
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-300">
                      <span className="text-slate-400 shrink-0">Enrollment #:</span>
                      <span className="font-mono text-indigo-300 sm:text-right break-all">
                        {selectedOrder.requirements.enrollment_number}
                      </span>
                    </div>
                  )}
                  {selectedOrder.order.reference_order_number && (
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-300">
                      <span className="text-slate-400 shrink-0">Original Academic Order:</span>
                      <span className="font-mono text-emerald-300 sm:text-right break-all">
                        {selectedOrder.order.reference_order_number}
                      </span>
                    </div>
                  )}
                </div>

                {selectedOrder.order.status === 'APPLIED' && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-100">
                    Application submitted with zero upfront charge. Payment unlocks once the storefront owner approves your eligibility.
                  </div>
                )}

                {selectedOrder.order.status === 'ELIGIBILITY_REJECTED' && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-100">
                    {selectedOrder.order.admin_notes?.trim()
                      ? `Application declined: ${selectedOrder.order.admin_notes}`
                      : 'This application was marked not eligible by the storefront owner. No payment was taken.'}
                  </div>
                )}

                {selectedOrder.order.status === 'PENDING_PAYMENT' && (
                  <button
                    type="button"
                    onClick={() => onNavigate(`/checkout/${selectedOrder.order.id}`)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                  >
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                    <span>Eligibility Approved · Complete Payment</span>
                  </button>
                )}

                {isOrderPrePaymentEditable(selectedOrder.order.status) && (
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(
                        `/services/${selectedOrder.order.product_slug}?editOrderId=${selectedOrder.order.id}`,
                      )
                    }
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/20"
                  >
                    Edit Application Requirements
                  </button>
                )}

                <div className="space-y-2 text-xs text-slate-300">
                  <div className="font-semibold text-slate-200">Submitted Instructions</div>
                  <p className="whitespace-pre-wrap break-words rounded-lg border border-slate-800 bg-[#060914] p-3 text-slate-300">
                    {selectedOrder.requirements?.instructions?.trim() || 'None provided'}
                  </p>
                </div>

                {selectedOrder.canDownload && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
                    <div className="text-xs font-semibold text-emerald-200">
                      Document Ready for Download (v{selectedOrder.delivery?.version_number})
                    </div>
                    {selectedOrder.delivery?.release_note && (
                      <p className="text-xs text-emerald-100/80 break-words">
                        Owner Note: {selectedOrder.delivery.release_note}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadPdf(
                          selectedOrder.order.id,
                          selectedOrder.order.order_number,
                          selectedOrder.requirements?.project_title ||
                            selectedOrder.order.product_snapshot_title,
                        )
                      }
                      className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Download Approved PDF</span>
                    </button>
                  </div>
                )}

                {(selectedOrder.order.status === 'APPROVED' ||
                  selectedOrder.order.status === 'DELIVERED') &&
                  selectedOrder.order.revision_count < selectedOrder.order.revision_limit && (
                    <form onSubmit={handleRevisionSubmit} className="border-t border-slate-800 pt-4 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">Request Revision</span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {selectedOrder.order.revision_count} / {selectedOrder.order.revision_limit} used
                        </span>
                      </div>
                      <textarea
                        rows={3}
                        required
                        minLength={5}
                        value={revisionNotes}
                        onChange={(e) => setRevisionNotes(e.target.value)}
                        placeholder="Describe specific edits needed in your PDF..."
                        className="w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs text-white focus:border-indigo-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={requestingRevision}
                        className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{requestingRevision ? 'Submitting...' : 'Submit Revision Request'}</span>
                      </button>
                    </form>
                  )}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'profile' && (
        <div className="mt-6 sm:mt-8 grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B1022] p-5 sm:p-8">
            <div className="flex items-center gap-2 text-indigo-300">
              <User className="h-5 w-5" aria-hidden="true" />
              <h2 className="font-display text-xl font-bold text-white">Customer Profile</h2>
            </div>
            <form onSubmit={handleSaveProfile} className="mt-6 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="prof-name" className="block text-xs font-medium text-slate-300">
                    Full Name
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prof-phone" className="block text-xs font-medium text-slate-300">
                    Phone Number
                  </label>
                  <input
                    id="prof-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="prof-org" className="block text-xs font-medium text-slate-300">
                    University / Organization
                  </label>
                  <input
                    id="prof-org"
                    type="text"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prof-level" className="block text-xs font-medium text-slate-300">
                    Academic / Role Level
                  </label>
                  <input
                    id="prof-level"
                    type="text"
                    value={academicLevel}
                    onChange={(e) => setAcademicLevel(e.target.value)}
                    placeholder="e.g. M.Tech / Senior Designer"
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="prof-cite" className="block text-xs font-medium text-slate-300">
                    Preferred Citation Format
                  </label>
                  <select
                    id="prof-cite"
                    value={citationStyle}
                    onChange={(e) => setCitationStyle(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  >
                    <option value="IEEE">IEEE</option>
                    <option value="APA 7th">APA 7th</option>
                    <option value="Springer LNCS">Springer LNCS</option>
                    <option value="MLA">MLA</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="prof-state" className="block text-xs font-medium text-slate-300">
                    Billing State (India)
                  </label>
                  <input
                    id="prof-state"
                    type="text"
                    value={billingState}
                    onChange={(e) => setBillingState(e.target.value)}
                    placeholder="e.g. Maharashtra / Karnataka"
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3.5 py-2.5 text-sm text-white focus:border-indigo-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          </div>

          <div className="min-w-0 lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B1022] p-5 sm:p-6 space-y-4 self-start">
            <div className="flex items-center gap-2 text-emerald-300">
              <HardDriveDownload className="h-5 w-5" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-white">Device Storage Access</h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              Grant storage permission so approved PDFs save visibly to your device Downloads folder or Files app on desktop and mobile devices.
            </p>
            <div className="rounded-lg border border-slate-800 bg-[#060914] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Permission Status:</span>
                <span
                  className={
                    storagePermission.granted
                      ? 'font-semibold text-emerald-300'
                      : 'font-semibold text-amber-300'
                  }
                >
                  {storagePermission.granted ? 'Granted' : 'Ask Before Download'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Save Target:</span>
                <span className="text-slate-200 text-right">{deviceCapabilities.recommendedSaveLabel}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {!storagePermission.granted ? (
                <button
                  type="button"
                  onClick={async () => {
                    const updated = await requestBrowserStoragePermission({ remember: true });
                    setStoragePermission(updated);
                    setActionSuccess('Device storage permission granted for approved PDF downloads.');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Grant Storage Permission</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    clearDeviceStoragePermission();
                    setStoragePermission(readDeviceStoragePermission());
                    setActionSuccess('Device storage preference reset. We will ask before your next PDF download.');
                  }}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:border-amber-400 hover:text-amber-200"
                >
                  Reset Storage Permission
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'support' && (
        <div className="mt-6 sm:mt-8 grid gap-6 sm:gap-8 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-5">
            <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-5 sm:p-6">
              <div className="flex items-center gap-2 text-indigo-300">
                <LifeBuoy className="h-5 w-5" aria-hidden="true" />
                <h2 className="font-display text-lg font-bold text-white">Open Support Ticket</h2>
              </div>
              <form onSubmit={handleCreateTicket} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="tkt-order" className="block text-xs font-medium text-slate-300">
                    Related Order (Optional)
                  </label>
                  <select
                    id="tkt-order"
                    value={ticketOrderId}
                    onChange={(e) => setTicketOrderId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-sm text-white"
                  >
                    <option value="">General Inquiry</option>
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.order_number} — {o.product_snapshot_title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="tkt-subject" className="block text-xs font-medium text-slate-300">
                    Subject
                  </label>
                  <input
                    id="tkt-subject"
                    type="text"
                    required
                    minLength={4}
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="e.g. Question about chapter formatting"
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label htmlFor="tkt-msg" className="block text-xs font-medium text-slate-300">
                    Message
                  </label>
                  <textarea
                    id="tkt-msg"
                    rows={4}
                    required
                    minLength={10}
                    value={ticketMessage}
                    onChange={(e) => setTicketMessage(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creatingTicket}
                  className="min-h-[44px] w-full rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {creatingTicket ? 'Sending...' : 'Submit Ticket'}
                </button>
              </form>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-7 space-y-4">
            <h2 className="font-display text-lg font-bold text-white">Your Support Tickets</h2>
            {tickets.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-8 text-sm text-slate-400">
                No support tickets created yet.
              </div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="rounded-xl border border-slate-800 bg-[#0B1022] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-indigo-300">
                      {t.ticket_number} {t.order_number ? `· ${t.order_number}` : ''}
                    </span>
                    <span className="capitalize text-slate-300">{t.status.replace('_', ' ')}</span>
                  </div>
                  <h3 className="mt-2 font-semibold text-white">{t.subject}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">{t.message}</p>
                  {t.admin_reply && (
                    <div className="mt-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-100">
                      <div className="font-semibold text-indigo-200">Studio Reply:</div>
                      <p className="mt-1">{t.admin_reply}</p>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
      <DeviceDownloadModal
        target={downloadTarget}
        onClose={() => {
          setDownloadTarget(null);
          setStoragePermission(readDeviceStoragePermission());
        }}
        onDownloaded={() => {
          setStoragePermission(readDeviceStoragePermission());
          void loadDashboardData(true);
          if (downloadTarget && selectedOrder?.order?.id === downloadTarget.orderId) {
            void openOrderDetail(downloadTarget.orderId, true);
          }
          setActionSuccess('Approved PDF is ready and saving visibly to your device.');
        }}
      />
    </div>
  );
}
