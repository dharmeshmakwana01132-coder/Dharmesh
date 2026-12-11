import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileSpreadsheet,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { RazorpayCheckoutPanel } from '../components/RazorpayCheckoutPanel';
import { StatusText } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { publishPaymentConfirmedToFirestore } from '../services/firestoreOrderSync';
import { appendOrderToSheet, googleSheetsService } from '../services/googleSheetsService';
import {
  formatAmountDisplayFromPaise,
  formatINRFromPaise,
  isOrderPaidOrBeyond,
  isOrderPrePaymentEditable,
  type OrderStatus,
} from '../shared/orderLogic';
import type { DesignatedSheetTarget } from '../shared/sheetsExport';
import { sanitizeUpiUri } from '../shared/urlSafety';

interface CheckoutPageProps {
  orderId: number;
  onNavigate: (path: string) => void;
}

type PaymentMethodTab = 'razorpay' | 'upi';

interface PublicPaymentConfig {
  upiId: string;
  upiPayeeName: string;
  upiConfigured: boolean;
  razorpayConfigured: boolean;
  razorpayMode: 'sandbox' | 'test' | 'live';
  razorpayKeyId: string;
}

interface UpiIntentSession {
  paymentRefId: string;
  paymentStatus: string;
  submittedUtr: string;
  upiId: string;
  payeeName: string;
  upiUri: string;
  amountInrFormatted: string;
  amountPaise: number;
  orderNumber: string;
}

type SheetSyncState =
  | { status: 'idle' }
  | { status: 'syncing' }
  | { status: 'synced'; message: string; spreadsheetTitle: string; sheetName: string }
  | { status: 'already_synced'; message: string; spreadsheetTitle: string; sheetName: string }
  | { status: 'auth_required'; message: string; spreadsheetTitle: string; sheetName: string }
  | { status: 'not_configured'; message: string }
  | { status: 'error'; message: string };

