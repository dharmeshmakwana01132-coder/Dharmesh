import { CheckCircle2, FileText } from 'lucide-react';
import { TermsDocumentView } from '../components/TermsDocumentView';
import {
  readStoredTermsAcceptance,
  saveStoredTermsAcceptance,
} from '../shared/termsContent';
import { useState } from 'react';

interface TermsPageProps {
  onAccepted?: () => void;
  onNavigate: (path: string) => void;
}

export function TermsPage({ onAccepted, onNavigate }: TermsPageProps) {
  const [accepted, setAccepted] = useState(() => readStoredTermsAcceptance());

  const handleAccept = () => {
    saveStoredTermsAcceptance();
    setAccepted(true);
    onAccepted?.();
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>Legal Agreement</span>
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold text-slate-900">
            Terms &amp; Conditions
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Governing access to Project Market custom PDF services, orders, payments, and deliveries.
          </p>
        </div>

        {accepted ? (
          <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>Terms Accepted</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleAccept}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
          >
            Accept Terms &amp; Continue
          </button>
        )}
      </div>

      <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <TermsDocumentView />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
        <button
          type="button"
          onClick={() => onNavigate('/marketplace')}
          className="font-medium text-blue-700 hover:text-blue-800"
        >
          ← Back to Marketplace
        </button>
        {!accepted && (
          <button
            type="button"
            onClick={handleAccept}
            className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white transition-colors hover:bg-slate-800"
          >
            Accept Terms &amp; Conditions
          </button>
        )}
      </div>
    </div>
  );
}
