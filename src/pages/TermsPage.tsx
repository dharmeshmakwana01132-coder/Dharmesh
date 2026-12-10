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
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-6">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-indigo-300">
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>Legal Agreement</span>
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold text-white">
            Terms &amp; Conditions
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Governing access to Project Market custom PDF services, orders, payments, and deliveries.
          </p>
        </div>

        {accepted ? (
          <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>Terms Accepted</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleAccept}
            className="rounded-lg bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
          >
            Accept Terms &amp; Continue
          </button>
        )}
      </div>

      <div className="mt-8 rounded-2xl border border-slate-800 bg-[#0B1022] p-6 sm:p-8">
        <TermsDocumentView />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
        <button
          type="button"
          onClick={() => onNavigate('/marketplace')}
          className="text-indigo-300 hover:text-indigo-200 font-medium"
        >
          ← Back to Marketplace
        </button>
        {!accepted && (
          <button
            type="button"
            onClick={handleAccept}
            className="rounded-lg bg-indigo-500 px-4 py-2 font-semibold text-white hover:bg-indigo-400"
          >
            Accept Terms &amp; Conditions
          </button>
        )}
      </div>
    </div>
  );
}
