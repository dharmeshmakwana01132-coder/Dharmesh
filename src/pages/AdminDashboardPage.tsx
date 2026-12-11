import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  FileUp,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Package,
  Radio,
  RefreshCw,
  RotateCcw,
  Shield,
  UploadCloud,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { GoogleSheetsSyncPanel } from '../components/GoogleSheetsSyncPanel';
import { StatusText } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useFirebase } from '../context/FirebaseContext';
import { apiRequest, fetchAuthorizedBlobUrl, triggerAuthorizedDownload } from '../lib/api';
import { subscribeLiveOrderStream } from '../lib/sseClient';
import {
  markAdminNotificationRead,
  publishAdminStatusChangeToFirestore,
  subscribeAdminRealtimeUpdates,
  type FirestoreAdminNotificationDoc,
} from '../services/firestoreOrderSync';
import { googleSheetsService } from '../services/googleSheetsService';
import {
  formatAmountDisplayFromPaise,
  formatINR,
  formatINRFromPaise,
  getNextAllowedStatuses,
  isOrderPaidOrBeyond,
  ORDER_STATUSES,
  ORDER_STATUS_META,
  type OrderStatus,
} from '../shared/orderLogic';
import { isAuthorizedAdminAccount } from '../shared/ownerPolicy';
import { shouldAttachAdminFirestoreListeners } from '../shared/realtimeOrderLogic';
import { checkIsFirebaseAdmin } from '../services/firestoreOrderSync';
import type { Category, Product, SupportTicket } from '../types/marketplace';

interface AdminDashboardPageProps {
  onNavigate: (path: string) => void;
}

type AdminSection =
  | 'overview'
  | 'orders'
  | 'products'
  | 'customers'
  | 'sheets'
  | 'payments'
  | 'downloads'
  | 'support';

interface UnifiedAdminNotification {
  id: string;
  source: 'firestore' | 'live_stream';
  type: 'new_order' | 'new_user' | 'payment_submitted' | 'revision_requested';
  orderNumber: string;
  backendOrderId: number;
  customerName: string;
  customerEmail: string;
  serviceTitle: string;
  projectTitle: string;
  amountPaise: number;
  isFreeEdit: boolean;
  message: string;
  isRead: boolean;
  createdAtMs: number;
}

interface SheetsIntegrationConfig {
  google_spreadsheet_id: string;
  google_spreadsheet_title: string;
  google_sheet_name: string;
  google_customers_sheet_name: string;
  auto_sync_customers: number;
  last_synced_at: string | null;
  last_customers_synced_at: string | null;
}

