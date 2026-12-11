import { useState } from 'react';
import { CheckCircle2, CreditCard, Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINRFromPaise } from '../shared/orderLogic';

interface RazorpayOrderResponse {
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
  isSandbox: boolean;
  orderNumber: string;
  customer: {
    name: string;
    email: string;
    phone?: string;
  };
}

interface RazorpayCheckoutPanelProps {
  orderId: number;
  orderNumber: string;
  serviceTitle: string;
  amountPaise: number;
  razorpayConfigured: boolean;
  razorpayMode: 'sandbox' | 'test' | 'live';
  processing: boolean;
  setProcessing: (value: boolean) => void;
  setError: (message: string) => void;
  onPaymentVerified: (message: string) => Promise<void>;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as any).Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-razorpay-sdk="true"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as any).Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.dataset.razorpaySdk = 'true';
    script.onload = () => resolve(Boolean((window as any).Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function RazorpayCheckoutPanel({
  orderId,
  orderNumber,
  serviceTitle,
  amountPaise,
  razorpayConfigured,
  razorpayMode,
  processing,
  setProcessing,
  setError,
  onPaymentVerified,
}: RazorpayCheckoutPanelProps) {
  const [sandboxOrder, setSandboxOrder] = useState<RazorpayOrderResponse | null>(null);

  const handleStartRazorpay = async () => {
    setError('');
    setProcessing(true);
    try {
      const rpOrder = await apiRequest<RazorpayOrderResponse>('/api/payments/create-order', {
        method: 'POST',
        body: { orderId },
      });

      if (rpOrder.isSandbox) {
        setSandboxOrder(rpOrder);
        setProcessing(false);
        return;
      }

      const sdkLoaded = await loadRazorpayCheckoutScript();
      const RazorpayCtor = (window as any).Razorpay;
      if (!sdkLoaded || !RazorpayCtor) {
        throw new Error(
          'Unable to load Razorpay Checkout modal. Please check your connection or use Any UPI App.',
        );
      }

      const rzp = new RazorpayCtor({
        key: rpOrder.keyId,
        amount: rpOrder.amountPaise,
        currency: rpOrder.currency || 'INR',
        name: 'Project Market',
        description: `${serviceTitle} (${rpOrder.orderNumber})`,
        order_id: rpOrder.razorpayOrderId,
        prefill: {
          name: rpOrder.customer?.name || '',
          email: rpOrder.customer?.email || '',
          ...(rpOrder.customer?.phone ? { contact: rpOrder.customer.phone } : {}),
        },
        retry: {
          enabled: true,
          max_count: 3,
        },
        notes: {
          order_number: rpOrder.orderNumber,
          service: serviceTitle,
        },
        theme: {
          color: '#0F172A',
        },
        modal: {
          ondismiss: () => {
            setProcessing(false);
          },
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await apiRequest('/api/payments/verify', {
              method: 'POST',
              body: {
                orderId,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
            });
            await onPaymentVerified(
              `INR payment verified via Razorpay (${response.razorpay_payment_id}). Manual PDF production queued.`,
            );
          } catch (verifyErr: any) {
            setError(verifyErr?.message || 'Razorpay signature verification failed.');
          } finally {
            setProcessing(false);
          }
        },
      });

      rzp.on('payment.failed', (failureRes: any) => {
        const desc =
          failureRes?.error?.description ||
          failureRes?.error?.reason ||
          'Razorpay payment was declined or cancelled.';
        setError(String(desc));
        setProcessing(false);
      });

      rzp.open();
    } catch (err: any) {
      setError(err?.message || 'Failed to start Razorpay checkout.');
      setProcessing(false);
    }
  };

  const handleSandboxOutcome = async (outcome: 'success' | 'failed') => {
    if (!sandboxOrder) return;
    setError('');
    setProcessing(true);
    try {
      const authRes = await apiRequest<{
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }>('/api/payments/sandbox-authorize', {
        method: 'POST',
        body: {
          razorpayOrderId: sandboxOrder.razorpayOrderId,
          outcome,
        },
      });

      await apiRequest('/api/payments/verify', {
        method: 'POST',
        body: {
          orderId,
          razorpay_order_id: authRes.razorpay_order_id,
          razorpay_payment_id: authRes.razorpay_payment_id,
          razorpay_signature: authRes.razorpay_signature,
        },
      });

      setSandboxOrder(null);
      await onPaymentVerified(
        `INR payment verified via Razorpay Sandbox (${authRes.razorpay_payment_id}). Manual PDF production queued.`,
      );
    } catch (err: any) {
      setSandboxOrder(null);
      setError(err?.message || 'Razorpay sandbox authorization failed or cancelled.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-4 border-t border-slate-200 pt-5">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-600">Razorpay INR Checkout Total</span>
          <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
            {formatINRFromPaise(amountPaise)}
          </span>
        </div>
        <p className="text-[11px] text-slate-500">
          Pay securely in INR via Razorpay using UPI, Debit/Credit Cards, NetBanking, or Wallets. Signature verification runs strictly on our server before unlocking production.
        </p>
      </div>

      {!razorpayConfigured && !sandboxOrder && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1.5">
          <p className="font-semibold text-amber-950">Razorpay Test Sandbox Active</p>
          <p className="text-amber-800">
            Live or test <code className="font-mono text-amber-950">RAZORPAY_KEY_ID</code> /{' '}
            <code className="font-mono text-amber-950">RAZORPAY_KEY_SECRET</code> secrets are not set on the server yet. You can run a server-signed sandbox transaction below, or connect your Razorpay API keys in server secrets.
          </p>
        </div>
      )}

      {!sandboxOrder ? (
        <button
          type="button"
          disabled={processing}
          onClick={handleStartRazorpay}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
        >
          <CreditCard className="h-4 w-4 text-slate-300" aria-hidden="true" />
          <span>
            {processing
              ? 'Connecting to Razorpay...'
              : razorpayConfigured
                ? `Pay ${formatINRFromPaise(amountPaise)} via Razorpay${razorpayMode === 'test' ? ' (Test Mode)' : ''}`
                : `Pay ${formatINRFromPaise(amountPaise)} via Razorpay Test Sandbox`}
          </span>
        </button>
      ) : (
        <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Razorpay Test Mode Checkout
            </h3>
            <span className="font-mono text-xs text-blue-700 break-all">
              {sandboxOrder.razorpayOrderId}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Order <span className="font-mono font-medium text-slate-900">{orderNumber}</span> is ready for sandbox authorization ({formatINRFromPaise(amountPaise)} INR). Confirming generates a server-signed Razorpay payment reference and verifies it against the HMAC-SHA256 gateway contract.
          </p>
          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3">
            <button
              type="button"
              disabled={processing}
              onClick={() => handleSandboxOutcome('success')}
              className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Authorize Razorpay Test Payment ({formatINRFromPaise(amountPaise)})</span>
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => handleSandboxOutcome('failed')}
              className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <span>Simulate Payment Failure</span>
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 pt-1">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          HMAC-SHA256 Server Verification
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
          Webhook Idempotency Protected
        </span>
      </div>
    </div>
  );
}
