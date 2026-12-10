import { useState } from 'react';
import { FileCheck2, ShieldCheck } from 'lucide-react';
import { TermsDocumentView } from './TermsDocumentView';

interface TermsGateModalProps {
  onAccept: () => void;
}

export function TermsGateModal({ onAccept }: TermsGateModalProps) {
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checked) {
      setError('Please check the confirmation box below to accept the Terms & Conditions before continuing.');
      return;
    }
    setError('');
    onAccept();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-gate-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#03050c]/90 backdrop-blur-sm p-3 sm:p-4"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-indigo-500/40 bg-[#0B1022] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-4 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
              <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Welcome to Project Market</span>
            </div>
            <h2 id="terms-gate-title" className="mt-1 font-display text-lg font-bold text-white sm:text-2xl">
              Terms &amp; Conditions Acceptance
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Please review and accept our Terms &amp; Conditions before accessing the storefront, placing an order, or registering an account.
            </p>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 font-mono text-[11px] text-indigo-200 shrink-0">
            Custom PDFs. Made to order.
          </span>
        </div>

        {/* Scrollable Legal Document */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 bg-[#070A16]/60">
          <TermsDocumentView />
        </div>

        {/* Acceptance Footer */}
        <form onSubmit={handleSubmit} className="border-t border-slate-800 bg-[#0B1022] px-4 py-3.5 sm:px-6 sm:py-4 space-y-3">
          <label
            htmlFor="startup-terms-checkbox"
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-800 bg-[#060914] p-3 text-xs text-slate-200 hover:border-indigo-500/40 transition-colors sm:p-3.5"
          >
            <input
              id="startup-terms-checkbox"
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setChecked(e.target.checked);
                if (e.target.checked) setError('');
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 accent-indigo-500 shrink-0"
            />
            <span>
              I confirm that I have read, understood, and agreed to the{' '}
              <strong className="text-white">Project Market Terms &amp; Conditions</strong>{' '}
              (Sections 1–21, including Customer Responsibility, Academic Integrity, Manual Fulfilment, and No-Refund Policy).
            </span>
          </label>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>If you do not agree, please do not use our services.</span>
            </div>
            <button
              type="submit"
              className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-6 py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity whitespace-nowrap"
            >
              Accept &amp; Continue
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