export function AdminDashboardPage({ onNavigate }: AdminDashboardPageProps) {
  const { user, adminNeedsSetup, loading: authLoading, login, bootstrapAdmin, logout } = useAuth();
  const {
    firebaseUser,
    isAuthReady,
    isVerifiedFirebaseUser,
    isFirebaseAdmin,
    firestoreReachable,
    signingInGoogle,
    signInWithGoogleLiveSync,
    signOutFirebase,
  } = useFirebase();
  const isOwnerUser = isAuthorizedAdminAccount(user);

  // Admin Login / First-run Bootstrap state
  const [authEmail, setAuthEmail] = useState('');
  const [authFullName, setAuthFullName] = useState('Storefront Owner');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Real-time admin notifications
  const [sseConnected, setSseConnected] = useState(false);
  const [firestoreListening, setFirestoreListening] = useState(false);
  const [firestoreAdminNotifs, setFirestoreAdminNotifs] = useState<UnifiedAdminNotification[]>([]);
  const [streamAdminNotifs, setStreamAdminNotifs] = useState<UnifiedAdminNotification[]>([]);
  const [dismissedAdminNotifIds, setDismissedAdminNotifIds] = useState<Record<string, boolean>>({});
  const statusFilterRef = useRef('ALL');
  const orderSearchRef = useRef('');

  // Console state
  const [section, setSection] = useState<AdminSection>('overview');
  const [stats, setStats] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [orderSearch, setOrderSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [paymentsData, setPaymentsData] = useState<{
    payments: any[];
    webhooks: any[];
    config?: {
      upiId: string;
      upiPayeeName: string;
      upiConfigured: boolean;
      razorpayConfigured?: boolean;
      razorpayKeyIdConfigured?: boolean;
      razorpaySecretConfigured?: boolean;
      razorpayWebhookConfigured?: boolean;
      razorpayMode?: 'sandbox' | 'test' | 'live';
      razorpayKeyId?: string;
    };
  }>({
    payments: [],
    webhooks: [],
  });
  const [cfgUpiId, setCfgUpiId] = useState('');
  const [cfgUpiPayeeName, setCfgUpiPayeeName] = useState('Project Market');
  const [savingPayConfig, setSavingPayConfig] = useState(false);
  const [testingRazorpay, setTestingRazorpay] = useState(false);
  const [razorpayTestResult, setRazorpayTestResult] = useState<{
    configured: boolean;
    connected: boolean;
    mode: 'sandbox' | 'test' | 'live';
    webhookConfigured: boolean;
    keyIdPreview: string;
    message: string;
  } | null>(null);
  const [copiedRazorpayWebhookUrl, setCopiedRazorpayWebhookUrl] = useState(false);
  const [downloadLogs, setDownloadLogs] = useState<any[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);

  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');

  // Order fulfilment actions
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [statusTarget, setStatusTarget] = useState<OrderStatus | ''>('');
  const [statusNote, setStatusNote] = useState('');
  const [eligibilityNote, setEligibilityNote] = useState('');
  const [processingEligibility, setProcessingEligibility] = useState(false);

  // Single-order Google Sheets export & Auto-Sync state
  const [singleExportConfirm, setSingleExportConfirm] = useState<{
    spreadsheetId: string;
    spreadsheetTitle: string;
    sheetName: string;
  } | null>(null);
  const [exportingSingleOrder, setExportingSingleOrder] = useState(false);
  const [sheetsConfig, setSheetsConfig] = useState<SheetsIntegrationConfig | null>(null);
  const [hasGoogleSheetsToken, setHasGoogleSheetsToken] = useState(() =>
    Boolean(googleSheetsService.getAccessToken()),
  );
  const [sessionAutoSyncAuthorized, setSessionAutoSyncAuthorized] = useState(false);
  const [autoSyncBusy, setAutoSyncBusy] = useState(false);
  const [lastAutoSyncMsg, setLastAutoSyncMsg] = useState('');
  const [autoSyncError, setAutoSyncError] = useState('');
  const [autoSyncConfirmOpen, setAutoSyncConfirmOpen] = useState(false);
  const autoSyncingRef = useRef(false);

  // Product editing state
  const [editingPrices, setEditingPrices] = useState<Record<number, string>>({});
  const [editingTurnaround, setEditingTurnaround] = useState<Record<number, string>>({});
  const [newProdTitle, setNewProdTitle] = useState('');
  const [newProdSubtitle, setNewProdSubtitle] = useState('');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('499');
  const [newProdDays, setNewProdDays] = useState('3');
  const [newProdCategory, setNewProdCategory] = useState('');

  // Support ticket reply
  const [ticketReplies, setTicketReplies] = useState<Record<number, string>>({});
  const [ticketStatuses, setTicketStatuses] = useState<Record<number, 'open' | 'in_review' | 'resolved'>>({});

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  useEffect(() => {
    statusFilterRef.current = statusFilter;
    orderSearchRef.current = orderSearch;
  }, [statusFilter, orderSearch]);

  const loadAllAdminData = useCallback(async () => {
    try {
      const [statsRes, ordersRes, prodRes, catRes, custRes, payRes, dlRes, tktRes, sheetsRes] =
        await Promise.all([
          apiRequest<{ stats: any }>('/api/admin/stats'),
          apiRequest<{ orders: any[] }>(
            `/api/admin/orders?status=${encodeURIComponent(statusFilterRef.current)}&q=${encodeURIComponent(orderSearchRef.current)}`,
          ),
          apiRequest<{ products: Product[] }>('/api/admin/products'),
          apiRequest<{ categories: Category[] }>('/api/catalog/categories'),
          apiRequest<{ customers: any[] }>('/api/admin/customers'),
          apiRequest<{ payments: any[]; webhooks: any[]; config?: any }>('/api/admin/payments'),
          apiRequest<{ logs: any[] }>('/api/admin/download-logs'),
          apiRequest<{ tickets: SupportTicket[] }>('/api/admin/support-tickets'),
          apiRequest<{ config: SheetsIntegrationConfig }>('/api/admin/google-sheets-config').catch(
            () => ({ config: null as unknown as SheetsIntegrationConfig }),
          ),
        ]);

      setStats(statsRes.stats);
      setOrders(ordersRes.orders);
      setProducts(prodRes.products);
      setCategories(catRes.categories);
      if (!newProdCategory && catRes.categories[0]) {
        setNewProdCategory(String(catRes.categories[0].id));
      }
      setCustomers(custRes.customers);
      if (sheetsRes?.config) {
        setSheetsConfig(sheetsRes.config);
      }
      setPaymentsData(payRes);
      if (payRes.config) {
        setCfgUpiId(payRes.config.upiId || '');
        setCfgUpiPayeeName(payRes.config.upiPayeeName || 'Project Market');
      }
      setDownloadLogs(dlRes.logs);
      setTickets(tktRes.tickets);

      const priceMap: Record<number, string> = {};
      const dayMap: Record<number, string> = {};
      for (const p of prodRes.products) {
        priceMap[p.id] = String(p.price_inr);
        dayMap[p.id] = String(p.turnaround_days);
      }
      setEditingPrices(priceMap);
      setEditingTurnaround(dayMap);

      const replyMap: Record<number, string> = {};
      const stMap: Record<number, 'open' | 'in_review' | 'resolved'> = {};
      for (const t of tktRes.tickets) {
        replyMap[t.id] = t.admin_reply || '';
        stMap[t.id] = t.status;
      }
      setTicketReplies(replyMap);
      setTicketStatuses(stMap);
    } catch (err: any) {
      setBannerError(err.message || 'Failed to load administrator data.');
    }
  }, [newProdCategory]);

  // Keep Google Sheets OAuth in-memory token status synchronized at console level
  useEffect(() => {
    if (authLoading || !isOwnerUser) return;
    const unsub = googleSheetsService.initAuth(
      (_u, token) => {
        setHasGoogleSheetsToken(Boolean(token));
      },
      () => {
        setHasGoogleSheetsToken(false);
        setSessionAutoSyncAuthorized(false);
      },
    );
    return unsub;
  }, [authLoading, isOwnerUser]);

  const runAutoSyncCustomersNow = useCallback(
    async (forceAuthorize = false) => {
      const authorized = forceAuthorize || sessionAutoSyncAuthorized;
      const token = googleSheetsService.getAccessToken();
      if (
        !authorized ||
        !token ||
        !sheetsConfig?.google_spreadsheet_id ||
        Number(sheetsConfig.auto_sync_customers ?? 1) !== 1 ||
        customers.length === 0 ||
        autoSyncingRef.current
      ) {
        return;
      }

      autoSyncingRef.current = true;
      setAutoSyncBusy(true);
      setAutoSyncError('');
      try {
        const targetTab = sheetsConfig.google_customers_sheet_name || 'Customers';
        const res = await googleSheetsService.appendNewCustomers(
          sheetsConfig.google_spreadsheet_id,
          targetTab,
          customers,
          { accessToken: token },
        );
        if (res.appendedCount > 0) {
          const updated = await apiRequest<{ config: SheetsIntegrationConfig }>(
            '/api/admin/google-sheets-config',
            {
              method: 'PUT',
              body: {
                spreadsheetId: sheetsConfig.google_spreadsheet_id,
                spreadsheetTitle: sheetsConfig.google_spreadsheet_title || '',
                sheetName: sheetsConfig.google_sheet_name || 'Orders',
                customersSheetName: res.sheetName,
                autoSyncCustomers: true,
                markCustomersSynced: true,
              },
            },
          );
          if (updated.config) {
            setSheetsConfig(updated.config);
          }
          setLastAutoSyncMsg(
            `Auto-synced ${res.appendedCount} new customer(s) (${res.appendedEmails.join(', ')}) to "${res.sheetName}" at ${new Date().toLocaleTimeString('en-IN')}.`,
          );
        }
      } catch (err: any) {
        setAutoSyncError(err?.message || 'Auto-sync to Google Sheets encountered an error.');
      } finally {
        autoSyncingRef.current = false;
        setAutoSyncBusy(false);
      }
    },
    [sessionAutoSyncAuthorized, sheetsConfig, customers],
  );

  useEffect(() => {
    if (
      sessionAutoSyncAuthorized &&
      hasGoogleSheetsToken &&
      sheetsConfig?.google_spreadsheet_id &&
      Number(sheetsConfig.auto_sync_customers ?? 1) === 1 &&
      customers.length > 0
    ) {
      void runAutoSyncCustomersNow();
    }
  }, [
    sessionAutoSyncAuthorized,
    hasGoogleSheetsToken,
    sheetsConfig?.google_spreadsheet_id,
    sheetsConfig?.auto_sync_customers,
    customers.length,
    runAutoSyncCustomersNow,
  ]);

  useEffect(() => {
    if (!authLoading && isOwnerUser) {
      void loadAllAdminData();
    }
  }, [authLoading, user?.id, isOwnerUser, statusFilter, orderSearch, loadAllAdminData]);

  // Real-time SSE admin notifications (works immediately upon admin login)
  useEffect(() => {
    if (authLoading || !isOwnerUser) return;
    setSseConnected(false);

    const unsub = subscribeLiveOrderStream(
      (evt) => {
        if (evt.kind === 'admin_new_user') {
          void loadAllAdminData();
          setStreamAdminNotifs((prev) => {
            if (prev.some((n) => n.id === evt.eventId)) return prev;
            return [
              {
                id: evt.eventId,
                source: 'live_stream',
                type: 'new_user',
                orderNumber: evt.orderNumber,
                backendOrderId: 0,
                customerName: evt.customerName,
                customerEmail: evt.customerEmail,
                serviceTitle: evt.serviceTitle,
                projectTitle: evt.projectTitle,
                amountPaise: 0,
                isFreeEdit: false,
                message: evt.message,
                isRead: false,
                createdAtMs: Date.now(),
              },
              ...prev,
            ];
          });
        } else if (evt.kind === 'admin_new_order' || evt.kind === 'admin_payment_submitted') {
          void loadAllAdminData();
          setStreamAdminNotifs((prev) => {
            if (prev.some((n) => n.id === evt.eventId)) return prev;
            return [
              {
                id: evt.eventId,
                source: 'live_stream',
                type: evt.kind === 'admin_new_order' ? 'new_order' : 'payment_submitted',
                orderNumber: evt.orderNumber,
                backendOrderId: evt.orderId,
                customerName: evt.customerName,
                customerEmail: evt.customerEmail,
                serviceTitle: evt.serviceTitle,
                projectTitle: evt.projectTitle,
                amountPaise: evt.amountPaise,
                isFreeEdit: evt.isFreeEdit,
                message: evt.message,
                isRead: false,
                createdAtMs: Date.now(),
              },
              ...prev,
            ];
          });
        } else if (evt.kind === 'order_status_updated' && evt.newStatus === 'REVISION_REQUIRED') {
          void loadAllAdminData();
          setStreamAdminNotifs((prev) => [
            {
              id: evt.eventId,
              source: 'live_stream',
              type: 'revision_requested',
              orderNumber: evt.orderNumber,
              backendOrderId: evt.orderId,
              customerName: evt.customerName,
              customerEmail: evt.customerEmail,
              serviceTitle: evt.serviceTitle,
              projectTitle: evt.projectTitle,
              amountPaise: evt.amountPaise,
              isFreeEdit: evt.isFreeEdit,
              message: evt.message,
              isRead: false,
              createdAtMs: Date.now(),
            },
            ...prev,
          ]);
        }
      },
      () => setSseConnected(true),
    );

    return () => {
      setSseConnected(false);
      unsub();
    };
  }, [authLoading, user?.id, isOwnerUser, loadAllAdminData]);

  // Real-time Firestore admin onSnapshot listeners (strictly gated on verified matching owner Google Auth + reachable backend)
  useEffect(() => {
    if (
      !shouldAttachAdminFirestoreListeners({
        authLoading,
        isOwnerUser,
        isVerifiedFirebaseUser,
        isFirebaseAdmin,
        firestoreReachable,
        firebaseEmail: firebaseUser?.email,
        backendEmail: user?.email,
      })
    ) {
      setFirestoreListening(false);
      return;
    }

    setFirestoreListening(true);
    const unsub = subscribeAdminRealtimeUpdates({
      onNotifications: (docs: FirestoreAdminNotificationDoc[]) => {
        setFirestoreAdminNotifs(
          docs.map((n) => ({
            id: n.notificationId,
            source: 'firestore',
            type: n.type,
            orderNumber: n.orderNumber,
            backendOrderId: n.backendOrderId,
            customerName: n.customerName,
            customerEmail: n.customerEmail,
            serviceTitle: n.serviceTitle,
            projectTitle: n.projectTitle,
            amountPaise: n.amountPaise,
            isFreeEdit: n.isFreeEdit,
            message: n.message,
            isRead: n.isRead,
            createdAtMs: n.createdAtMs,
          })),
        );
        if (docs.some((n) => !n.isRead)) {
          void loadAllAdminData();
        }
      },
      onOrderStatuses: () => {
        // Keep stats/orders fresh on external Firestore status updates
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
    isOwnerUser,
    isVerifiedFirebaseUser,
    isFirebaseAdmin,
    firestoreReachable,
    firebaseUser?.email,
    user?.email,
    loadAllAdminData,
  ]);

  const adminNotifications = useMemo(() => {
    const merged = new Map<string, UnifiedAdminNotification>();
    for (const n of streamAdminNotifs) {
      merged.set(`${n.orderNumber}_${n.type}`, {
        ...n,
        isRead: n.isRead || Boolean(dismissedAdminNotifIds[n.id]),
      });
    }
    for (const n of firestoreAdminNotifs) {
      merged.set(`${n.orderNumber}_${n.type}`, {
        ...n,
        isRead: n.isRead || Boolean(dismissedAdminNotifIds[n.id]),
      });
    }
    return Array.from(merged.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [streamAdminNotifs, firestoreAdminNotifs, dismissedAdminNotifIds]);

  const unreadAdminNotifications = useMemo(
    () => adminNotifications.filter((n) => !n.isRead),
    [adminNotifications],
  );

  const handleDismissAdminNotif = async (notif: UnifiedAdminNotification) => {
    setDismissedAdminNotifIds((prev) => ({ ...prev, [notif.id]: true }));
    if (notif.source === 'firestore') {
      await markAdminNotificationRead(notif.id).catch(() => {});
    }
  };

  const openAdminOrder = async (orderId: number, preserveBanner = false) => {
    if (!preserveBanner) {
      setBannerError('');
      setBannerSuccess('');
    }
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    try {
      const detail = await apiRequest(`/api/admin/orders/${orderId}`);
      setSelectedOrder(detail);
      const allowed = getNextAllowedStatuses(detail.order.status as OrderStatus, 'admin');
      setStatusTarget(allowed[0] || '');
      setStatusNote('');
      setReviewNotes('');
      setEligibilityNote('');
    } catch (err: any) {
      setBannerError(err.message || 'Could not load order details.');
    }
  };

  const handleManualPdfUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder?.order || !pdfFile) return;
    setUploadingPdf(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const formData = new FormData();
      formData.append('pdf', pdfFile);
      await apiRequest(`/api/admin/orders/${selectedOrder.order.id}/upload-pdf`, {
        method: 'POST',
        body: formData,
        isFormData: true,
      });
      void publishAdminStatusChangeToFirestore({
        orderNumber: selectedOrder.order.order_number,
        backendOrderId: selectedOrder.order.id,
        customerEmail:
          selectedOrder.requirements?.customer_email || selectedOrder.order.customer_email,
        customerName:
          selectedOrder.requirements?.customer_full_name || selectedOrder.order.customer_name,
        serviceTitle: selectedOrder.order.product_snapshot_title,
        projectTitle:
          selectedOrder.requirements?.project_title || selectedOrder.order.product_snapshot_title,
        previousStatus: selectedOrder.order.status,
        newStatus: 'UNDER_REVIEW',
        amountPaise: Number(selectedOrder.order.amount_paise || 0),
        isFreeEdit: Number(selectedOrder.order.amount_paise || 0) === 0,
        note: 'PDF draft uploaded for quality review.',
      }).catch(() => {});
      setPdfFile(null);
      setBannerSuccess('PDF validated and uploaded privately. Ready for preview and approval.');
      await openAdminOrder(selectedOrder.order.id, true);
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'PDF upload failed.');
    } finally {
      setUploadingPdf(false);
    }
  };

  const handlePreviewVersion = async (orderId: number, versionId: number, label: string) => {
    setBannerError('');
    try {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      const url = await fetchAuthorizedBlobUrl(
        `/api/admin/orders/${orderId}/versions/${versionId}/preview`,
      );
      setPreviewBlobUrl(url);
      setPreviewLabel(label);
    } catch (err: any) {
      setBannerError(err.message || 'Could not preview PDF.');
    }
  };

  const handleReviewVersion = async (
    orderId: number,
    versionId: number,
    action: 'approve' | 'request_revision' | 'reject',
  ) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      await apiRequest(`/api/admin/orders/${orderId}/versions/${versionId}/review`, {
        method: 'POST',
        body: { action, notes: reviewNotes },
      });
      if (selectedOrder?.order?.id === orderId) {
        const nextStatus: OrderStatus = action === 'approve' ? 'APPROVED' : 'REVISION_REQUIRED';
        void publishAdminStatusChangeToFirestore({
          orderNumber: selectedOrder.order.order_number,
          backendOrderId: selectedOrder.order.id,
          customerEmail:
            selectedOrder.requirements?.customer_email || selectedOrder.order.customer_email,
          customerName:
            selectedOrder.requirements?.customer_full_name || selectedOrder.order.customer_name,
          serviceTitle: selectedOrder.order.product_snapshot_title,
          projectTitle:
            selectedOrder.requirements?.project_title ||
            selectedOrder.order.product_snapshot_title,
          previousStatus: selectedOrder.order.status,
          newStatus: nextStatus,
          amountPaise: Number(selectedOrder.order.amount_paise || 0),
          isFreeEdit: Number(selectedOrder.order.amount_paise || 0) === 0,
          note:
            reviewNotes ||
            (action === 'approve'
              ? 'Final PDF approved and Ready for customer download.'
              : 'Revision requested on draft PDF.'),
        }).catch(() => {});
      }
      setBannerSuccess(
        action === 'approve'
          ? 'PDF approved and released to customer for authenticated download.'
          : 'Revision status recorded for this PDF version.',
      );
      setReviewNotes('');
      await openAdminOrder(orderId, true);
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Review decision failed.');
    }
  };

  const handleStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder?.order || !statusTarget) return;
    setBannerError('');
    setBannerSuccess('');
    try {
      const targetStatus = statusTarget as OrderStatus;
      await apiRequest(`/api/admin/orders/${selectedOrder.order.id}/status`, {
        method: 'PATCH',
        body: { status: targetStatus, note: statusNote },
      });
      void publishAdminStatusChangeToFirestore({
        orderNumber: selectedOrder.order.order_number,
        backendOrderId: selectedOrder.order.id,
        customerEmail:
          selectedOrder.requirements?.customer_email || selectedOrder.order.customer_email,
        customerName:
          selectedOrder.requirements?.customer_full_name || selectedOrder.order.customer_name,
        serviceTitle: selectedOrder.order.product_snapshot_title,
        projectTitle:
          selectedOrder.requirements?.project_title || selectedOrder.order.product_snapshot_title,
        previousStatus: selectedOrder.order.status,
        newStatus: targetStatus,
        amountPaise: Number(selectedOrder.order.amount_paise || 0),
        isFreeEdit: Number(selectedOrder.order.amount_paise || 0) === 0,
        note: statusNote || `Order transitioned to ${targetStatus}.`,
      }).catch(() => {});
      setBannerSuccess(`Order status transitioned to ${targetStatus}.`);
      setStatusNote('');
      await openAdminOrder(selectedOrder.order.id, true);
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Status transition rejected.');
    }
  };

  const handleEligibilityDecision = async (
    orderId: number,
    decision: 'approve' | 'reject',
  ) => {
    if (!selectedOrder?.order) return;
    setProcessingEligibility(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await apiRequest<{
        order: any;
        decision: 'approve' | 'reject';
        message: string;
      }>(`/api/admin/orders/${orderId}/eligibility`, {
        method: 'POST',
        body: { decision, note: eligibilityNote },
      });

      const nextStatus: OrderStatus =
        decision === 'approve' ? 'PENDING_PAYMENT' : 'ELIGIBILITY_REJECTED';

      void publishAdminStatusChangeToFirestore({
        orderNumber: selectedOrder.order.order_number,
        backendOrderId: selectedOrder.order.id,
        customerEmail:
          selectedOrder.requirements?.customer_email || selectedOrder.order.customer_email,
        customerName:
          selectedOrder.requirements?.customer_full_name || selectedOrder.order.customer_name,
        serviceTitle: selectedOrder.order.product_snapshot_title,
        projectTitle:
          selectedOrder.requirements?.project_title || selectedOrder.order.product_snapshot_title,
        previousStatus: selectedOrder.order.status,
        newStatus: nextStatus,
        amountPaise: Number(selectedOrder.order.amount_paise || 0),
        isFreeEdit: Number(selectedOrder.order.amount_paise || 0) === 0,
        note:
          eligibilityNote.trim() ||
          (decision === 'approve'
            ? 'Application approved as eligible. Payment requested from customer.'
            : 'Application declined during eligibility review.'),
      }).catch(() => {});

      setBannerSuccess(
        res.message ||
          (decision === 'approve'
            ? 'Customer approved as eligible and payment has been requested.'
            : 'Application marked not eligible.'),
      );
      setEligibilityNote('');
      await openAdminOrder(orderId, true);
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Unable to save eligibility decision.');
    } finally {
      setProcessingEligibility(false);
    }
  };

  const handleSaveProduct = async (product: Product) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      await apiRequest(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        body: {
          price_inr: Number(editingPrices[product.id] ?? product.price_inr),
          turnaround_days: Number(editingTurnaround[product.id] ?? product.turnaround_days),
        },
      });
      setBannerSuccess(`Updated pricing for ${product.title}.`);
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Failed to update product.');
    }
  };

  const handleToggleProductActive = async (product: Product) => {
    setBannerError('');
    try {
      await apiRequest(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        body: { is_active: !Boolean(product.is_active) },
      });
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Failed to toggle product availability.');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError('');
    setBannerSuccess('');
    try {
      await apiRequest('/api/admin/products', {
        method: 'POST',
        body: {
          categoryId: Number(newProdCategory),
          title: newProdTitle,
          subtitle: newProdSubtitle,
          description: newProdDesc,
          price_inr: Number(newProdPrice),
          turnaround_days: Number(newProdDays),
          revision_limit: 2,
        },
      });
      setNewProdTitle('');
      setNewProdSubtitle('');
      setNewProdDesc('');
      setBannerSuccess('New service added to marketplace.');
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Failed to create service.');
    }
  };

  const handleRequestSingleOrderExport = async () => {
    if (!selectedOrder?.order) return;
    setBannerError('');
    setBannerSuccess('');
    try {
      const token = googleSheetsService.getAccessToken();
      if (!token) {
        setSection('sheets');
        setBannerError(
          'Sign in with Google and link a spreadsheet in the Google Sheets tab first to export order details.',
        );
        return;
      }
      const cfgRes = await apiRequest<{
        config: {
          google_spreadsheet_id: string;
          google_spreadsheet_title: string;
          google_sheet_name: string;
        };
      }>('/api/admin/google-sheets-config');
      const cfg = cfgRes.config;
      if (!cfg?.google_spreadsheet_id) {
        setSection('sheets');
        setBannerError('Create or connect a Google Spreadsheet in the Google Sheets tab first.');
        return;
      }
      const sheetName = cfg.google_sheet_name || 'Orders';
      setSingleExportConfirm({
        spreadsheetId: cfg.google_spreadsheet_id,
        spreadsheetTitle: cfg.google_spreadsheet_title || 'Linked Google Spreadsheet',
        sheetName,
      });
    } catch (err: any) {
      setBannerError(err.message || 'Unable to prepare Google Sheets export.');
    }
  };

  const handleConfirmSingleOrderExport = async () => {
    if (!selectedOrder?.order || !singleExportConfirm) return;
    setExportingSingleOrder(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await googleSheetsService.exportSingleOrder(
        singleExportConfirm.spreadsheetId,
        singleExportConfirm.sheetName,
        selectedOrder,
      );
      await apiRequest('/api/admin/google-sheets-config', {
        method: 'PUT',
        body: {
          spreadsheetId: singleExportConfirm.spreadsheetId,
          spreadsheetTitle: singleExportConfirm.spreadsheetTitle,
          sheetName: singleExportConfirm.sheetName,
          markSynced: true,
        },
      });
      if (res.appendedCount === 0) {
        setBannerSuccess(
          `Order ${selectedOrder.order.order_number} is already recorded in "${singleExportConfirm.sheetName}".`,
        );
      } else {
        setBannerSuccess(
          `Exported order ${selectedOrder.order.order_number} and its customer requirement form data to "${singleExportConfirm.spreadsheetTitle}" → "${singleExportConfirm.sheetName}".`,
        );
      }
    } catch (err: any) {
      setBannerError(err.message || 'Failed to export order to Google Sheet.');
    } finally {
      setExportingSingleOrder(false);
      setSingleExportConfirm(null);
    }
  };

  const handleSaveTicket = async (ticketId: number) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      await apiRequest(`/api/admin/support-tickets/${ticketId}`, {
        method: 'PATCH',
        body: {
          status: ticketStatuses[ticketId] || 'in_review',
          admin_reply: ticketReplies[ticketId] || '',
        },
      });
      setBannerSuccess('Support ticket updated.');
      await loadAllAdminData();
    } catch (err: any) {
      setBannerError(err.message || 'Failed to update ticket.');
    }
  };

  const handleAdminAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      if (adminNeedsSetup) {
        await bootstrapAdmin({
          email: authEmail,
          fullName: authFullName,
          password: authPassword,
        });
      } else {
        const logged = await login(authEmail, authPassword, { ownerOnly: true });
        if (!isAuthorizedAdminAccount(logged)) {
          setAuthError(
            'Access denied. Only the authorized storefront owner can access the Owner Console.',
          );
        }
      }
    } catch (err: any) {
      setAuthError(err.message || 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  // Gate: Not logged in as sole designated storefront owner
  if (!user || !isOwnerUser) {
    return (
      <div className="mx-auto max-w-md px-4 py-8 sm:py-14">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-8">
          <div className="flex items-center gap-2 text-blue-700">
            <Shield className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold text-slate-900">
              {adminNeedsSetup ? 'Claim Storefront Owner Account' : 'Owner Admin Sign In'}
            </h1>
          </div>
          <p className="mt-2 text-sm text-slate-600 break-words">
            {adminNeedsSetup
              ? 'First-run setup: create the sole storefront owner account to manage manual PDF fulfilment, pricing, and approvals.'
              : 'Restricted exclusively to the authorized Project Market storefront owner.'}
          </p>

          {user && !isOwnerUser && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 break-words">
              Currently signed in as customer ({user.email}). Only the authorized storefront owner can access the Owner Console. Sign out to continue.
              <button
                type="button"
                onClick={logout}
                className="ml-2 underline font-semibold text-amber-950"
              >
                Sign out
              </button>
            </div>
          )}

          <form onSubmit={handleAdminAuth} className="mt-6 space-y-4">
            {adminNeedsSetup && (
              <div>
                <label htmlFor="admin-fullname" className="block text-xs font-medium text-slate-700">
                  Owner Name
                </label>
                <input
                  id="admin-fullname"
                  type="text"
                  required
                  value={authFullName}
                  onChange={(e) => setAuthFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
            )}
            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium text-slate-700">
                Administrator Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Enter owner email"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium text-slate-700">
                {adminNeedsSetup ? 'Create Owner Password (min 8 chars)' : 'Owner Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={8}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>

            {authError && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="min-h-[44px] w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {authSubmitting
                ? 'Authenticating...'
                : adminNeedsSetup
                  ? 'Initialize Owner Console'
                  : 'Enter Owner Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navButtons: Array<{ id: AdminSection; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders & Fulfilment', icon: FileUp },
    { id: 'products', label: 'Products & Pricing', icon: Package },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'sheets', label: 'Google Sheets', icon: FileSpreadsheet },
    { id: 'payments', label: 'Payments & Webhooks', icon: CreditCard },
    { id: 'downloads', label: 'Download Logs', icon: Download },
    { id: 'support', label: 'Support Tickets', icon: LifeBuoy },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:py-8 sm:px-6 lg:px-8">
      <div className="grid gap-6 lg:gap-8 lg:grid-cols-12">
        {/* Sidebar on Desktop / Horizontal Swipeable Nav Strip on Mobile & Tablet */}
        <aside className="min-w-0 lg:col-span-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 space-y-2.5 shadow-xs">
            <div className="border-b border-slate-200 px-1 sm:px-2 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                  Owner Console
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-emerald-700">
                  <Bell className="h-3 w-3" aria-hidden="true" />
                  <span>{unreadAdminNotifications.length}</span>
                </span>
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
                Storefront Owner
              </div>
              <div className="text-xs text-slate-500">Verified Owner Session</div>
              <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                <Radio className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {firestoreListening
                    ? 'Firestore Live Alerts On'
                    : sseConnected
                      ? 'Live Order Alerts Active'
                      : 'Connecting Alerts...'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0">
              {navButtons.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`flex shrink-0 lg:w-full min-h-[40px] items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2 lg:block lg:space-y-1.5">
              {isAuthReady && (!isVerifiedFirebaseUser || !isFirebaseAdmin) && (
                <button
                  type="button"
                  disabled={signingInGoogle}
                  onClick={() => {
                    void signInWithGoogleLiveSync()
                      .then(async (signedUser) => {
                        const signedEmail = (signedUser?.email || '').trim().toLowerCase();
                        const ownerEmail = (user?.email || '').trim().toLowerCase();
                        if (
                          signedUser &&
                          (!signedEmail ||
                            signedEmail !== ownerEmail ||
                            !(await checkIsFirebaseAdmin(signedUser)))
                        ) {
                          await signOutFirebase();
                          setBannerError(
                            'Google Firestore Sync in Owner Console requires signing in with the authorized owner Google account.',
                          );
                        }
                      })
                      .catch((err: any) =>
                        setBannerError(err?.message || 'Google admin sign-in cancelled.'),
                      );
                  }}
                  className="flex flex-1 lg:w-full min-h-[40px] items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                >
                  <span>
                    {signingInGoogle ? 'Connecting...' : 'Enable Google Firestore Sync'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await logout();
                  onNavigate('/');
                }}
                className="flex lg:w-full min-h-[40px] items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Admin Workspace */}
        <main className="min-w-0 lg:col-span-9 space-y-6">
          {unreadAdminNotifications.length > 0 && (
            <section
              aria-label="Live order and user notifications"
              className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-900">
                  <Bell className="h-4 w-4 text-blue-700" aria-hidden="true" />
                  <span>Live Order &amp; User Alerts ({unreadAdminNotifications.length})</span>
                </div>
              </div>
              <div className="space-y-2">
                {unreadAdminNotifications.slice(0, 5).map((notif) => (
                  <div
                    key={notif.id}
                    role="status"
                    className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-white p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                        <span className="font-mono text-blue-700">{notif.orderNumber}</span>
                        <span>· {notif.customerName}</span>
                        {notif.type === 'new_user' ? (
                          <span className="font-mono text-[11px] font-semibold text-blue-700">
                            New User
                          </span>
                        ) : (
                          <span className="font-mono font-semibold text-emerald-700">
                            {formatAmountDisplayFromPaise(notif.amountPaise)}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-600">{notif.message}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {notif.backendOrderId > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSection('orders');
                            void openAdminOrder(notif.backendOrderId, true);
                          }}
                          className="rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                        >
                          Inspect Order
                        </button>
                      ) : notif.type === 'new_user' ? (
                        <button
                          type="button"
                          onClick={() => setSection('customers')}
                          className="rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                        >
                          View Customers
                        </button>
                      ) : null}
                      <button
                        type="button"
                        aria-label="Mark notification read"
                        onClick={() => handleDismissAdminNotif(notif)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Mark Read</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {bannerError && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-700">
              {bannerError}
            </div>
          )}
          {bannerSuccess && (
            <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
              {bannerSuccess}
            </div>
          )}

          {section === 'overview' && (
            <div className="space-y-6">
              <h1 className="font-display text-2xl font-bold text-slate-900">Storefront Overview</h1>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="text-xs font-medium text-slate-500">Verified Revenue (INR)</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINRFromPaise(stats?.totalRevenuePaise || 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="text-xs font-medium text-slate-500">Paid &amp; Active Orders</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {stats?.paidOrdersCount || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="text-xs font-medium text-slate-500">Registered Customers</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {stats?.customersCount || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="text-xs font-medium text-slate-500">Approved Downloads</div>
                  <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {stats?.totalDownloadsCount || 0}
                  </div>
                </div>
              </div>

              {(stats?.byStatus?.APPLIED || 0) > 0 && (
                <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                      Eligibility Approval Needed ({stats.byStatus.APPLIED})
                    </div>
                    <p className="text-xs text-amber-800">
                      {stats.byStatus.APPLIED} customer application(s) are waiting for your eligibility approval before payment is requested.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('APPLIED');
                      setSection('orders');
                    }}
                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Review Applications
                  </button>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Recent Fulfilment Queue
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('orders')}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800"
                  >
                    Manage all orders
                  </button>
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Order</th>
                        <th className="py-2 pr-3">Customer</th>
                        <th className="py-2 pr-3">Service</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {orders.slice(0, 6).map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono font-semibold text-blue-700">
                            <button
                              type="button"
                              onClick={() => {
                                setSection('orders');
                                void openAdminOrder(o.id);
                              }}
                              className="hover:underline"
                            >
                              {o.order_number}
                            </button>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">{o.customer_name}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{o.product_snapshot_title}</td>
                          <td className="py-2.5 pr-3">
                            <StatusText status={o.status} />
                          </td>
                          <td className="py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {formatINRFromPaise(o.amount_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {section === 'orders' && (
            <div className="space-y-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Orders &amp; Manual Fulfilment
                </h1>
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                  {(stats?.byStatus?.APPLIED || 0) > 0 && statusFilter !== 'APPLIED' && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('APPLIED')}
                      className="min-h-[40px] rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                    >
                      Pending Eligibility ({stats.byStatus.APPLIED})
                    </button>
                  )}
                  <select
                    aria-label="Filter orders by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="min-h-[40px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    <option value="ALL">All Statuses</option>
                    {ORDER_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {ORDER_STATUS_META[st]?.label || st} ({st})
                      </option>
                    ))}
                  </select>
                  <input
                    type="search"
                    aria-label="Search orders"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Order #, email, title..."
                    className="min-h-[40px] w-full sm:w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-3">Order #</th>
                      <th className="px-3 py-3">Customer</th>
                      <th className="px-3 py-3">Service &amp; Brief</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3 text-right">Amount</th>
                      <th className="px-3 py-3 text-right">Ver</th>
                      <th className="px-3 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {orders.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No orders match the current filter.
                        </td>
                      </tr>
                    ) : (
                      orders.map((ord) => (
                        <tr key={ord.id} className="hover:bg-slate-50">
                          <td className="px-3 py-3 font-mono font-semibold text-blue-700 whitespace-nowrap">
                            {ord.order_number}
                          </td>
                          <td className="px-3 py-3 max-w-[160px]">
                            <div className="font-medium text-slate-900 truncate">{ord.customer_name}</div>
                            <div className="text-[11px] text-slate-500 truncate">{ord.customer_email}</div>
                          </td>
                          <td className="px-3 py-3 max-w-[170px]">
                            <div className="text-slate-800 truncate">{ord.product_snapshot_title}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {ord.project_title}
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <StatusText status={ord.status} />
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatINRFromPaise(ord.amount_paise)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                            v{ord.version_count || 0}
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openAdminOrder(ord.id)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {selectedOrder && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6 space-y-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between border-b border-slate-200 pb-4">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold text-blue-700 break-all">
                        {selectedOrder.order.order_number} · {selectedOrder.order.customer_name} (
                        {selectedOrder.order.customer_email})
                      </div>
                      <h2 className="mt-1 font-display text-xl font-bold text-slate-900 break-words">
                        {selectedOrder.requirements?.project_title ||
                          selectedOrder.order.product_snapshot_title}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                      <StatusText status={selectedOrder.order.status} showCode />
                      <button
                        type="button"
                        onClick={handleRequestSingleOrderExport}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
                        <span>Export to Google Sheet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedOrder(null)}
                        className="min-h-[38px] px-2 text-xs font-medium text-slate-500 hover:text-slate-900"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {/* Owner Eligibility Approval Gate (Runs before payment is requested) */}
                  {(selectedOrder.order.status === 'APPLIED' ||
                    selectedOrder.order.status === 'ELIGIBILITY_REJECTED') && (
                    <div
                      className={`rounded-xl border p-4 sm:p-5 space-y-3 ${
                        selectedOrder.order.status === 'APPLIED'
                          ? 'border-amber-200 bg-amber-50'
                          : 'border-rose-200 bg-rose-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-display text-base font-semibold text-slate-900">
                            {selectedOrder.order.status === 'APPLIED'
                              ? 'Customer Eligibility Review (Payment Locked)'
                              : 'Application Declined (Not Eligible)'}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-700">
                            {selectedOrder.order.status === 'APPLIED'
                              ? 'Approve this customer as eligible to unlock their Razorpay & UPI payment options and notify them immediately.'
                              : 'You previously marked this application not eligible. You can reconsider and request payment below if appropriate.'}
                          </p>
                        </div>
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatINRFromPaise(selectedOrder.order.amount_paise)}
                        </span>
                      </div>

                      <div>
                        <label
                          htmlFor="admin-eligibility-note"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Optional Eligibility Message / Reason for Customer
                        </label>
                        <input
                          id="admin-eligibility-note"
                          type="text"
                          maxLength={500}
                          value={eligibilityNote}
                          onChange={(e) => setEligibilityNote(e.target.value)}
                          placeholder="e.g. Project scope confirmed — please complete payment to begin."
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={processingEligibility}
                          onClick={() =>
                            handleEligibilityDecision(selectedOrder.order.id, 'approve')
                          }
                          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {processingEligibility
                              ? 'Saving...'
                              : selectedOrder.order.status === 'ELIGIBILITY_REJECTED'
                                ? 'Reconsider & Request Payment'
                                : 'Approve Eligibility & Request Payment'}
                          </span>
                        </button>

                        {selectedOrder.order.status === 'APPLIED' && (
                          <button
                            type="button"
                            disabled={processingEligibility}
                            onClick={() =>
                              handleEligibilityDecision(selectedOrder.order.id, 'reject')
                            }
                            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                            <span>Decline Application</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Customer Brief & Reference Files */}
                  <div className="grid gap-6 lg:grid-cols-2">
                    <div className="min-w-0 space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Customer &amp; Order Requirements
                      </h3>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs space-y-2.5">
                        <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-700">
                          <span className="text-slate-500 shrink-0">Full Name:</span>
                          <span className="font-medium text-slate-900 sm:text-right break-words">
                            {selectedOrder.requirements?.customer_full_name || selectedOrder.order.customer_name}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-700">
                          <span className="text-slate-500 shrink-0">Email Address:</span>
                          <span className="text-slate-700 sm:text-right break-all">
                            {selectedOrder.requirements?.customer_email || selectedOrder.order.customer_email}
                          </span>
                        </div>
                        {(selectedOrder.order.category_slug === 'academic-project-reports' ||
                          selectedOrder.requirements?.enrollment_number) && (
                          <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-700">
                            <span className="text-slate-500 shrink-0">Student Enrollment #:</span>
                            <span className="font-mono font-semibold text-blue-700 sm:text-right break-all">
                              {selectedOrder.requirements?.enrollment_number || '—'}
                            </span>
                          </div>
                        )}
                        <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 border-t border-slate-200 pt-2 text-slate-700">
                          <span className="text-slate-500 shrink-0">Pages / Citation:</span>
                          <span className="font-mono sm:text-right">
                            {selectedOrder.requirements?.target_pages} pages ·{' '}
                            {selectedOrder.requirements?.citation_style}
                          </span>
                        </div>
                        {selectedOrder.requirements?.deadline_date && (
                          <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-3 text-slate-700">
                            <span className="text-slate-500 shrink-0">Deadline:</span>
                            <span className="font-mono sm:text-right">{selectedOrder.requirements.deadline_date}</span>
                          </div>
                        )}
                        {Object.entries(selectedOrder.requirements?.custom_fields || {}).map(
                          ([k, v]) => (
                            <div key={k} className="border-t border-slate-200 pt-2 break-words">
                              <span className="text-slate-500 capitalize">{k.replace(/_/g, ' ')}: </span>
                              <span className="text-slate-900">{String(v)}</span>
                            </div>
                          ),
                        )}
                        <div className="border-t border-slate-200 pt-2">
                          <div className="text-slate-500 mb-1">Instructions:</div>
                          <p className="whitespace-pre-wrap break-words text-slate-700 leading-relaxed">
                            {selectedOrder.requirements?.instructions?.trim() || 'None provided'}
                          </p>
                        </div>
                        {selectedOrder.order.customer_revision_notes && (
                          <div className="border-t border-amber-200 pt-2 text-amber-800 break-words">
                            <div className="font-semibold">Customer Revision Notes:</div>
                            <p className="mt-1">{selectedOrder.order.customer_revision_notes}</p>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 space-y-4">
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Reference Attachments ({selectedOrder.attachments?.length || 0})
                        </h3>
                        {selectedOrder.attachments?.length === 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            No reference attachments uploaded by customer.
                          </p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {selectedOrder.attachments.map((att: any) => (
                              <li
                                key={att.id}
                                className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                              >
                                <span className="truncate text-slate-800 pr-2">
                                  {att.original_filename}{' '}
                                  <span className="font-mono text-slate-500">
                                    ({Math.max(1, Math.round(att.size_bytes / 1024))} KB)
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    triggerAuthorizedDownload(
                                      `/api/orders/${selectedOrder.order.id}/attachments/${att.id}/download`,
                                      att.original_filename,
                                    )
                                  }
                                  className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap"
                                >
                                  Download
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Manual Status Transition */}
                      <form
                        onSubmit={handleStatusUpdate}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3"
                      >
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Update Order Status
                        </h3>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <select
                            aria-label="Target order status"
                            value={statusTarget}
                            onChange={(e) => setStatusTarget(e.target.value as OrderStatus)}
                            className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            <option value="">Select next status...</option>
                            {getNextAllowedStatuses(selectedOrder.order.status, 'admin').map(
                              (st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ),
                            )}
                          </select>
                          <button
                            type="submit"
                            disabled={!statusTarget}
                            className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                          >
                            Apply Status
                          </button>
                        </div>
                        <input
                          type="text"
                          value={statusNote}
                          onChange={(e) => setStatusNote(e.target.value)}
                          placeholder="Optional internal note for status log..."
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                        />
                      </form>
                    </div>
                  </div>

                  {/* Manual PDF Upload & Approval Gate */}
                  <div className="border-t border-slate-200 pt-5 space-y-4">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                      <div>
                        <h3 className="font-display text-base font-semibold text-slate-900">
                          Manual PDF Upload &amp; Quality Approval
                        </h3>
                        <p className="text-xs text-slate-600">
                          {isOrderPaidOrBeyond(selectedOrder.order.status)
                            ? 'Upload your manually prepared PDF. Only explicitly approved versions can be downloaded by the customer.'
                            : 'PDF upload activates after eligibility is approved and customer payment is verified.'}
                        </p>
                      </div>

                      <form onSubmit={handleManualPdfUpload} className="flex w-full sm:w-auto flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          disabled={!isOrderPaidOrBeyond(selectedOrder.order.status)}
                          aria-label="Select manual PDF deliverable"
                          onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                          className="w-full min-w-0 max-w-full sm:w-auto text-xs text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-2 file:text-xs file:font-medium file:text-slate-900 disabled:opacity-45"
                        />
                        <button
                          type="submit"
                          disabled={!pdfFile || uploadingPdf || !isOrderPaidOrBeyond(selectedOrder.order.status)}
                          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                        >
                          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{uploadingPdf ? 'Uploading...' : 'Upload PDF Version'}</span>
                        </button>
                      </form>
                    </div>

                    {selectedOrder.versions?.length > 0 && (
                      <div className="space-y-3">
                        {selectedOrder.versions.map((ver: any) => (
                          <div
                            key={ver.id}
                            className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="text-xs space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-blue-700">
                                  Version {ver.version_number}
                                </span>
                                <span className="text-slate-800">{ver.original_filename}</span>
                                <span className="font-mono text-slate-500 tabular-nums">
                                  ({Math.max(1, Math.round(ver.size_bytes / 1024))} KB)
                                </span>
                              </div>
                              <div className="text-slate-600">
                                Review Status:{' '}
                                <span
                                  className={
                                    ver.review_status === 'approved'
                                      ? 'text-emerald-700 font-semibold'
                                      : ver.review_status === 'revision_required'
                                        ? 'text-amber-700 font-semibold'
                                        : 'text-blue-700 font-semibold'
                                  }
                                >
                                  {ver.review_status}
                                </span>
                                {ver.review_notes ? ` — ${ver.review_notes}` : ''}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handlePreviewVersion(
                                    selectedOrder.order.id,
                                    ver.id,
                                    `v${ver.version_number} · ${ver.original_filename}`,
                                  )
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Preview PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewVersion(selectedOrder.order.id, ver.id, 'approve')
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Approve &amp; Deliver</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewVersion(
                                    selectedOrder.order.id,
                                    ver.id,
                                    'request_revision',
                                  )
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Request Revision</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewVersion(selectedOrder.order.id, ver.id, 'reject')
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Reject</span>
                              </button>
                            </div>
                          </div>
                        ))}

                        <div>
                          <label htmlFor="admin-review-notes" className="block text-xs text-slate-600">
                            Review / Release Note (applied to next Approve / Revision click)
                          </label>
                          <input
                            id="admin-review-notes"
                            type="text"
                            value={reviewNotes}
                            onChange={(e) => setReviewNotes(e.target.value)}
                            placeholder="e.g. Verified all IEEE citations and architecture diagrams."
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    {previewBlobUrl && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-blue-700 break-all">
                            Administrator PDF Preview: {previewLabel}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(previewBlobUrl);
                              setPreviewBlobUrl(null);
                            }}
                            className="shrink-0 font-medium text-slate-600 hover:text-slate-900"
                          >
                            Close Preview
                          </button>
                        </div>
                        <iframe
                          title="Administrator PDF Preview"
                          src={previewBlobUrl}
                          className="h-[300px] sm:h-[460px] w-full rounded-lg border border-slate-200 bg-white"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {section === 'products' && (
            <div className="space-y-6">
              <h1 className="font-display text-2xl font-bold text-slate-900">Products &amp; INR Pricing</h1>
              <div className="space-y-3">
                {products.map((prod) => (
                  <div
                    key={prod.id}
                    className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs font-medium text-blue-700">
                        <span>{prod.category_name}</span>
                        {prod.category_under_maintenance ? (
                          <span className="font-semibold text-amber-700">
                            · Under Maintenance
                          </span>
                        ) : prod.price_inr === 0 ? (
                          <span className="font-semibold text-emerald-700">
                            · Free (₹0)
                          </span>
                        ) : null}
                      </div>
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        {prod.title}
                      </h2>
                      <p className="text-xs text-slate-600">{prod.subtitle}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-slate-600">
                        Price (₹)
                        <input
                          type="number"
                          min={0}
                          value={editingPrices[prod.id] ?? prod.price_inr}
                          onChange={(e) =>
                            setEditingPrices((prev) => ({ ...prev, [prod.id]: e.target.value }))
                          }
                          className="ml-2 w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                        />
                      </label>
                      <label className="text-xs text-slate-600">
                        Days
                        <input
                          type="number"
                          min={1}
                          value={editingTurnaround[prod.id] ?? prod.turnaround_days}
                          onChange={(e) =>
                            setEditingTurnaround((prev) => ({ ...prev, [prod.id]: e.target.value }))
                          }
                          className="ml-2 w-16 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleSaveProduct(prod)}
                        className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleProductActive(prod)}
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                          prod.is_active
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {prod.is_active ? 'Active' : 'Hidden'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateProduct}
                className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold text-slate-900">Add New PDF Service</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="new-prod-cat" className="block text-xs font-medium text-slate-700">
                      Category
                    </label>
                    <select
                      id="new-prod-cat"
                      value={newProdCategory}
                      onChange={(e) => setNewProdCategory(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="new-prod-title" className="block text-xs font-medium text-slate-700">
                      Service Title
                    </label>
                    <input
                      id="new-prod-title"
                      type="text"
                      required
                      value={newProdTitle}
                      onChange={(e) => setNewProdTitle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-prod-sub" className="block text-xs font-medium text-slate-700">
                      Subtitle
                    </label>
                    <input
                      id="new-prod-sub"
                      type="text"
                      required
                      value={newProdSubtitle}
                      onChange={(e) => setNewProdSubtitle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="new-prod-price" className="block text-xs font-medium text-slate-700">
                        Price (INR)
                      </label>
                      <input
                        id="new-prod-price"
                        type="number"
                        min={0}
                        required
                        value={newProdPrice}
                        onChange={(e) => setNewProdPrice(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-prod-days" className="block text-xs font-medium text-slate-700">
                        Turnaround Days
                      </label>
                      <input
                        id="new-prod-days"
                        type="number"
                        min={1}
                        required
                        value={newProdDays}
                        onChange={(e) => setNewProdDays(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <label htmlFor="new-prod-desc" className="block text-xs font-medium text-slate-700">
                    Description
                  </label>
                  <textarea
                    id="new-prod-desc"
                    rows={2}
                    required
                    minLength={10}
                    value={newProdDesc}
                    onChange={(e) => setNewProdDesc(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Create Service
                </button>
              </form>
            </div>
          )}

          {section === 'customers' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-slate-900">Customer Directory</h1>
                <button
                  type="button"
                  onClick={() => setSection('sheets')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                  <span>Manage Google Sheets</span>
                </button>
              </div>

              {/* Auto-Sync Status Banner in Customers Tab */}
              <div
                className={`rounded-xl border p-4 text-xs flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
                  sessionAutoSyncAuthorized &&
                  hasGoogleSheetsToken &&
                  sheetsConfig?.google_spreadsheet_id &&
                  Number(sheetsConfig.auto_sync_customers ?? 1) === 1
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      Auto-Sync New Registered Users to Google Sheets
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        autoSyncBusy
                          ? 'text-blue-700'
                          : sessionAutoSyncAuthorized &&
                              hasGoogleSheetsToken &&
                              sheetsConfig?.google_spreadsheet_id &&
                              Number(sheetsConfig.auto_sync_customers ?? 1) === 1
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }`}
                    >
                      ·{' '}
                      {autoSyncBusy
                        ? 'Syncing...'
                        : !sheetsConfig?.google_spreadsheet_id
                          ? 'Spreadsheet Not Linked'
                          : !hasGoogleSheetsToken
                            ? 'Google Sign-In Needed'
                            : Number(sheetsConfig.auto_sync_customers ?? 1) !== 1
                              ? 'Paused'
                              : sessionAutoSyncAuthorized
                                ? 'Auto-Sync Active'
                                : 'Ready — Confirm to Activate'}
                    </span>
                  </div>
                  <p className="text-slate-600">
                    {sheetsConfig?.google_spreadsheet_id
                      ? `Target: "${sheetsConfig.google_spreadsheet_title || sheetsConfig.google_spreadsheet_id}" → tab "${sheetsConfig.google_customers_sheet_name || 'Customers'}".`
                      : 'Link or create a Google Spreadsheet in the Google Sheets tab to automatically append every newly registered user.'}
                  </p>
                  {lastAutoSyncMsg && (
                    <p className="text-emerald-700">{lastAutoSyncMsg}</p>
                  )}
                  {autoSyncError && (
                    <p className="text-rose-700">{autoSyncError}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!sheetsConfig?.google_spreadsheet_id || !hasGoogleSheetsToken ? (
                    <button
                      type="button"
                      onClick={() => setSection('sheets')}
                      className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      {!hasGoogleSheetsToken ? 'Connect Google in Google Sheets' : 'Link Spreadsheet'}
                    </button>
                  ) : !sessionAutoSyncAuthorized ? (
                    <button
                      type="button"
                      disabled={autoSyncBusy}
                      onClick={() => setAutoSyncConfirmOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                    >
                      <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Activate Auto-Sync Now</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={autoSyncBusy}
                      onClick={() => void runAutoSyncCustomersNow()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${autoSyncBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>Sync Now</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Enrollment #</th>
                      <th className="px-4 py-3 font-medium">Organization</th>
                      <th className="px-4 py-3 font-medium">Terms</th>
                      <th className="px-4 py-3 text-right font-medium">Orders</th>
                      <th className="px-4 py-3 text-right font-medium">Total Spend (INR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {customers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{c.full_name}</div>
                          <div className="text-slate-500">{c.email}</div>
                        </td>
                        <td className="px-4 py-3 font-mono font-medium text-blue-700">
                          {c.latest_enrollment_number || '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{c.organization || '—'}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-mono text-[11px] font-medium ${
                              c.terms_accepted ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {c.terms_accepted ? 'Accepted' : 'Pending'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                          {c.orders_count}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatINRFromPaise(c.total_spent_paise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'sheets' && (
            <GoogleSheetsSyncPanel
              customers={customers}
              orders={orders}
              autoSyncAuthorized={sessionAutoSyncAuthorized}
              autoSyncBusy={autoSyncBusy}
              lastAutoSyncMsg={lastAutoSyncMsg}
              onAuthorizeAutoSync={(authorized) => {
                setSessionAutoSyncAuthorized(authorized);
                if (authorized) {
                  setHasGoogleSheetsToken(Boolean(googleSheetsService.getAccessToken()));
                }
              }}
              onSheetsConfigUpdated={(cfg) => {
                setSheetsConfig(cfg);
                setHasGoogleSheetsToken(Boolean(googleSheetsService.getAccessToken()));
              }}
            />
          )}

          {section === 'payments' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Razorpay &amp; UPI Payments
                </h1>
                <p className="mt-1 text-xs text-slate-600">
                  Configure your Indian UPI ID for GPay, PhonePe, Paytm, and BHIM, and monitor Razorpay INR checkout and webhook readiness.
                </p>
              </div>

              {/* Indian UPI Receiver Configuration Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Indian UPI Receiver (GPay · PhonePe · Paytm · BHIM)
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      Save your merchant or personal UPI ID (VPA) and payee display name to accept direct Any-UPI transfers alongside Razorpay Checkout.
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      paymentsData.config?.upiConfigured
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    {paymentsData.config?.upiConfigured ? 'UPI Receiver Connected' : 'Not Configured'}
                  </span>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBannerError('');
                    setBannerSuccess('');
                    setSavingPayConfig(true);
                    try {
                      const res = await apiRequest<{ config: any }>('/api/admin/payment-config', {
                        method: 'PUT',
                        body: {
                          upiId: cfgUpiId,
                          upiPayeeName: cfgUpiPayeeName,
                        },
                      });
                      setPaymentsData((prev) => ({ ...prev, config: res.config }));
                      setBannerSuccess('Saved Indian UPI receiver settings.');
                    } catch (err: any) {
                      setBannerError(err.message || 'Failed to save payment settings.');
                    } finally {
                      setSavingPayConfig(false);
                    }
                  }}
                  className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                >
                  <div>
                    <label htmlFor="cfg-upi-id" className="block text-xs font-medium text-slate-700">
                      UPI ID for Any UPI App (VPA)
                    </label>
                    <input
                      id="cfg-upi-id"
                      type="text"
                      value={cfgUpiId}
                      onChange={(e) => setCfgUpiId(e.target.value)}
                      placeholder="yourname@okaxis / yourname@ybl"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="cfg-upi-name" className="block text-xs font-medium text-slate-700">
                      UPI Payee Name
                    </label>
                    <input
                      id="cfg-upi-name"
                      type="text"
                      required
                      minLength={2}
                      value={cfgUpiPayeeName}
                      onChange={(e) => setCfgUpiPayeeName(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>

                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={savingPayConfig}
                      className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingPayConfig ? 'Saving...' : 'Save UPI Settings'}
                    </button>
                  </div>
                </form>
              </div>

              {/* Razorpay INR Payment Gateway Readiness */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Connect Razorpay (INR Cards, UPI &amp; NetBanking)
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      To receive real INR payments into your Razorpay-linked bank account, add{' '}
                      <code className="font-mono text-slate-800">RAZORPAY_KEY_ID</code> (<code className="font-mono text-slate-800">rzp_live_...</code>),{' '}
                      <code className="font-mono text-slate-800">RAZORPAY_KEY_SECRET</code>, and{' '}
                      <code className="font-mono text-slate-800">RAZORPAY_WEBHOOK_SECRET</code> in server environment secrets, and subscribe the Webhook URL below to{' '}
                      <code className="font-mono text-slate-800">payment.captured</code>, <code className="font-mono text-slate-800">order.paid</code>,{' '}
                      <code className="font-mono text-slate-800">payment.failed</code>, and <code className="font-mono text-slate-800">refund.processed</code>.
                      Secrets remain strictly server-side; Test Sandbox stays active until live/test keys are configured.
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                      paymentsData.config?.razorpayConfigured
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {paymentsData.config?.razorpayConfigured
                      ? `Razorpay API Connected (${(paymentsData.config.razorpayMode || 'test').toUpperCase()})`
                      : 'Test Sandbox Mode'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-600">
                    {paymentsData.config?.razorpayKeyId
                      ? <>Active Key ID: <code className="font-mono font-medium text-blue-700">{paymentsData.config.razorpayKeyId}</code></>
                      : 'Add your Razorpay API Keys from Razorpay Dashboard → Account & Settings → API Keys into server secrets.'}
                  </div>
                  <button
                    type="button"
                    disabled={testingRazorpay}
                    onClick={async () => {
                      setTestingRazorpay(true);
                      setRazorpayTestResult(null);
                      try {
                        const res = await apiRequest<{
                          configured: boolean;
                          connected: boolean;
                          mode: 'sandbox' | 'test' | 'live';
                          webhookConfigured: boolean;
                          keyIdPreview: string;
                          message: string;
                        }>('/api/admin/payments/test-razorpay', { method: 'POST' });
                        setRazorpayTestResult(res);
                      } catch (err: any) {
                        setRazorpayTestResult({
                          configured: false,
                          connected: false,
                          mode: 'sandbox',
                          webhookConfigured: false,
                          keyIdPreview: '',
                          message: err.message || 'Unable to test Razorpay API connection.',
                        });
                      } finally {
                        setTestingRazorpay(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${testingRazorpay ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>{testingRazorpay ? 'Testing...' : 'Test Razorpay API Connection'}</span>
                  </button>
                </div>

                <div className="grid gap-2 sm:grid-cols-4 text-[11px]">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-slate-500">RAZORPAY_KEY_ID</div>
                    <div className={`mt-0.5 font-mono font-semibold ${paymentsData.config?.razorpayKeyIdConfigured ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {paymentsData.config?.razorpayKeyIdConfigured ? 'Configured (Env)' : 'Set in Env Vars'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-slate-500">RAZORPAY_KEY_SECRET</div>
                    <div className={`mt-0.5 font-mono font-semibold ${paymentsData.config?.razorpaySecretConfigured ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {paymentsData.config?.razorpaySecretConfigured ? 'Configured (Env)' : 'Set in Env Vars'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-slate-500">RAZORPAY_WEBHOOK_SECRET</div>
                    <div className={`mt-0.5 font-mono font-semibold ${paymentsData.config?.razorpayWebhookConfigured ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {paymentsData.config?.razorpayWebhookConfigured ? 'Configured (Env)' : 'Set in Env Vars'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-slate-500">GATEWAY MODE (AUTO)</div>
                    <div className="mt-0.5 font-mono font-semibold text-blue-700 uppercase">
                      {paymentsData.config?.razorpayMode || 'sandbox'}
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                  <div className="font-semibold text-slate-900">Where to enter Razorpay credentials (not editable in browser)</div>
                  <p className="text-slate-600">
                    For security, Razorpay keys and secrets are never entered in browser forms. Add{' '}
                    <code className="font-mono text-slate-900">RAZORPAY_KEY_ID</code>,{' '}
                    <code className="font-mono text-slate-900">RAZORPAY_KEY_SECRET</code>, and{' '}
                    <code className="font-mono text-slate-900">RAZORPAY_WEBHOOK_SECRET</code> in{' '}
                    <span className="font-medium text-slate-900">Vercel → Project Settings → Environment Variables</span>{' '}
                    (or your server secrets / <code className="font-mono text-slate-900">.env</code>), then redeploy.{' '}
                    <span className="font-medium text-slate-900">Gateway Mode</span> switches automatically between{' '}
                    <code className="font-mono text-slate-900">TEST</code> (<code className="font-mono text-slate-900">rzp_test_...</code>) and{' '}
                    <code className="font-mono text-slate-900">LIVE</code> (<code className="font-mono text-slate-900">rzp_live_...</code>).
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="text-slate-600 mr-2">Razorpay Webhook Endpoint:</span>
                    <code className="font-mono font-medium text-blue-700">
                      {`${window.location.origin}/api/webhooks/razorpay`}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          `${window.location.origin}/api/webhooks/razorpay`,
                        );
                        setCopiedRazorpayWebhookUrl(true);
                        setTimeout(() => setCopiedRazorpayWebhookUrl(false), 1800);
                      } catch {
                        // Ignore clipboard errors
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    {copiedRazorpayWebhookUrl ? (
                      <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{copiedRazorpayWebhookUrl ? 'Copied' : 'Copy Razorpay Webhook URL'}</span>
                  </button>
                </div>

                {razorpayTestResult && (
                  <div
                    role="status"
                    className={`rounded-lg border p-3 text-xs ${
                      razorpayTestResult.connected
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {razorpayTestResult.message}
                  </div>
                )}
              </div>

              {/* Pending UPI Payment Verifications */}
              {paymentsData.payments.some((p) => p.status === 'pending_verification' && p.gateway === 'upi') && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
                  <h2 className="font-display text-base font-semibold text-amber-950">
                    Pending UPI Payment Verifications
                  </h2>
                  <div className="space-y-2.5">
                    {paymentsData.payments
                      .filter((p) => p.status === 'pending_verification' && p.gateway === 'upi')
                      .map((p) => {
                        const refValue = p.upi_utr;
                        return (
                          <div
                            key={`verify-${p.id}`}
                            className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-white p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-900">
                                <span className="font-mono text-blue-700">{p.order_number}</span> ·{' '}
                                <span className="uppercase font-mono text-slate-700">UPI</span> ·{' '}
                                {p.customer_name} ({p.customer_email}) ·{' '}
                                <span className="font-mono text-emerald-700">
                                  {formatINRFromPaise(p.amount_paise)}
                                </span>
                              </div>
                              <div className="text-slate-600">
                                UTR Reference:{' '}
                                <span className="font-mono font-semibold text-amber-800">{refValue}</span>
                                {p.payer_upi_id ? ` · From ${p.payer_upi_id}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  setBannerError('');
                                  setBannerSuccess('');
                                  try {
                                    await apiRequest(`/api/admin/payments/${p.id}/verify-upi`, {
                                      method: 'POST',
                                    });
                                    setBannerSuccess(
                                      `Verified UPI UTR ${refValue} and marked ${p.order_number} PAID.`,
                                    );
                                    await loadAllAdminData();
                                  } catch (err: any) {
                                    setBannerError(err.message || 'Failed to verify payment.');
                                  }
                                }}
                                className="rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                              >
                                Verify &amp; Mark Paid
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setBannerError('');
                                  setBannerSuccess('');
                                  try {
                                    await apiRequest(`/api/admin/payments/${p.id}/reject-upi`, {
                                      method: 'POST',
                                    });
                                    setBannerSuccess(
                                      `Rejected UPI UTR ${refValue} for ${p.order_number}.`,
                                    );
                                    await loadAllAdminData();
                                  } catch (err: any) {
                                    setBannerError(err.message || 'Failed to reject payment.');
                                  }
                                }}
                                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Full Payments Ledger */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-medium">Order #</th>
                      <th className="px-4 py-3 font-medium">Method</th>
                      <th className="px-4 py-3 font-medium">Transaction / UTR / Capture ID</th>
                      <th className="px-4 py-3 font-medium">Mode</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {paymentsData.payments.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono font-medium text-blue-700">{p.order_number}</td>
                        <td className="px-4 py-3 uppercase font-mono text-slate-700">
                          {p.gateway || p.payment_method || 'razorpay'}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700">
                          <div>{p.razorpay_order_id}</div>
                          {(p.upi_utr || p.razorpay_payment_id) && (
                            <div className="text-[11px] text-slate-500">
                              {p.upi_utr ? `UTR: ${p.upi_utr}` : p.razorpay_payment_id}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 uppercase font-mono text-slate-500">{p.mode}</td>
                        <td className="px-4 py-3 capitalize text-slate-700">
                          {String(p.status || '').replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          <div>{formatINRFromPaise(p.amount_paise)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Payment Webhook Events Log ({paymentsData.webhooks.length})
                </h2>
                {paymentsData.webhooks.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-600">
                    No payment gateway webhooks received yet. Duplicate deliveries are automatically ignored via event ID uniqueness.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2 text-xs">
                    {paymentsData.webhooks.map((w) => (
                      <li
                        key={w.id}
                        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 last:border-b-0"
                      >
                        <span className="font-mono font-medium text-blue-700">{w.event_id}</span>
                        <span className="text-slate-700">{w.event_type}</span>
                        <span className={w.signature_valid ? 'font-medium text-emerald-700' : 'font-medium text-rose-700'}>
                          {w.signature_valid ? 'Signature Valid' : 'Invalid'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {section === 'downloads' && (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-slate-900">Authenticated Download Logs</h1>
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-medium">Timestamp</th>
                      <th className="px-4 py-3 font-medium">Order #</th>
                      <th className="px-4 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Asset Version</th>
                      <th className="px-4 py-3 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {downloadLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          No customer PDF downloads logged yet.
                        </td>
                      </tr>
                    ) : (
                      downloadLogs.map((dl) => (
                        <tr key={dl.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-mono text-slate-500 tabular-nums">
                            {new Date(dl.downloaded_at + (dl.downloaded_at.endsWith('Z') ? '' : 'Z')).toLocaleString('en-IN')}
                          </td>
                          <td className="px-4 py-3 font-mono font-medium text-blue-700">{dl.order_number}</td>
                          <td className="px-4 py-3 text-slate-700">{dl.customer_email}</td>
                          <td className="px-4 py-3 font-mono text-slate-700">
                            v{dl.version_number} ({dl.original_filename})
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-500">{dl.ip_address}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'support' && (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-bold text-slate-900">Customer Support Tickets</h1>
              {tickets.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
                  No support tickets submitted.
                </div>
              ) : (
                tickets.map((t) => (
                  <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium text-blue-700">
                        {t.ticket_number} · {t.customer_name} ({t.customer_email})
                      </span>
                      <select
                        aria-label={`Ticket ${t.ticket_number} status`}
                        value={ticketStatuses[t.id] || t.status}
                        onChange={(e) =>
                          setTicketStatuses((prev) => ({
                            ...prev,
                            [t.id]: e.target.value as 'open' | 'in_review' | 'resolved',
                          }))
                        }
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                      >
                        <option value="open">Open</option>
                        <option value="in_review">In Review</option>
                        <option value="resolved">Resolved</option>
                      </select>
                    </div>
                    <h2 className="font-semibold text-slate-900">{t.subject}</h2>
                    <p className="text-xs text-slate-600">{t.message}</p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={ticketReplies[t.id] || ''}
                        onChange={(e) =>
                          setTicketReplies((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        placeholder="Write response to customer..."
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveTicket(t.id)}
                        className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Save Reply
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </main>
      </div>

      {singleExportConfirm && selectedOrder?.order && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="single-order-gsheet-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-2xl space-y-4">
            <div>
              <h2 id="single-order-gsheet-title" className="font-display text-lg font-bold text-slate-900">
                Confirm Order Export to Google Sheet
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600 break-words">
                Append order <span className="font-mono font-medium text-blue-700 break-all">{selectedOrder.order.order_number}</span> along with customer information and all submitted requirement form fields into tab &ldquo;{singleExportConfirm.sheetName}&rdquo; of &ldquo;{singleExportConfirm.spreadsheetTitle}&rdquo;?
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={exportingSingleOrder}
                onClick={() => setSingleExportConfirm(null)}
                className="min-h-[42px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={exportingSingleOrder}
                onClick={handleConfirmSingleOrderExport}
                className="min-h-[42px] w-full sm:w-auto rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {exportingSingleOrder ? 'Exporting...' : 'Confirm & Export'}
              </button>
            </div>
          </div>
        </div>
      )}
      {autoSyncConfirmOpen && sheetsConfig?.google_spreadsheet_id && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="customers-autosync-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="min-w-0">
                <h2 id="customers-autosync-title" className="font-display text-lg font-bold text-slate-900">
                  Confirm Automatic New-User Sync
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 break-words">
                  Authorize Project Market to automatically append newly registered customer accounts to tab &ldquo;
                  {sheetsConfig.google_customers_sheet_name || 'Customers'}&rdquo; in &ldquo;
                  {sheetsConfig.google_spreadsheet_title || sheetsConfig.google_spreadsheet_id}&rdquo; whenever a new user registers?
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={autoSyncBusy}
                onClick={() => setAutoSyncConfirmOpen(false)}
                className="min-h-[42px] w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={autoSyncBusy}
                onClick={async () => {
                  setSessionAutoSyncAuthorized(true);
                  setAutoSyncConfirmOpen(false);
                  await runAutoSyncCustomersNow(true);
                }}
                className="min-h-[42px] w-full sm:w-auto rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {autoSyncBusy ? 'Syncing...' : 'Confirm & Activate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