export function CheckoutPage({ orderId, onNavigate }: CheckoutPageProps) {
  const { user, loading: authLoading } = useAuth();
  const [orderData, setOrderData] = useState<any>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState('');

  // Method switcher
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodTab>('razorpay');

  // UPI state
  const [upiSession, setUpiSession] = useState<UpiIntentSession | null>(null);
  const [upiLoading, setUpiLoading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [utrInput, setUtrInput] = useState('');
  const [payerUpiInput, setPayerUpiInput] = useState('');
  const [copiedField, setCopiedField] = useState<'upi' | 'amount' | null>(null);

  // Google Sheets automatic sync state
  const [sheetsTarget, setSheetsTarget] = useState<DesignatedSheetTarget | null>(null);
  const [hasGoogleAuth, setHasGoogleAuth] = useState(() =>
    Boolean(googleSheetsService.getAccessToken()),
  );
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [sheetSyncState, setSheetSyncState] = useState<SheetSyncState>({ status: 'idle' });
  const [manualSyncConfirmOpen, setManualSyncConfirmOpen] = useState(false);

  const loadOrder = async () => {
    setLoading(true);
    setError('');
    try {
      const [res, targetRes, cfgRes] = await Promise.all([
        apiRequest(`/api/orders/${orderId}`),
        apiRequest<{ target: DesignatedSheetTarget }>('/api/orders/google-sheet-target').catch(
          () => ({
            target: {
              configured: false,
              spreadsheetId: '',
              spreadsheetTitle: '',
              sheetName: 'Orders',
            },
          }),
        ),
        apiRequest<{ config: PublicPaymentConfig }>('/api/payments/config').catch(() => ({
          config: {
            upiId: '',
            upiPayeeName: 'Project Market',
            upiConfigured: false,
            razorpayConfigured: false,
            razorpayMode: 'sandbox' as const,
            razorpayKeyId: '',
          },
        })),
      ]);
      setOrderData(res);
      setSheetsTarget(targetRes.target);
      setPaymentConfig(cfgRes.config);
      return { orderRes: res, config: cfgRes.config };
    } catch (err: any) {
      setError(err.message || 'Unable to load checkout details.');
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = googleSheetsService.initAuth(
      () => setHasGoogleAuth(true),
      () => setHasGoogleAuth(false),
    );
    return unsubscribe;
  }, []);

  const syncPaidOrderToSheet = async (
    freshOrderPayload: any,
    explicitToken?: string,
  ): Promise<void> => {
    if (!freshOrderPayload?.order) return;

    void publishPaymentConfirmedToFirestore({
      orderNumber: freshOrderPayload.order.order_number,
      backendOrderId: freshOrderPayload.order.id,
      customerEmail:
        freshOrderPayload.requirements?.customer_email ||
        freshOrderPayload.order.customer_email ||
        user?.email ||
        '',
      customerName:
        freshOrderPayload.requirements?.customer_full_name ||
        freshOrderPayload.order.customer_name ||
        user?.full_name ||
        'Customer',
      serviceTitle: freshOrderPayload.order.product_snapshot_title,
      projectTitle:
        freshOrderPayload.requirements?.project_title ||
        freshOrderPayload.order.product_snapshot_title,
      amountPaise: Number(freshOrderPayload.order.amount_paise || 0),
    }).catch(() => {});

    let target = sheetsTarget;
    try {
      const targetRes = await apiRequest<{ target: DesignatedSheetTarget }>(
        '/api/orders/google-sheet-target',
      );
      target = targetRes.target;
      setSheetsTarget(target);
    } catch {
      // Keep previously loaded sheetsTarget if lookup fails
    }

    if (!target?.configured || !target.spreadsheetId) {
      setSheetSyncState({
        status: 'not_configured',
        message:
          'No designated Google Sheet is linked yet. The store owner can link a spreadsheet in the Owner Console.',
      });
      return;
    }

    const token = explicitToken || googleSheetsService.getAccessToken();
    if (!token) {
      setSheetSyncState({
        status: 'auth_required',
        spreadsheetTitle: target.spreadsheetTitle || 'Linked Google Sheet',
        sheetName: target.sheetName || 'Orders',
        message: `Order ${freshOrderPayload.order.order_number} is paid and saved in Project Market. Sign in with Google below to push it to "${target.spreadsheetTitle || 'Linked Google Sheet'}" (${target.sheetName || 'Orders'}) now, or open Owner Console → Google Sheets to sync all new customer orders.`,
      });
      return;
    }

    setSheetSyncState({ status: 'syncing' });
    try {
      const syncResult = await appendOrderToSheet(freshOrderPayload, {
        spreadsheetId: target.spreadsheetId,
        sheetTitle: target.sheetName,
        accessToken: token,
      });

      await apiRequest(`/api/orders/${freshOrderPayload.order.id}/google-sheet-synced`, {
        method: 'POST',
      }).catch(() => {});

      const title = target.spreadsheetTitle || 'Linked Google Sheet';
      const tab = target.sheetName || 'Orders';
      if (syncResult.appendedCount === 0) {
        setSheetSyncState({
          status: 'already_synced',
          spreadsheetTitle: title,
          sheetName: tab,
          message: `Order ${freshOrderPayload.order.order_number} is already recorded in "${title}" → "${tab}".`,
        });
      } else {
        setSheetSyncState({
          status: 'synced',
          spreadsheetTitle: title,
          sheetName: tab,
          message: `Order ${freshOrderPayload.order.order_number} and customer requirement details were synced to "${title}" → "${tab}".`,
        });
      }
    } catch (syncErr: any) {
      setSheetSyncState({
        status: 'error',
        message:
          syncErr?.message ||
          'Payment succeeded, but syncing order details to Google Sheets encountered an error.',
      });
    }
  };

  useEffect(() => {
    if (!authLoading && user) {
      void loadOrder().then((loaded) => {
        if (!loaded) return;
        const { orderRes, config } = loaded;
        // Pick default method based on what's configured or active payment attempt
        if (orderRes?.payment?.gateway === 'razorpay') {
          setPaymentMethod('razorpay');
        } else if (orderRes?.payment?.gateway === 'upi') {
          setPaymentMethod('upi');
        } else if (config.razorpayConfigured) {
          setPaymentMethod('razorpay');
        } else if (config.upiConfigured) {
          setPaymentMethod('upi');
        } else {
          setPaymentMethod('razorpay');
        }
      });
    } else if (!authLoading && !user) {
      setLoading(false);
    }
  }, [orderId, user, authLoading]);

  // Automatically create/fetch UPI intent when UPI tab is active & configured
  useEffect(() => {
    const orderStatus = orderData?.order?.status;
    if (
      !user ||
      orderStatus !== 'PENDING_PAYMENT' ||
      paymentMethod !== 'upi' ||
      !paymentConfig?.upiConfigured ||
      upiSession
    ) {
      return;
    }

    let cancelled = false;
    setUpiLoading(true);
    apiRequest<UpiIntentSession>('/api/payments/upi/create-intent', {
      method: 'POST',
      body: { orderId },
    })
      .then((res) => {
        if (cancelled) return;
        setUpiSession(res);
        if (res.submittedUtr) setUtrInput(res.submittedUtr);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err.message || 'Unable to generate UPI payment link.');
      })
      .finally(() => {
        if (!cancelled) setUpiLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, orderId, orderData?.order?.status, paymentMethod, paymentConfig?.upiConfigured, upiSession]);

  // Render crisp local PNG QR data URL for the UPI deep-link URI
  useEffect(() => {
    if (!upiSession?.upiUri) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(upiSession.upiUri, {
      width: 220,
      margin: 2,
      color: { dark: '#0B1022', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiSession?.upiUri]);

  const safeUpiUri = useMemo(() => sanitizeUpiUri(upiSession?.upiUri), [upiSession?.upiUri]);

  const handleCopy = async (text: string, field: 'upi' | 'amount') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleSubmitUpiUtr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upiSession) return;
    setError('');
    setPaymentMessage('');
    setProcessing(true);
    try {
      const res = await apiRequest<{
        submitted: boolean;
        status: string;
        utr: string;
        message: string;
      }>('/api/payments/upi/submit-utr', {
        method: 'POST',
        body: {
          orderId,
          paymentRefId: upiSession.paymentRefId,
          utr: utrInput,
          payerUpiId: payerUpiInput,
        },
      });
      setUpiSession((prev) =>
        prev
          ? {
              ...prev,
              paymentStatus: res.status,
              submittedUtr: res.utr,
            }
          : prev,
      );
      setPaymentMessage(res.message);
      await loadOrder();
    } catch (err: any) {
      setError(err.message || 'Unable to submit UPI reference number.');
    } finally {
      setProcessing(false);
    }
  };

  const handleGoogleSignInForSync = async () => {
    setSigningInGoogle(true);
    try {
      await googleSheetsService.signIn();
      setHasGoogleAuth(true);
      setManualSyncConfirmOpen(true);
    } catch (err: any) {
      setSheetSyncState({
        status: 'error',
        message: err?.message || 'Google sign-in was cancelled or failed.',
      });
    } finally {
      setSigningInGoogle(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-slate-900">Sign in to Complete Checkout</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your order is protected by authenticated ownership checks.
        </p>
        <button
          type="button"
          onClick={() => onNavigate(`/login?redirect=${encodeURIComponent(`/checkout/${orderId}`)}`)}
          className="mt-6 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Sign In
        </button>
      </div>
    );
  }

  if (!orderData) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-slate-900">Checkout Unavailable</h1>
        <p className="mt-2 text-sm text-rose-700">{error || 'Order not found.'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/dashboard')}
          className="mt-6 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
        >
          Go to Dashboard
        </button>
      </div>
    );
  }

  const { order, requirements, attachments, payment } = orderData;
  const isPaid = isOrderPaidOrBeyond(order.status);
  const isAwaitingEligibility = order.status === 'APPLIED';
  const isEligibilityRejected = order.status === 'ELIGIBILITY_REJECTED';
  const isCancelledOrRefunded =
    order.status === 'CANCELLED' ||
    order.status === 'REFUND_PENDING' ||
    order.status === 'REFUNDED';
  const canPayNow = order.status === 'PENDING_PAYMENT';
  const canEditRequirements = isOrderPrePaymentEditable(order.status);
  const isFreeOrder = Number(order.amount_paise || 0) === 0;
  const isUpiPendingVerification =
    canPayNow && payment?.gateway === 'upi' && payment?.status === 'pending_verification';

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-12 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="min-w-0">
          <p className="font-mono text-xs text-blue-700 break-all">Order {order.order_number}</p>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900 sm:text-3xl">
            {isFreeOrder
              ? 'Free Edit Request Confirmed'
              : isPaid
                ? 'Order Confirmed'
                : isAwaitingEligibility
                  ? 'Application Under Eligibility Review'
                  : isEligibilityRejected
                    ? 'Application Declined'
                    : isCancelledOrRefunded
                      ? 'Order Closed'
                      : 'Eligible · Complete Payment'}
          </h1>
        </div>
        <StatusText status={order.status as OrderStatus} showCode />
      </div>

      {paymentMessage && (
        <div
          role="status"
          className={`mt-6 flex items-start gap-3 rounded-xl border p-4 text-sm ${
            isPaid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <CheckCircle2
            className={`mt-0.5 h-5 w-5 shrink-0 ${isPaid ? 'text-emerald-600' : 'text-amber-700'}`}
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-slate-900">{paymentMessage}</p>
            <p className="mt-1 text-xs text-slate-700">
              {isPaid
                ? 'Our team will manually craft and upload your PDF for administrator approval.'
                : 'You can track verification updates on your Order Tracking page or Customer Dashboard.'}
            </p>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-6 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {isPaid && sheetSyncState.status !== 'idle' && (
        <div
          role={sheetSyncState.status === 'error' ? 'alert' : 'status'}
          className={`mt-4 rounded-xl border p-4 text-xs ${
            sheetSyncState.status === 'synced' || sheetSyncState.status === 'already_synced'
              ? 'border-blue-200 bg-blue-50 text-blue-900'
              : sheetSyncState.status === 'error'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white text-slate-700'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              <div>
                <p className="font-semibold text-slate-900">
                  {sheetSyncState.status === 'syncing'
                    ? 'Syncing order details to Google Sheet...'
                    : sheetSyncState.status === 'synced' || sheetSyncState.status === 'already_synced'
                      ? 'Google Sheet Sync Complete'
                      : sheetSyncState.status === 'auth_required'
                        ? 'Google Sheet Sync Authorization'
                        : sheetSyncState.status === 'error'
                          ? 'Google Sheet Sync Pending'
                          : 'Google Sheet Sync'}
                </p>
                {sheetSyncState.status !== 'syncing' && (
                  <p className="mt-1 text-slate-700">{sheetSyncState.message}</p>
                )}
              </div>
            </div>

            {sheetSyncState.status === 'auth_required' && !hasGoogleAuth && (
              <button
                type="button"
                disabled={signingInGoogle}
                onClick={handleGoogleSignInForSync}
                className="gsi-material-button shrink-0"
              >
                <div className="gsi-material-button-state" />
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {signingInGoogle ? 'Connecting...' : 'Sign in with Google'}
                  </span>
                  <span style={{ display: 'none' }}>Sign in with Google</span>
                </div>
              </button>
            )}

            {(sheetSyncState.status === 'error' ||
              (sheetSyncState.status === 'auth_required' && hasGoogleAuth)) && (
              <button
                type="button"
                onClick={() => setManualSyncConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sync to Google Sheet</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        {/* Left: Order Specifications + Active Payment Method */}
        <div className="min-w-0 space-y-6 lg:col-span-7">
          {isAwaitingEligibility && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                <div className="space-y-1.5">
                  <h2 className="font-display text-base font-semibold text-amber-950">
                    Payment Locked Until Owner Eligibility Approval
                  </h2>
                  <p className="text-xs leading-relaxed text-amber-900">
                    Your application has been submitted with zero upfront charge. The storefront owner will review your project brief and confirm whether you are eligible. Payment options (Razorpay &amp; UPI) unlock automatically once approved.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate(`/track/${encodeURIComponent(order.order_number)}`)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <span>Track Application</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(`/services/${order.product_slug}?editOrderId=${order.id}`)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span>Edit Application</span>
                </button>
              </div>
            </div>
          )}

          {isEligibilityRejected && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-5 sm:p-6 space-y-3"
            >
              <div className="flex items-start gap-3">
                <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
                <div className="space-y-1.5">
                  <h2 className="font-display text-base font-semibold text-rose-950">
                    Application Marked Not Eligible
                  </h2>
                  <p className="text-xs leading-relaxed text-rose-800">
                    {order.admin_notes?.trim()
                      ? `Owner Note: ${order.admin_notes}`
                      : 'The storefront owner declined this application during eligibility review. No payment was charged.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/marketplace')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50"
              >
                <span>Browse Services</span>
              </button>
            </div>
          )}

          {isCancelledOrRefunded && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
              This order is no longer active for payment.
            </div>
          )}

          {canPayNow && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Choose Payment Method
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Pay securely in INR with Razorpay (Cards, UPI, NetBanking) or transfer directly via any UPI app.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3" role="tablist" aria-label="Payment Method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={paymentMethod === 'razorpay'}
                  onClick={() => {
                    setPaymentMethod('razorpay');
                    setError('');
                  }}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 py-3 text-xs font-semibold transition-colors ${
                    paymentMethod === 'razorpay'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <CreditCard className={`h-4 w-4 shrink-0 ${paymentMethod === 'razorpay' ? 'text-slate-200' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>Razorpay (INR)</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={paymentMethod === 'upi'}
                  onClick={() => {
                    setPaymentMethod('upi');
                    setError('');
                  }}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 py-3 text-xs font-semibold transition-colors ${
                    paymentMethod === 'upi'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <QrCode className={`h-4 w-4 shrink-0 ${paymentMethod === 'upi' ? 'text-slate-200' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>Any UPI App</span>
                </button>
              </div>

              {/* Tab 0: Razorpay INR Gateway */}
              {paymentMethod === 'razorpay' && (
                <RazorpayCheckoutPanel
                  orderId={orderId}
                  orderNumber={order.order_number}
                  serviceTitle={order.product_snapshot_title}
                  amountPaise={Number(order.amount_paise || 0)}
                  razorpayConfigured={Boolean(paymentConfig?.razorpayConfigured)}
                  razorpayMode={paymentConfig?.razorpayMode || 'sandbox'}
                  processing={processing}
                  setProcessing={setProcessing}
                  setError={setError}
                  onPaymentVerified={async (msg) => {
                    setPaymentMessage(msg);
                    const refreshed = await loadOrder();
                    if (refreshed?.orderRes) {
                      await syncPaidOrderToSheet(refreshed.orderRes);
                    }
                  }}
                />
              )}

              {/* Tab 1: Universal Any-UPI-App Panel */}
              {paymentMethod === 'upi' && (
                <div className="space-y-5 border-t border-slate-200 pt-5">
                  {!paymentConfig?.upiConfigured ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-2">
                      <p className="font-semibold text-amber-950">Storefront UPI ID Not Configured Yet</p>
                      <p className="text-amber-800">
                        Once the store owner adds a direct UPI ID in <strong>Owner Console → Payments &amp; Webhooks</strong>, the universal QR code and app intent link appear here. You can pay immediately using Razorpay instead.
                      </p>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('razorpay')}
                        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <span>Switch to Razorpay Checkout</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : upiLoading ? (
                    <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-slate-50" />
                  ) : upiSession ? (
                    <>
                      {isUpiPendingVerification || upiSession.paymentStatus === 'pending_verification' ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-2">
                          <div className="font-semibold text-amber-950">
                            UPI Reference Submitted — Pending Owner Verification
                          </div>
                          <p>
                            Submitted UTR: <span className="font-mono text-amber-950 font-semibold">{upiSession.submittedUtr || payment?.upi_utr}</span>.
                            The store owner will verify receipt and move your order to <strong>Paid</strong> before manual PDF preparation starts.
                          </p>
                        </div>
                      ) : null}

                      <div className="grid gap-5 sm:grid-cols-12 items-center rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="sm:col-span-5 flex flex-col items-center">
                          <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs">
                            {qrDataUrl ? (
                              <img
                                src={qrDataUrl}
                                alt={`UPI QR Code to pay ${formatINRFromPaise(order.amount_paise)} to ${upiSession.payeeName}`}
                                className="h-44 w-44 block"
                              />
                            ) : (
                              <div className="flex h-44 w-44 items-center justify-center text-xs text-slate-600">
                                Generating QR...
                              </div>
                            )}
                          </div>
                          <span className="mt-2 text-[11px] text-slate-500 text-center">
                            Scan with GPay · PhonePe · Paytm · BHIM · Any UPI App
                          </span>
                        </div>

                        <div className="min-w-0 sm:col-span-7 space-y-3 text-xs">
                          <div>
                            <div className="text-slate-500">Pay To</div>
                            <div className="font-semibold text-slate-900 break-words">{upiSession.payeeName}</div>
                          </div>

                          <div>
                            <div className="text-slate-500">UPI ID (VPA)</div>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <code className="min-w-0 break-all rounded bg-white px-2.5 py-1.5 font-mono text-blue-700 border border-slate-200">
                                {upiSession.upiId}
                              </code>
                              <button
                                type="button"
                                onClick={() => handleCopy(upiSession.upiId, 'upi')}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-100"
                              >
                                {copiedField === 'upi' ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{copiedField === 'upi' ? 'Copied' : 'Copy'}</span>
                              </button>
                            </div>
                          </div>

                          <div>
                            <div className="text-slate-500">Exact Payable Amount</div>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                                {formatINRFromPaise(order.amount_paise)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopy(upiSession.amountInrFormatted, 'amount')}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-100"
                              >
                                {copiedField === 'amount' ? 'Copied' : 'Copy ₹'}
                              </button>
                            </div>
                          </div>

                          {safeUpiUri && (
                            <a
                              href={safeUpiUri}
                              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                            >
                              <Smartphone className="h-4 w-4" aria-hidden="true" />
                              <span>Open Installed UPI App</span>
                            </a>
                          )}
                        </div>
                      </div>

                      <form onSubmit={handleSubmitUpiUtr} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <div className="text-xs font-semibold text-slate-900">
                          Step 2: Submit 12-Digit UPI Transaction ID / UTR
                        </div>
                        <p className="text-[11px] text-slate-600">
                          After completing the transfer in your UPI app, enter the 12-digit UTR / Reference Number so the owner can verify receipt and unlock production.
                        </p>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor="upi-utr-input" className="block text-xs font-medium text-slate-700">
                              UPI UTR / Reference Number <span className="text-rose-600">*</span>
                            </label>
                            <input
                              id="upi-utr-input"
                              type="text"
                              required
                              minLength={10}
                              maxLength={28}
                              value={utrInput}
                              onChange={(e) => setUtrInput(e.target.value)}
                              placeholder="e.g. 412345678901"
                              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label htmlFor="upi-payer-id" className="block text-xs font-medium text-slate-700">
                              Your UPI ID (Optional)
                            </label>
                            <input
                              id="upi-payer-id"
                              type="text"
                              maxLength={100}
                              value={payerUpiInput}
                              onChange={(e) => setPayerUpiInput(e.target.value)}
                              placeholder="e.g. yourname@okicici"
                              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={processing}
                          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {processing ? 'Submitting...' : 'Submit UPI Reference for Verification'}
                          </span>
                        </button>
                      </form>
                    </>
                  ) : null}
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900">Order Specifications</h2>
              {canEditRequirements ? (
                <button
                  type="button"
                  onClick={() => onNavigate(`/services/${order.product_slug}?editOrderId=${order.id}`)}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 underline"
                >
                  Edit Requirements
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Requirements Locked</span>
                </span>
              )}
            </div>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                <dt className="text-slate-500 shrink-0">Customer Name</dt>
                <dd className="min-w-0 font-medium text-slate-900 sm:text-right break-words">
                  {requirements?.customer_full_name || user.full_name}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                <dt className="text-slate-500 shrink-0">Email Address</dt>
                <dd className="min-w-0 text-slate-700 sm:text-right break-all">
                  {requirements?.customer_email || user.email}
                </dd>
              </div>
              {(order.category_slug === 'academic-project-reports' || requirements?.enrollment_number) && (
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                  <dt className="text-slate-500 shrink-0">Student Enrollment Number</dt>
                  <dd className="min-w-0 font-mono font-medium text-blue-700 sm:text-right break-all">
                    {requirements?.enrollment_number}
                  </dd>
                </div>
              )}
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                <dt className="text-slate-500 shrink-0">Service</dt>
                <dd className="min-w-0 font-medium text-slate-900 sm:text-right break-words">{order.product_snapshot_title}</dd>
              </div>
              {order.reference_order_number && (
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                  <dt className="text-slate-500 shrink-0">Original Academic Order</dt>
                  <dd className="min-w-0 font-mono font-medium text-emerald-700 sm:text-right break-all">
                    {order.reference_order_number}
                  </dd>
                </div>
              )}
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                <dt className="text-slate-500 shrink-0">Project Title</dt>
                <dd className="min-w-0 font-medium text-slate-900 sm:text-right break-words">{requirements?.project_title}</dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                <dt className="text-slate-500 shrink-0">Target Pages / Style</dt>
                <dd className="min-w-0 text-slate-700 tabular-nums sm:text-right">
                  {requirements?.target_pages} pages · {requirements?.citation_style}
                </dd>
              </div>
              {requirements?.deadline_date && (
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4 border-b border-slate-200 pb-2">
                  <dt className="text-slate-500 shrink-0">Preferred Deadline</dt>
                  <dd className="min-w-0 font-mono text-slate-700 sm:text-right">{requirements.deadline_date}</dd>
                </div>
              )}
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                <dt className="text-slate-500 shrink-0">Reference Files</dt>
                <dd className="min-w-0 text-slate-700 tabular-nums sm:text-right">{attachments?.length || 0} attached</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Right: Payment Summary */}
        <div className="min-w-0 lg:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 space-y-5">
            <h2 className="font-display text-base font-semibold text-slate-900">Payment Summary</h2>
            <div className="space-y-2 border-b border-slate-200 pb-4">
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-slate-600">
                  {isFreeOrder ? 'Total Charges' : 'Total Amount (INR)'}
                </span>
                <span className={`font-mono text-2xl font-bold tabular-nums ${isFreeOrder ? 'text-emerald-700' : 'text-slate-900'}`}>
                  {formatAmountDisplayFromPaise(order.amount_paise)}
                </span>
              </div>
            </div>

            {isPaid ? (
              <div className="space-y-4">
                <div className="text-xs text-slate-700 space-y-1.5">
                  <div>
                    Payment Method:{' '}
                    <span className={`font-mono uppercase ${isFreeOrder ? 'text-emerald-700' : 'text-blue-700'}`}>
                      {isFreeOrder ? 'Free (No Charges)' : payment?.gateway || 'Verified'}
                    </span>
                  </div>
                  {!isFreeOrder && (
                    <div>
                      Transaction / UTR ID:{' '}
                      <span className="font-mono text-blue-700">
                        {payment?.upi_utr || payment?.razorpay_payment_id || 'Verified'}
                      </span>
                    </div>
                  )}
                  <div>
                    Turnaround Estimate:{' '}
                    <span className="font-mono tabular-nums">{order.turnaround_days} days</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate(`/track/${order.order_number}`)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  <span>Track Manual Fulfilment</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>

                {sheetsTarget?.configured && sheetSyncState.status === 'idle' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (hasGoogleAuth) {
                        setManualSyncConfirmOpen(true);
                      } else {
                        void syncPaidOrderToSheet(orderData);
                      }
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                    <span>Sync Order to Google Sheet</span>
                  </button>
                )}
              </div>
            ) : isAwaitingEligibility ? (
              <div className="space-y-3">
                <div className="flex items-start gap-2 text-xs text-amber-800">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>
                    No payment is due yet. Checkout unlocks only after the storefront owner reviews your application and marks you eligible.
                  </span>
                </div>
                <div className="flex items-start gap-2 text-xs text-slate-600">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    You can continue editing your requirements or track application updates at any time.
                  </span>
                </div>
              </div>
            ) : isEligibilityRejected || isCancelledOrRefunded ? (
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
                <span>Payment is closed for this order and no charge was captured.</span>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-start gap-2 text-xs text-emerald-700">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    Application approved as eligible! Complete payment below to begin manual PDF preparation.
                  </span>
                </div>
                <div className="flex items-start gap-2 text-xs text-slate-600">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                  <span>
                    Razorpay payments are verified on our server; UPI UTR references are confirmed by the store owner before unlocking production.
                  </span>
                </div>
                <div className="flex items-start gap-2 text-xs text-slate-600">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    PDF delivery unlocks only after manual preparation and explicit owner approval.
                  </span>
                </div>
                {sheetsTarget?.configured && (
                  <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    <FileSpreadsheet className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
                    <span>
                      {hasGoogleAuth
                        ? `Google Sheet auto-sync is ready for "${sheetsTarget.spreadsheetTitle || 'Linked Sheet'}" (${sheetsTarget.sheetName || 'Orders'}) upon payment confirmation.`
                        : `Order details sync to "${sheetsTarget.spreadsheetTitle || 'Linked Sheet'}" (${sheetsTarget.sheetName || 'Orders'}) once authorized via Google Sign-In.`}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {manualSyncConfirmOpen && sheetsTarget?.configured && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-gsheet-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
        >
          <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="min-w-0">
                <h2 id="checkout-gsheet-confirm-title" className="font-display text-lg font-bold text-slate-900">
                  Confirm Google Sheet Sync
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  Append paid order <span className="font-mono font-medium text-blue-700 break-all">{order.order_number}</span> and its customer requirement details to tab &ldquo;{sheetsTarget.sheetName || 'Orders'}&rdquo; in &ldquo;{sheetsTarget.spreadsheetTitle || 'Linked Google Sheet'}&rdquo;?
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setManualSyncConfirmOpen(false)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualSyncConfirmOpen(false);
                  void syncPaidOrderToSheet(orderData);
                }}
                className="min-h-[42px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Confirm &amp; Append
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
