import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Lock,
  Sparkles,
} from 'lucide-react';
import { StatusText } from './StatusText';
import type { FirestoreOrderStatusDoc } from '../services/firestoreOrderSync';
import { formatAmountDisplayFromPaise } from '../shared/orderLogic';
import {
  filterCustomerReportOrders,
  getReportProgressSummary,
  REPORT_PROGRESS_STEPS,
  type InfoTabFilter,
} from '../shared/realtimeOrderLogic';
import type { OrderSummary } from '../types/marketplace';

interface CustomerInfoTabProps {
  orders: OrderSummary[];
  loadingOrders: boolean;
  firestoreStatusByOrder: Map<string, FirestoreOrderStatusDoc>;
  onDownloadPdf: (orderId: number, orderNumber: string, projectTitle?: string) => void;
  onInspectOrder: (orderId: number) => void;
  onNavigate: (path: string) => void;
}

export function CustomerInfoTab({
  orders,
  loadingOrders,
  firestoreStatusByOrder,
  onDownloadPdf,
  onInspectOrder,
  onNavigate,
}: CustomerInfoTabProps) {
  const [filter, setFilter] = useState<InfoTabFilter>('all');

  const counts = useMemo(() => {
    const inProgress = filterCustomerReportOrders(orders, 'in_progress').length;
    const ready = filterCustomerReportOrders(orders, 'ready').length;
    return { total: orders.length, inProgress, ready };
  }, [orders]);

  const filteredOrders = useMemo(
    () => filterCustomerReportOrders(orders, filter),
    [orders, filter],
  );

  if (loadingOrders) {
    return (
      <div className="mt-8 space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-24 animate-pulse rounded-xl border border-slate-800 bg-[#0B1022]" />
          ))}
        </div>
        <div className="h-56 animate-pulse rounded-xl border border-slate-800 bg-[#0B1022]" />
      </div>
    );
  }

  return (
    <section aria-label="Report progress and approved downloads" className="mt-8 space-y-6">
      {/* Progress Overview KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-5">
          <div className="text-xs font-medium text-slate-400">Total Reports</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {counts.total}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">All commissioned PDF briefs &amp; edits</p>
        </div>

        <div className="rounded-xl border border-indigo-500/30 bg-[#0B1022] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-indigo-300">Active In Progress</span>
            <Clock className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {counts.inProgress}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Currently in preparation or review</p>
        </div>

        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-300">Approved &amp; Ready</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-300 tabular-nums">
            {counts.ready}
          </div>
          <p className="mt-1 text-[11px] text-emerald-200/75">Unlocked for instant PDF download</p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            Report Progress &amp; Downloads
          </h2>
          <p className="text-xs text-slate-400">
            Track live production milestones from submission to administrator approval and download your final PDF.
          </p>
        </div>

        {orders.length > 0 && (
          <div
            role="group"
            aria-label="Filter reports by progress"
            className="flex w-full sm:w-auto items-center gap-1 overflow-x-auto rounded-lg border border-slate-800 bg-[#0B1022] p-1 sm:self-start"
          >
            {(
              [
                { id: 'all', label: `All (${counts.total})` },
                { id: 'in_progress', label: `In Progress (${counts.inProgress})` },
                { id: 'ready', label: `Ready (${counts.ready})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`shrink-0 min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === opt.id
                    ? 'bg-indigo-500 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Empty States */}
      {orders.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-12 text-center">
          <FileText className="mx-auto h-8 w-8 text-indigo-400" aria-hidden="true" />
          <h3 className="mt-3 font-display text-lg font-semibold text-white">
            No Reports Commissioned Yet
          </h3>
          <p className="mt-1.5 text-sm text-slate-400">
            Order an Academic Project Report to track live milestones and download your approved PDF here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/marketplace')}
            className="mt-5 rounded-lg bg-gradient-to-r from-indigo-500 to-violet-500 px-5 py-2.5 text-xs font-semibold text-white"
          >
            Browse Services
          </button>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1022] p-8 text-center text-xs text-slate-400">
          No reports match the selected filter.{' '}
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="font-semibold text-indigo-300 hover:text-indigo-200 underline ml-1"
          >
            Show all reports
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((ord) => {
            const progress = getReportProgressSummary(
              ord.status,
              Boolean(ord.approved_delivery_id),
            );
            const firestoreDoc = firestoreStatusByOrder.get(ord.order_number);

            return (
              <article
                key={ord.id}
                className={`rounded-xl border p-4 sm:p-6 space-y-5 transition-colors ${
                  progress.downloadUnlocked
                    ? 'border-emerald-500/40 bg-[#0B1022]'
                    : 'border-slate-800 bg-[#0B1022]'
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-slate-800/80 pb-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-indigo-300 break-all">
                        {ord.order_number}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="text-slate-300">{ord.product_snapshot_title}</span>
                      {ord.enrollment_number && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                          <span className="font-mono text-slate-400 break-all">
                            ID {ord.enrollment_number}
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-lg font-bold text-white break-words">
                      {ord.project_title || ord.product_snapshot_title}
                    </h3>
                    <p className="text-xs text-slate-400">{progress.statusDescription}</p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <StatusText status={ord.status} />
                    <div className="font-mono text-sm font-semibold text-white tabular-nums">
                      {formatAmountDisplayFromPaise(ord.amount_paise)}
                    </div>
                  </div>
                </div>

                {/* Progress Bar & 6-Step Visual Milestone Pipeline */}
                {!progress.isTerminalNegative && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-300">
                        Current Stage:{' '}
                        <span
                          className={
                            progress.downloadUnlocked
                              ? 'font-semibold text-emerald-300'
                              : 'font-semibold text-indigo-300'
                          }
                        >
                          {progress.stageLabel}
                        </span>
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-200 tabular-nums">
                        {progress.percent}% Complete
                      </span>
                    </div>

                    <div
                      role="progressbar"
                      aria-label={`Progress for ${ord.order_number}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progress.percent}
                      className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          progress.downloadUnlocked
                            ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                            : 'bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500'
                        }`}
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                      {REPORT_PROGRESS_STEPS.map((stepLabel, idx) => {
                        const done = idx <= progress.stepIndex;
                        const current = idx === progress.stepIndex;
                        return (
                          <div key={stepLabel} className="flex items-center gap-2 sm:flex-col sm:items-start">
                            <div
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-mono ${
                                done
                                  ? progress.downloadUnlocked
                                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                                    : 'border-indigo-400 bg-indigo-500/20 text-indigo-200'
                                  : 'border-slate-700 bg-[#060914] text-slate-500'
                              }`}
                            >
                              {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
                            </div>
                            <span
                              className={`text-[11px] leading-tight ${
                                current
                                  ? 'font-semibold text-white'
                                  : done
                                    ? 'text-slate-300'
                                    : 'text-slate-500'
                              }`}
                            >
                              {stepLabel}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {firestoreDoc?.note && (
                  <div className="flex items-start gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs text-indigo-100">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-300" aria-hidden="true" />
                    <span>
                      <strong className="font-semibold text-white">Latest Studio Update:</strong>{' '}
                      {firestoreDoc.note}
                    </span>
                  </div>
                )}

                {/* Dates + Approval Download Footer */}
                <div className="flex flex-col gap-3 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span>
                      Submitted:{' '}
                      <span className="font-mono text-slate-300">
                        {new Date(ord.created_at).toLocaleDateString('en-IN')}
                      </span>
                    </span>
                    {ord.approved_at ? (
                      <span className="text-emerald-300">
                        Approved:{' '}
                        <span className="font-mono">
                          {new Date(ord.approved_at).toLocaleDateString('en-IN')}
                        </span>
                      </span>
                    ) : (
                      <span>
                        Turnaround:{' '}
                        <span className="font-mono text-slate-300">
                          {ord.deadline_date || `${ord.turnaround_days} days`}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {progress.downloadUnlocked ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onDownloadPdf(
                              ord.id,
                              ord.order_number,
                              ord.project_title || ord.product_snapshot_title,
                            )
                          }
                          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Download Approved PDF</span>
                        </button>
                        {ord.category_slug === 'academic-project-reports' && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate(
                                `/services/edit-academic-document?refOrder=${encodeURIComponent(ord.order_number)}`,
                              )
                            }
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Free Edit</span>
                          </button>
                        )}
                      </>
                    ) : ord.status === 'PENDING_PAYMENT' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(`/checkout/${ord.id}`)}
                        className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                      >
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Complete Payment to Start</span>
                      </button>
                    ) : ord.status === 'APPLIED' ? (
                      <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                        <span>Awaiting Owner Eligibility Approval</span>
                      </span>
                    ) : ord.status === 'ELIGIBILITY_REJECTED' ? (
                      <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                        <span>Application Not Eligible</span>
                      </span>
                    ) : (
                      <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#060914] px-3 py-2 text-xs text-slate-400">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                        <span>Download Unlocks After Approval</span>
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => onInspectOrder(ord.id)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-indigo-400 hover:text-white"
                    >
                      <span>Order Details</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate(`/track/${encodeURIComponent(ord.order_number)}`)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-800 px-3 py-2 text-xs text-indigo-300 hover:border-indigo-500/50 hover:text-indigo-200"
                    >
                      <span>Timeline</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
