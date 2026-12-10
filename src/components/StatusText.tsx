import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileUp,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { ORDER_STATUS_META, type OrderStatus } from '../shared/orderLogic';

const TONE_CLASS: Record<string, string> = {
  success: 'text-emerald-400',
  info: 'text-indigo-300',
  warning: 'text-amber-300',
  danger: 'text-rose-400',
  neutral: 'text-slate-400',
};

export function StatusText({ status, showCode = false }: { status: OrderStatus; showCode?: boolean }) {
  const meta = ORDER_STATUS_META[status] || {
    label: status,
    tone: 'neutral',
    description: '',
    stepIndex: 0,
  };

  const renderIcon = () => {
    switch (status) {
      case 'APPROVED':
      case 'DELIVERED':
        return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'PDF_UPLOADED':
        return <FileUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'UNDER_REVIEW':
        return <FileCheck2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'REVISION_REQUIRED':
        return <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'CANCELLED':
      case 'ELIGIBILITY_REJECTED':
        return <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'PENDING_PAYMENT':
      case 'REFUND_PENDING':
        return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case 'APPLIED':
      default:
        return <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    }
  };

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS[meta.tone]}`}>
      {renderIcon()}
      <span>{meta.label}</span>
      {showCode && <span className="font-mono text-[11px] text-slate-500">({status})</span>}
    </span>
  );
}
