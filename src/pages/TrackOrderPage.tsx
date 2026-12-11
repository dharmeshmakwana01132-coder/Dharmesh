import { useEffect, useState } from 'react';
import { Check, Download, Lock, Mail, Search } from 'lucide-react';
import {
  DeviceDownloadModal,
  type DownloadTargetOrder,
} from '../components/DeviceDownloadModal';
import { StatusText } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import {
  formatAmountDisplayFromPaise,
  isEmailLookupQuery,
  ORDER_STATUS_META,
  type OrderStatus,
} from '../shared/orderLogic';
import type { OrderHistoryItem } from '../types/marketplace';

interface TrackOrderPageProps {
  initialOrderNumber?: string;
  onNavigate: (path: string) => void;
}

interface TrackedOrderBundle {
  tracking: any;
  history: OrderHistoryItem[];
}

const TIMELINE_STEPS = [
  'Applied & Eligible',
  'INR Payment Verified',
  'Manual Preparation',
  'Owner Quality Review',
  'Approved for Delivery',
  'Delivered',
];

export function TrackOrderPage({ initialOrderNumber = '', onNavigate }: TrackOrderPageProps) {
  const { user } = useAuth();
  const [lookupQuery, setLookupQuery] = useState(initialOrderNumber);
  const [email, setEmail] = useState('');
  const [verifiedEmailForDownload, setVerifiedEmailForDownload] = useState('');
  const [requiresEmail, setRequiresEmail] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [matchedOrders, setMatchedOrders] = useState<TrackedOrderBundle[]>([]);
  const [selectedOrderNumber, setSelectedOrderNumber] = useState('');
  const [downloadTarget, setDownloadTarget] = useState<DownloadTargetOrder | null>(null);
  const justApplied =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('applied') === '1';

  const fetchTracking = async (
    rawQuery: string,
    verifyEmail: string,
    preferredOrderNumber?: string,
  ) => {
    const clean = rawQuery.trim();
    if (!clean) return;
    setLoading(true);
    setError('');
    setRequiresEmail(false);
    try {
      const isEmailSearch = isEmailLookupQuery(clean);
      const res = isEmailSearch
        ? await apiRequest<{
            orders?: TrackedOrderBundle[];
            tracking: any;
            history: OrderHistoryItem[];
          }>(`/api/orders/track?email=${encodeURIComponent(clean.toLowerCase())}`)
        : await apiRequest<{
            orders?: TrackedOrderBundle[];
            tracking: any;
            history: OrderHistoryItem[];
          }>(
            `/api/orders/track/${encodeURIComponent(clean.toUpperCase())}${
              verifyEmail.trim() ? `?email=${encodeURIComponent(verifyEmail.trim().toLowerCase())}` : ''
            }`,
          );

      const list: TrackedOrderBundle[] =
        Array.isArray(res.orders) && res.orders.length > 0
          ? res.orders
          : res.tracking
            ? [{ tracking: res.tracking, history: res.history || [] }]
            : [];

      setMatchedOrders(list);

      if (list.length > 0) {
        const preferredMatch = preferredOrderNumber
          ? list.find((o) => o.tracking.order_number === preferredOrderNumber)
          : undefined;
        const firstReady = list.find((o) => o.tracking.canDownload);
        const chosen = preferredMatch || firstReady || list[0];
        setSelectedOrderNumber(chosen.tracking.order_number);

        if (isEmailSearch) {
          setVerifiedEmailForDownload(clean.toLowerCase());
        } else if (verifyEmail.trim()) {
          setVerifiedEmailForDownload(verifyEmail.trim().toLowerCase());
        } else if (chosen.tracking.customer_email) {
          setVerifiedEmailForDownload(String(chosen.tracking.customer_email).toLowerCase());
        }
      } else {
        setSelectedOrderNumber('');
      }
    } catch (err: any) {
      setMatchedOrders([]);
      setSelectedOrderNumber('');
      if (err.message?.includes('billing email') || err.message?.includes('customer email')) {
        setRequiresEmail(true);
      }
      setError(err.message || 'Order not found.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialOrderNumber) {
      setLookupQuery(initialOrderNumber);
      void fetchTracking(initialOrderNumber, email);
    }
  }, [initialOrderNumber, user?.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = lookupQuery.trim();
    if (!clean) return;
    if (isEmailLookupQuery(clean)) {
      onNavigate(`/track?email=${encodeURIComponent(clean.toLowerCase())}`);
    } else {
      onNavigate(`/track/${encodeURIComponent(clean.toUpperCase())}`);
    }
    void fetchTracking(clean, email);
  };

  const activeBundle =
    matchedOrders.find((o) => o.tracking.order_number === selectedOrderNumber) ||
    matchedOrders[0] ||
    null;
  const tracking = activeBundle?.tracking || null;
  const history = activeBundle?.history || [];

  const handleDownload = () => {
    if (!tracking) return;
    setError('');
    const effectiveEmail =
      verifiedEmailForDownload ||
      (isEmailLookupQuery(lookupQuery) ? lookupQuery.trim().toLowerCase() : '') ||
      email.trim().toLowerCase() ||
      String(tracking.customer_email || '').toLowerCase() ||
      user?.email ||
      '';

    setDownloadTarget({
      orderId: tracking.id,
      orderNumber: tracking.order_number,
      projectTitle: tracking.project_title || tracking.product_snapshot_title,
      customerEmail: effectiveEmail || undefined,
    });
  };

  const activeStep = tracking ? ORDER_STATUS_META[tracking.status as OrderStatus]?.stepIndex ?? 0 : -1;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-12 sm:px-6">
      <div className="border-b border-slate-200 pb-6">
        <p className="text-xs font-semibold tracking-wider text-blue-700 uppercase">
          Order Tracking &amp; Direct PDF Download
        </p>
        <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900">
          Track &amp; Download Using Your Email
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Every order number is linked to your email address (e.g.{' '}
          <span className="font-mono text-blue-700 break-all">PM-NAME-DOMAIN-01</span>). Enter just your email address—or your order number—to view live progress and download approved PDFs.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-3 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="track-order-number" className="sr-only">
              Customer Email Address or Order Number
            </label>
            <input
              id="track-order-number"
              type="text"
              required
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              placeholder="Enter Email Address or Order Number"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          {!user && requiresEmail && !isEmailLookupQuery(lookupQuery) && (
            <div className="sm:w-64">
              <label htmlFor="track-email" className="sr-only">
                Customer Email Address
              </label>
              <input
                id="track-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Customer email used on order"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? 'Looking up...' : 'Track Order'}
          </button>
        </form>

        {user && user.role !== 'admin' && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <Mail className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
            <span>Signed in as</span>
            <button
              type="button"
              onClick={() => {
                setLookupQuery(user.email);
                onNavigate(`/track?email=${encodeURIComponent(user.email.toLowerCase())}`);
                void fetchTracking(user.email, '');
              }}
              className="font-mono text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800"
            >
              {user.email}
            </button>
            <span>— click to load all your orders</span>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {matchedOrders.length > 1 && (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 text-xs">
            <span className="font-semibold uppercase tracking-wider text-blue-700 break-all">
              Orders Linked to {verifiedEmailForDownload || tracking?.customer_email}
            </span>
            <span className="font-mono text-slate-500 tabular-nums shrink-0">
              {matchedOrders.length} orders found
            </span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {matchedOrders.map((item) => {
              const ord = item.tracking;
              const isSelected = ord.order_number === tracking?.order_number;
              return (
                <button
                  key={ord.id}
                  type="button"
                  onClick={() => setSelectedOrderNumber(ord.order_number)}
                  className={`flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 text-left transition-colors ${
                    isSelected
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs text-blue-700 break-all">{ord.order_number}</div>
                    <div className="mt-0.5 truncate text-sm font-medium text-slate-900">
                      {ord.project_title || ord.product_snapshot_title}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {ord.product_snapshot_title}
                    </div>
                  </div>
                  <div className="shrink-0 text-right space-y-1">
                    <StatusText status={ord.status as OrderStatus} />
                    {ord.canDownload && (
                      <div className="font-mono text-[10px] font-semibold text-emerald-700">
                        PDF Ready
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {justApplied && tracking?.status === 'APPLIED' && (
        <div
          role="status"
          className="mt-6 rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-900"
        >
          <p className="font-semibold text-blue-950">
            Application Submitted ({tracking.order_number})
          </p>
          <p className="mt-1 text-blue-800">
            No payment is taken yet. Once the storefront owner approves your application as eligible, payment will be requested here and in your Customer Dashboard.
          </p>
        </div>
      )}

      {tracking && (
        <div className="mt-8 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className="font-mono text-blue-700 break-all">{tracking.order_number}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span>{tracking.product_snapshot_title}</span>
                  {tracking.customer_email && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-slate-700 break-all">{tracking.customer_email}</span>
                    </>
                  )}
                </div>
                <h2 className="mt-1.5 font-display text-lg sm:text-xl font-bold text-slate-900 break-words">
                  {tracking.project_title || tracking.product_snapshot_title}
                </h2>
                {tracking.reference_order_number && (
                  <p className="mt-1 text-xs text-emerald-700">
                    Free edit for Academic Project Report:{' '}
                    <span className="font-mono break-all">{tracking.reference_order_number}</span>
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-600">
                  {ORDER_STATUS_META[tracking.status as OrderStatus]?.description}
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <StatusText status={tracking.status as OrderStatus} />
                <div className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                  {formatAmountDisplayFromPaise(tracking.amount_paise)}
                </div>
              </div>
            </div>

            {/* 6-Stage Visual Fulfilment Timeline */}
            {activeStep >= 0 && (
              <div className="mt-6">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                  {TIMELINE_STEPS.map((label, idx) => {
                    const done = idx <= activeStep;
                    const current = idx === activeStep;
                    return (
                      <div key={label} className="flex items-center gap-2.5 sm:flex-col sm:items-stretch sm:gap-0">
                        <div className="flex items-center gap-2 shrink-0 sm:shrink">
                          <div
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-mono ${
                              done
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-400'
                            }`}
                          >
                            {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
                          </div>
                          {idx < TIMELINE_STEPS.length - 1 && (
                            <div
                              className={`hidden h-px flex-1 sm:block ${
                                idx < activeStep ? 'bg-slate-900' : 'bg-slate-200'
                              }`}
                            />
                          )}
                        </div>
                        <span
                          className={`text-xs leading-snug sm:mt-2 ${
                            current ? 'font-semibold text-slate-900' : done ? 'text-slate-700' : 'text-slate-500'
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Action Bar */}
            <div className="mt-6 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-4 border-t border-slate-200 pt-5">
              {tracking.status === 'APPLIED' ? (
                <>
                  <p className="text-xs text-amber-800">
                    Application submitted — awaiting storefront owner eligibility approval before payment is requested.
                  </p>
                  {user &&
                    (user.email.toLowerCase() === String(tracking.customer_email || '').toLowerCase() ||
                      user.id === tracking.user_id) && (
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(`/services/${tracking.product_slug}?editOrderId=${tracking.id}`)
                        }
                        className="inline-flex min-h-[40px] w-full sm:w-auto items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Edit Application
                      </button>
                    )}
                </>
              ) : tracking.status === 'ELIGIBILITY_REJECTED' ? (
                <div className="flex items-start sm:items-center gap-2 text-xs text-rose-700">
                  <Lock className="mt-0.5 sm:mt-0 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
                  <span>
                    This application was marked not eligible by the storefront owner. No payment was taken.
                  </span>
                </div>
              ) : tracking.status === 'PENDING_PAYMENT' ? (
                <>
                  <p className="text-xs text-emerald-700">
                    Eligibility approved! Please complete payment to start manual PDF preparation.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/checkout/${tracking.id}`)}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Complete Payment
                  </button>
                </>
              ) : tracking.canDownload ? (
                <>
                  <div className="text-xs text-slate-700">
                    Approved PDF v{tracking.delivery?.version_number} ·{' '}
                    <span className="font-mono tabular-nums">
                      {Math.max(1, Math.round((tracking.delivery?.size_bytes || 0) / 1024))} KB
                    </span>
                    {tracking.delivery?.release_note && (
                      <span className="ml-2 text-slate-500">— {tracking.delivery.release_note}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Download Approved PDF</span>
                  </button>
                </>
              ) : (
                <div className="flex items-start sm:items-center gap-2 text-xs text-slate-600">
                  <Lock className="mt-0.5 sm:mt-0 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>
                    PDF download remains locked until manually uploaded and explicitly approved by the administrator.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Audit Status History */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <h3 className="font-display text-base font-semibold text-slate-900">Fulfilment Audit Trail</h3>
            <ol className="mt-4 space-y-3">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-1 border-b border-slate-200 pb-3 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <StatusText status={item.to_status as OrderStatus} />
                    <p className="mt-1 text-xs text-slate-600">{item.note}</p>
                  </div>
                  <time className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                    {new Date(item.created_at + (item.created_at.endsWith('Z') ? '' : 'Z')).toLocaleString('en-IN')}
                  </time>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
      <DeviceDownloadModal
        target={downloadTarget}
        onClose={() => setDownloadTarget(null)}
        onDownloaded={() => {
          if (tracking) {
            void fetchTracking(
              isEmailLookupQuery(lookupQuery) ? lookupQuery : tracking.order_number,
              verifiedEmailForDownload || email,
              tracking.order_number,
            );
          }
        }}
      />
    </div>
  );
}
