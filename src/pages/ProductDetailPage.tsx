import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Edit3,
  FileUp,
  Lock,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { ServiceImage } from '../components/ServiceImage';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { publishNewOrderToFirestore } from '../services/firestoreOrderSync';
import {
  DEFAULT_ATTACHMENT_LIMITS,
  formatPriceDisplay,
  isAcademicCategory,
  isEditDocumentCategory,
  isOrderPrePaymentEditable,
  validateCustomerOrderSubmission,
  type OrderStatus,
} from '../shared/orderLogic';
import type { Product } from '../types/marketplace';

interface ProductDetailPageProps {
  slug: string;
  editOrderId?: number;
  onNavigate: (path: string) => void;
}

interface EligibleAcademicOrder {
  id: number;
  order_number: string;
  status: string;
  project_title: string;
  customer_full_name: string;
  customer_email: string;
  enrollment_number: string;
}

interface DraftState {
  customerFullName: string;
  customerEmail: string;
  enrollmentNumber: string;
  referenceOrderNumber: string;
  projectTitle: string;
  projectLanguage: 'English' | 'Gujarati';
  instructions: string;
  deadlineDate: string;
  targetPages: string;
  citationStyle: string;
  customFields: Record<string, string>;
}

// Preserves form inputs in memory if customer navigates backward or signs in mid-flow
const inMemoryDrafts = new Map<string, DraftState>();

export function ProductDetailPage({ slug, editOrderId, onNavigate }: ProductDetailPageProps) {
  const { user } = useAuth();
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lockedOrderNumber, setLockedOrderNumber] = useState('');
  const [editOrderMeta, setEditOrderMeta] = useState<{
    orderNumber: string;
    status: OrderStatus;
  } | null>(null);

  // Mandatory Customer Information & Category Form State
  const [customerFullName, setCustomerFullName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [enrollmentNumber, setEnrollmentNumber] = useState('');
  const [referenceOrderNumber, setReferenceOrderNumber] = useState('');
  const [eligibleAcademicOrders, setEligibleAcademicOrders] = useState<EligibleAcademicOrder[]>([]);
  const [loadingEligible, setLoadingEligible] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  const [projectLanguage, setProjectLanguage] = useState<'English' | 'Gujarati'>('English');
  const [instructions, setInstructions] = useState('');
  const [deadlineDate, setDeadlineDate] = useState('');
  const [targetPages, setTargetPages] = useState('15');
  const [citationStyle, setCitationStyle] = useState('IEEE');
  const [customFields, setCustomFields] = useState<Record<string, string>>({});

  // Reference Attachments & Limits
  const [limits, setLimits] = useState({
    maxFiles: DEFAULT_ATTACHMENT_LIMITS.maxFiles,
    maxFileSizeMb: DEFAULT_ATTACHMENT_LIMITS.maxFileSizeMb,
    maxFileSizeBytes: DEFAULT_ATTACHMENT_LIMITS.maxFileSizeBytes,
    allowedExtensions: [...DEFAULT_ATTACHMENT_LIMITS.allowedExtensions] as string[],
  });
  const [attachments, setAttachments] = useState<File[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<
    Array<{ id: number; original_filename: string; size_bytes: number }>
  >([]);
  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<number[]>([]);

  // Step 1 = Fill Form, Step 2 = Review Order Summary before Payment
  const [step, setStep] = useState<'form' | 'summary'>('form');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const academicOrder = isAcademicCategory(product?.category_slug);
  const editDocOrder = isEditDocumentCategory(product?.category_slug);
  const isFreeService = Number(product?.price_inr ?? 0) === 0 || editDocOrder;

  useEffect(() => {
    apiRequest<{
      maxFiles: number;
      maxFileSizeMb: number;
      maxFileSizeBytes: number;
      allowedExtensions: string[];
    }>('/api/orders/limits')
      .then((res) => setLimits(res))
      .catch(() => {
        // fallback to defaults
      });
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setLockedOrderNumber('');
    setStep('form');
    setSubmitError('');

    apiRequest<{ product: Product }>(`/api/catalog/products/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        if (!active) return;
        setProduct(res.product);

        const schemaDefaults: Record<string, string> = {};
        for (const f of res.product.form_schema || []) {
          if ((f.type === 'select' || f.type === 'radio') && f.options?.length) {
            schemaDefaults[f.key] = f.options[0];
          } else {
            schemaDefaults[f.key] = '';
          }
        }

        if (editOrderId && user) {
          try {
            const ordDetail = await apiRequest(`/api/orders/${editOrderId}`);
            if (!active) return;
            if (!isOrderPrePaymentEditable(ordDetail.order.status)) {
              setLockedOrderNumber(ordDetail.order.order_number);
              return;
            }
            setEditOrderMeta({
              orderNumber: ordDetail.order.order_number,
              status: ordDetail.order.status as OrderStatus,
            });
            const req = ordDetail.requirements || {};
            setCustomerFullName(req.customer_full_name || user.full_name || '');
            setCustomerEmail(req.customer_email || user.email || '');
            setEnrollmentNumber(req.enrollment_number || '');
            setProjectTitle(req.project_title || '');
            const existingLang = req.custom_fields?.project_language;
            setProjectLanguage(
              existingLang === 'Gujarati' || String(req.instructions || '').includes('Gujarati')
                ? 'Gujarati'
                : 'English',
            );
            setInstructions(req.instructions || '');
            setDeadlineDate(req.deadline_date || '');
            setTargetPages(String(req.target_pages || 15));
            setCitationStyle(req.citation_style || 'IEEE');
            setCustomFields({ ...schemaDefaults, ...(req.custom_fields || {}) });
            setExistingAttachments(ordDetail.attachments || []);
            setRemovedAttachmentIds([]);
            setAttachments([]);
            return;
          } catch (err: any) {
            if (!active) return;
            setError(err.message || 'Unable to load draft order for editing.');
            return;
          }
        }
        setEditOrderMeta(null);

        const savedDraft = inMemoryDrafts.get(res.product.slug);
        const nonAdminName = user && user.role !== 'admin' ? user.full_name || '' : '';
        const nonAdminEmail = user && user.role !== 'admin' ? user.email || '' : '';
        if (savedDraft) {
          setCustomerFullName(savedDraft.customerFullName || nonAdminName);
          setCustomerEmail(savedDraft.customerEmail || nonAdminEmail);
          setEnrollmentNumber(savedDraft.enrollmentNumber || '');
          setReferenceOrderNumber(savedDraft.referenceOrderNumber || '');
          setProjectTitle(savedDraft.projectTitle || '');
          setProjectLanguage(savedDraft.projectLanguage || 'English');
          setInstructions(savedDraft.instructions || '');
          setDeadlineDate(savedDraft.deadlineDate || '');
          setTargetPages(savedDraft.targetPages || '15');
          setCitationStyle(savedDraft.citationStyle || 'IEEE');
          setCustomFields({ ...schemaDefaults, ...savedDraft.customFields });
        } else {
          setCustomerFullName(nonAdminName);
          setCustomerEmail(nonAdminEmail);
          setEnrollmentNumber('');
          setReferenceOrderNumber('');
          setProjectTitle('');
          setProjectLanguage('English');
          setInstructions('');
          setDeadlineDate('');
          setTargetPages('15');
          setCitationStyle('IEEE');
          setCustomFields(schemaDefaults);
        }
        setExistingAttachments([]);
        setRemovedAttachmentIds([]);

        if (isEditDocumentCategory(res.product.category_slug) && user) {
          setLoadingEligible(true);
          try {
            const elig = await apiRequest<{ eligibleOrders: EligibleAcademicOrder[] }>(
              '/api/orders/eligible-academic-edits',
            );
            if (!active) return;
            setEligibleAcademicOrders(elig.eligibleOrders || []);
            const requestedRef = new URLSearchParams(window.location.search)
              .get('refOrder')
              ?.trim()
              .toUpperCase();
            const chosen =
              elig.eligibleOrders.find((o) => o.order_number.toUpperCase() === requestedRef) ||
              elig.eligibleOrders.find(
                (o) =>
                  savedDraft?.referenceOrderNumber &&
                  o.order_number.toUpperCase() === savedDraft.referenceOrderNumber.toUpperCase(),
              ) ||
              elig.eligibleOrders[0];
            if (chosen) {
              setReferenceOrderNumber(chosen.order_number);
              setCustomerFullName((prev) => prev || chosen.customer_full_name || user.full_name || '');
              setCustomerEmail((prev) => prev || chosen.customer_email || user.email || '');
              setEnrollmentNumber((prev) => prev || chosen.enrollment_number || '');
              setProjectTitle((prev) =>
                prev || (chosen.project_title ? `Edit: ${chosen.project_title}` : 'Edit Academic Project Report'),
              );
            }
          } catch {
            if (active) setEligibleAcademicOrders([]);
          } finally {
            if (active) setLoadingEligible(false);
          }
        } else {
          setEligibleAcademicOrders([]);
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Service not found.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [slug, editOrderId, user?.id]);

  // Keep in-memory draft synchronized on edits when not editing an existing DB order
  useEffect(() => {
    if (!product || editOrderId) return;
    inMemoryDrafts.set(product.slug, {
      customerFullName,
      customerEmail,
      enrollmentNumber,
      referenceOrderNumber,
      projectTitle,
      projectLanguage,
      instructions,
      deadlineDate,
      targetPages,
      citationStyle,
      customFields,
    });
  }, [
    product,
    editOrderId,
    customerFullName,
    customerEmail,
    enrollmentNumber,
    referenceOrderNumber,
    projectTitle,
    projectLanguage,
    instructions,
    deadlineDate,
    targetPages,
    citationStyle,
    customFields,
  ]);

  const activeExistingAttachments = existingAttachments.filter(
    (a) => !removedAttachmentIds.includes(a.id),
  );
  const totalAttachmentCount = activeExistingAttachments.length + attachments.length;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSubmitError('');
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (selected.length === 0) return;

    const remainingSlots = Math.max(0, limits.maxFiles - totalAttachmentCount);
    if (remainingSlots === 0) {
      setSubmitError(`Maximum ${limits.maxFiles} reference attachments allowed.`);
      return;
    }

    const accepted: File[] = [];
    for (const file of selected) {
      const dotIdx = file.name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
      if (!limits.allowedExtensions.includes(ext)) {
        setSubmitError(
          `${file.name}: unsupported type. Allowed formats: PDF, DOCX, DOC, JPG, PNG.`,
        );
        return;
      }
      if (file.size > limits.maxFileSizeBytes) {
        setSubmitError(`${file.name}: exceeds ${limits.maxFileSizeMb} MB limit.`);
        return;
      }
      accepted.push(file);
    }

    if (accepted.length > remainingSlots) {
      setSubmitError(`You can attach at most ${limits.maxFiles} files per order.`);
      setAttachments((prev) => [...prev, ...accepted.slice(0, remainingSlots)]);
      return;
    }

    setAttachments((prev) => [...prev, ...accepted]);
  };

  const removeNewAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const removeExistingAttachment = (attId: number) => {
    setRemovedAttachmentIds((prev) => [...prev, attId]);
  };

  const handleReviewSummary = (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    setSubmitError('');

    const check = validateCustomerOrderSubmission({
      categorySlug: product.category_slug,
      customerFullName,
      customerEmail,
      enrollmentNumber,
      referenceOrderNumber,
      projectTitle,
      instructions,
      deadlineDate,
      schemaFields: product.form_schema || [],
      customFields,
    });

    if (!check.valid) {
      setSubmitError(check.error || 'Please complete all required fields.');
      return;
    }

    setStep('summary');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleConfirmOrder = async () => {
    if (!product) return;

    if (!user) {
      onNavigate(`/login?redirect=${encodeURIComponent(`/services/${product.slug}`)}`);
      return;
    }

    setSubmitError('');
    setSubmitting(true);

    try {
      const formData = new FormData();
      if (!editOrderId) {
        formData.append('productId', String(product.id));
      }
      formData.append('customerFullName', customerFullName.trim());
      formData.append('customerEmail', customerEmail.trim());
      formData.append(
        'enrollmentNumber',
        academicOrder || editDocOrder ? enrollmentNumber.trim() : '',
      );
      if (editDocOrder) {
        formData.append('referenceOrderNumber', referenceOrderNumber.trim());
      }
      formData.append('projectTitle', projectTitle.trim());
      formData.append(
        'instructions',
        instructions.trim() || `Project Language: ${projectLanguage}`,
      );
      formData.append('deadlineDate', deadlineDate);
      formData.append('targetPages', targetPages);
      formData.append('citationStyle', citationStyle);
      formData.append(
        'customFieldsJson',
        JSON.stringify({ ...customFields, project_language: projectLanguage }),
      );
      if (editOrderId && removedAttachmentIds.length > 0) {
        formData.append('removeAttachmentIdsJson', JSON.stringify(removedAttachmentIds));
      }
      for (const file of attachments) {
        formData.append('attachments', file);
      }

      if (editOrderId) {
        await apiRequest(`/api/orders/${editOrderId}/requirements`, {
          method: 'PATCH',
          body: formData,
          isFormData: true,
        });
        if (editOrderMeta?.status === 'PENDING_PAYMENT') {
          onNavigate(`/checkout/${editOrderId}`);
        } else if (editOrderMeta?.orderNumber) {
          onNavigate(`/track/${encodeURIComponent(editOrderMeta.orderNumber)}?applied=1`);
        } else {
          onNavigate('/dashboard');
        }
      } else {
        const res = await apiRequest<{
          order: {
            id: number;
            order_number: string;
            status: 'APPLIED' | 'PENDING_PAYMENT' | 'PAID';
            amount_paise: number;
          };
        }>('/api/orders', {
          method: 'POST',
          body: formData,
          isFormData: true,
        });
        void publishNewOrderToFirestore({
          orderNumber: res.order.order_number,
          backendOrderId: res.order.id,
          customerEmail: customerEmail.trim(),
          customerName: customerFullName.trim(),
          serviceTitle: product.title,
          projectTitle: projectTitle.trim(),
          status: res.order.status,
          amountPaise: Number(res.order.amount_paise || 0),
          isFreeEdit: editDocOrder,
          note:
            res.order.status === 'APPLIED'
              ? 'Application submitted. Awaiting owner eligibility approval before payment.'
              : undefined,
        }).catch(() => {});
        inMemoryDrafts.delete(product.slug);
        if (res.order.status === 'APPLIED') {
          onNavigate(`/track/${encodeURIComponent(res.order.order_number)}?applied=1`);
        } else {
          onNavigate(`/checkout/${res.order.id}`);
        }
      }
    } catch (err: any) {
      setSubmitError(err.message || 'Unable to submit application requirements.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
    );
  }

  if (lockedOrderNumber) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-700">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">Requirements Locked</h1>
        <p className="mt-2 text-sm text-slate-600">
          Order <span className="font-mono text-blue-700">{lockedOrderNumber}</span> can no longer be edited directly because it has moved past the application and pre-payment stage.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(`/track/${lockedOrderNumber}`)}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Track Order
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/dashboard')}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Customer Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-slate-900">Service Unavailable</h1>
        <p className="mt-2 text-sm text-slate-600">{error || 'Requested service does not exist.'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/marketplace')}
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Marketplace</span>
        </button>
      </div>
    );
  }

  if (product.category_under_maintenance) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-700">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <p className="mt-4 font-mono text-xs uppercase tracking-wider text-amber-700">
          {product.category_name} · Under Maintenance
        </p>
        <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
          {product.title} is Currently Under Maintenance
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Only <strong>Academic Project Reports</strong> and free <strong>Edit Document</strong> requests (for paid and received Academic Project Reports) are currently open for orders.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/services/academic-project-report')}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Order Academic Project Report
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/marketplace')}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to Marketplace
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:py-10 sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={() =>
          editOrderId ? onNavigate(`/checkout/${editOrderId}`) : onNavigate('/marketplace')
        }
        className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{editOrderId ? 'Back to Checkout' : 'Back to Marketplace'}</span>
      </button>

      <div className="mt-5 sm:mt-6 grid gap-8 lg:grid-cols-12 lg:gap-10">
        {/* Left Sticky Service Summary */}
        <div className="min-w-0 lg:col-span-5">
          <div className="lg:sticky lg:top-24 space-y-6">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="min-h-[220px] sm:min-h-[245px] sm:aspect-[4/3] w-full border-b border-slate-200 bg-slate-100">
                <ServiceImage
                  slug={product.slug}
                  title={product.title}
                  categoryName={product.category_name}
                  subtitle={product.subtitle}
                  turnaroundDays={product.turnaround_days}
                  priceInr={product.price_inr}
                  isUnderMaintenance={Boolean(product.category_under_maintenance)}
                  variant="detail"
                  alt={product.title}
                  className="h-full w-full"
                />
              </div>
              <div className="p-4 sm:p-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{product.category_name}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="tabular-nums">{product.turnaround_days} days delivery</span>
                </div>
                <h1 className="mt-2 font-display text-xl sm:text-2xl font-bold text-slate-900">
                  {product.title}
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {product.description}
                </p>

                <div className="mt-5 flex flex-wrap items-baseline justify-between gap-3 border-t border-slate-200 pt-5">
                  <div>
                    <span className="text-xs text-slate-500">
                      {isFreeService ? 'Service Fee (Paid & Received Reports Only)' : 'Fixed Service Fee'}
                    </span>
                    <div className={`font-mono text-2xl font-bold tabular-nums ${isFreeService ? 'text-emerald-700' : 'text-slate-900'}`}>
                      {isFreeService ? 'Free (₹0 · No Charges)' : formatPriceDisplay(product.price_inr)}
                    </div>
                  </div>
                  <div className="text-left sm:text-right text-xs text-slate-500">
                    <div className="tabular-nums">Up to {product.revision_limit} revisions</div>
                    <div>{isFreeService ? 'Manual owner approval' : 'Eligibility review before payment'}</div>
                  </div>
                </div>

                <div className="mt-5 border-t border-slate-200 pt-5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Included Deliverables
                  </h2>
                  <ul className="mt-3 space-y-2">
                    {product.deliverables.map((item) => (
                      <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Custom Order Requirements Form / Order Summary */}
        <div className="min-w-0 lg:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-8">
            {/* Step Progress Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5">
              <div className="min-w-0">
                <p className="font-mono text-xs uppercase tracking-wider text-blue-700">
                  {step === 'form'
                    ? 'Step 1 of 2 · Mandatory Requirements'
                    : isFreeService
                      ? 'Step 2 of 2 · Review Free Edit Summary'
                      : 'Step 2 of 2 · Review Application Summary'}
                </p>
                <h2 className="mt-1 font-display text-lg sm:text-xl font-bold text-slate-900">
                  {editOrderId
                    ? 'Edit Application Requirements (Pre-Payment)'
                    : step === 'form'
                      ? `${product.category_name} Application Form`
                      : isFreeService
                        ? 'Review Free Edit Request (No Charges)'
                        : 'Review Application Before Submitting'}
                </h2>
              </div>
              <div className={`font-mono text-sm font-semibold tabular-nums shrink-0 ${isFreeService ? 'text-emerald-700' : 'text-slate-900'}`}>
                {formatPriceDisplay(product.price_inr)}
              </div>
            </div>

            {!user && (
              <div className="mt-5 flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-blue-900">
                  Your form entries stay saved while you sign in or register to submit your application.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={`/login?redirect=${encodeURIComponent(`/services/${product.slug}`)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(`/login?redirect=${encodeURIComponent(`/services/${product.slug}`)}`);
                    }}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Sign In
                  </a>
                  <a
                    href={`/register?redirect=${encodeURIComponent(`/services/${product.slug}`)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(`/register?redirect=${encodeURIComponent(`/services/${product.slug}`)}`);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Register
                  </a>
                </div>
              </div>
            )}

            {step === 'form' ? (
              <form onSubmit={handleReviewSummary} noValidate className="mt-6 space-y-6">
                {/* Mandatory Customer Information Section */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5 space-y-4">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                      Mandatory Customer Information
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Your order number is generated from your email so you can track progress and download approved PDFs directly using your email.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="customer-full-name" className="block text-xs font-medium text-slate-700">
                        Full Name <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="customer-full-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={customerFullName}
                        onChange={(e) => setCustomerFullName(e.target.value)}
                        placeholder="e.g. Aarav Sharma"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="customer-email" className="block text-xs font-medium text-slate-700">
                        Email Address <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="customer-email"
                        type="email"
                        required
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="you@domain.com"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {(academicOrder || editDocOrder) && (
                    <div>
                      <label htmlFor="enrollment-number" className="block text-xs font-medium text-slate-700">
                        Student Enrollment Number {academicOrder && <span className="text-rose-600">*</span>}
                      </label>
                      <input
                        id="enrollment-number"
                        type="text"
                        required={academicOrder}
                        maxLength={64}
                        value={enrollmentNumber}
                        onChange={(e) => setEnrollmentNumber(e.target.value)}
                        placeholder="e.g. 21BCE1048 / ENR-2026-0412"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        {academicOrder
                          ? 'Compulsory for Academic Project Reports so your university cover page and certificate match official records.'
                          : 'Auto-filled from your delivered Academic Project Report order.'}
                      </p>
                    </div>
                  )}

                  {editDocOrder && (
                    <div className="border-t border-slate-200 pt-4 space-y-2">
                      <label htmlFor="edit-reference-order" className="block text-xs font-medium text-slate-700">
                        Paid &amp; Received Academic Project Report Order <span className="text-rose-600">*</span>
                      </label>
                      {!user ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                          Sign in to your account to verify your paid and received Academic Project Report and unlock free document edits (₹0).
                        </div>
                      ) : loadingEligible ? (
                        <div className="h-10 animate-pulse rounded-lg border border-slate-200 bg-white" />
                      ) : eligibleAcademicOrders.length === 0 ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                          <p className="font-semibold text-amber-950">
                            No Paid &amp; Received Academic Project Report Found
                          </p>
                          <p className="text-amber-800">
                            Free Edit Document is exclusively for customers who have already paid for and received an Academic Project Report. Once your Academic Project Report is approved and delivered, it will appear here automatically.
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate('/services/academic-project-report')}
                            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            <span>Order Academic Project Report</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <select
                            id="edit-reference-order"
                            required
                            value={referenceOrderNumber}
                            onChange={(e) => {
                              const nextNum = e.target.value;
                              setReferenceOrderNumber(nextNum);
                              const matched = eligibleAcademicOrders.find(
                                (o) => o.order_number === nextNum,
                              );
                              if (matched) {
                                if (matched.enrollment_number) {
                                  setEnrollmentNumber(matched.enrollment_number);
                                }
                                if (matched.project_title) {
                                  setProjectTitle(`Edit: ${matched.project_title}`);
                                }
                              }
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                          >
                            {eligibleAcademicOrders.map((ord) => (
                              <option key={ord.id} value={ord.order_number}>
                                {ord.order_number} — {ord.project_title || 'Academic Project Report'} ({ord.status})
                              </option>
                            ))}
                          </select>
                          <p className="text-[11px] text-emerald-700">
                            Verified paid &amp; received report selected. This edit request is completely free (₹0 · No Charges).
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Core Project Details */}
                <div>
                  <label htmlFor="project-title" className="block text-xs font-medium text-slate-700">
                    Document / Project Title <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="project-title"
                    type="text"
                    required
                    minLength={3}
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="e.g. Autonomous Warehouse Routing Capstone Report"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="target-pages" className="block text-xs font-medium text-slate-700">
                      Approx. Target Pages
                    </label>
                    <input
                      id="target-pages"
                      type="number"
                      min={1}
                      max={400}
                      value={targetPages}
                      onChange={(e) => setTargetPages(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="citation-style" className="block text-xs font-medium text-slate-700">
                      Formatting / Citation
                    </label>
                    <select
                      id="citation-style"
                      value={citationStyle}
                      onChange={(e) => setCitationStyle(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="IEEE">IEEE</option>
                      <option value="APA 7th">APA 7th</option>
                      <option value="Springer LNCS">Springer LNCS</option>
                      <option value="MLA">MLA</option>
                      <option value="Chicago">Chicago</option>
                      <option value="Custom Brand / Minimal">Custom Brand / Minimal</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="deadline-date" className="block text-xs font-medium text-slate-700">
                      Preferred Deadline
                    </label>
                    <input
                      id="deadline-date"
                      type="date"
                      value={deadlineDate}
                      onChange={(e) => setDeadlineDate(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                {/* Category-Specific Dynamic Fields */}
                {product.form_schema.map((field) => (
                  <div key={field.key}>
                    {field.type === 'radio' ? (
                      <fieldset>
                        <legend className="block text-xs font-medium text-slate-700">
                          {field.label} {field.required && <span className="text-rose-600">*</span>}
                        </legend>
                        <div className="mt-2 grid gap-2 sm:grid-cols-3">
                          {(field.options || []).map((opt) => {
                            const selected = customFields[field.key] === opt;
                            const inputId = `custom-${field.key}-${opt.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`;
                            return (
                              <label
                                key={opt}
                                htmlFor={inputId}
                                className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                                  selected
                                    ? 'border-slate-900 bg-slate-100 text-slate-900 font-medium'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                                }`}
                              >
                                <input
                                  id={inputId}
                                  type="radio"
                                  name={`custom-${field.key}`}
                                  value={opt}
                                  checked={selected}
                                  required={field.required}
                                  onChange={() =>
                                    setCustomFields((prev) => ({ ...prev, [field.key]: opt }))
                                  }
                                  className="accent-slate-900"
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ) : (
                      <>
                        <label
                          htmlFor={`custom-${field.key}`}
                          className="block text-xs font-medium text-slate-700"
                        >
                          {field.label} {field.required && <span className="text-rose-600">*</span>}
                        </label>
                        {field.type === 'textarea' ? (
                          <textarea
                            id={`custom-${field.key}`}
                            rows={3}
                            required={field.required}
                            value={customFields[field.key] || ''}
                            onChange={(e) =>
                              setCustomFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                            placeholder={field.placeholder || ''}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                          />
                        ) : field.type === 'select' ? (
                          <select
                            id={`custom-${field.key}`}
                            required={field.required}
                            value={customFields[field.key] || ''}
                            onChange={(e) =>
                              setCustomFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {(field.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={`custom-${field.key}`}
                            type={
                              field.type === 'number'
                                ? 'number'
                                : field.type === 'date'
                                  ? 'date'
                                  : 'text'
                            }
                            required={field.required}
                            value={customFields[field.key] || ''}
                            onChange={(e) =>
                              setCustomFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                            placeholder={field.placeholder || ''}
                            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                          />
                        )}
                      </>
                    )}
                  </div>
                ))}

                <div>
                  <label id="project-language-label" className="block text-xs font-medium text-slate-700">
                    Project Language <span className="text-rose-600">*</span>
                  </label>
                  <div
                    role="radiogroup"
                    aria-labelledby="project-language-label"
                    className="mt-2 grid grid-cols-2 gap-3"
                  >
                    {(['English', 'Gujarati'] as const).map((lang) => {
                      const selected = projectLanguage === lang;
                      return (
                        <button
                          key={lang}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setProjectLanguage(lang)}
                          className={`flex min-h-[44px] items-center justify-between rounded-lg border px-4 py-2.5 text-sm transition-colors ${
                            selected
                              ? 'border-slate-900 bg-slate-100 font-semibold text-slate-900'
                              : 'border-slate-300 bg-white font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                          }`}
                        >
                          <span>{lang === 'Gujarati' ? 'Gujarati (ગુજરાતી)' : 'English'}</span>
                          <span
                            className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                              selected ? 'border-slate-900 bg-slate-900' : 'border-slate-300 bg-white'
                            }`}
                            aria-hidden="true"
                          >
                            {selected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Reference Document Uploader */}
                <div>
                  <label htmlFor="ref-files" className="block text-xs font-medium text-slate-700">
                    Reference Documents (Optional · {totalAttachmentCount}/{limits.maxFiles} files · PDF, DOCX, DOC, JPG, PNG)
                  </label>
                  <div className="mt-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
                    <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                      <div className="flex items-center gap-2.5 text-xs text-slate-600">
                        <FileUp className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                        <span>
                          Stored privately with SHA-256 verification (max {limits.maxFileSizeMb} MB/file).
                        </span>
                      </div>
                      <label
                        htmlFor="ref-files"
                        className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
                      >
                        Choose Files
                      </label>
                      <input
                        id="ref-files"
                        type="file"
                        multiple
                        accept=".pdf,.docx,.doc,.jpg,.jpeg,.png"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                    </div>

                    {(activeExistingAttachments.length > 0 || attachments.length > 0) && (
                      <ul className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                        {activeExistingAttachments.map((att) => (
                          <li
                            key={`existing-${att.id}`}
                            className="flex items-center justify-between gap-2 text-xs text-slate-700"
                          >
                            <span className="min-w-0 truncate">
                              {att.original_filename}{' '}
                              <span className="font-mono text-slate-500 tabular-nums">
                                ({Math.max(1, Math.round(att.size_bytes / 1024))} KB · Uploaded)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => removeExistingAttachment(att.id)}
                              aria-label={`Remove ${att.original_filename}`}
                              className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded text-slate-400 hover:text-rose-600 -mr-1.5"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                        {attachments.map((file, idx) => (
                          <li
                            key={`${file.name}-${idx}`}
                            className="flex items-center justify-between gap-2 text-xs text-slate-700"
                          >
                            <span className="min-w-0 truncate">
                              {file.name}{' '}
                              <span className="font-mono text-slate-500 tabular-nums">
                                ({Math.max(1, Math.round(file.size / 1024))} KB)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => removeNewAttachment(idx)}
                              aria-label={`Remove ${file.name}`}
                              className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded text-slate-400 hover:text-rose-600 -mr-1.5"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {submitError && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                    {submitError}
                  </div>
                )}

                <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>
                      {isFreeService
                        ? 'Free (₹0 · No Charges) for verified paid & received Academic Project Reports.'
                        : 'Apply first with zero upfront charge. Payment is only requested after the owner approves eligibility.'}
                    </span>
                  </div>
                  <button
                    type="submit"
                    disabled={editDocOrder && (!user || loadingEligible || eligibleAcademicOrders.length === 0)}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <span>{isFreeService ? 'Review Free Edit Summary' : 'Review Application'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </form>
            ) : (
              /* Step 2: Complete Pre-Payment Order Summary */
              <div className="mt-6 space-y-6">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                      Customer &amp; Requirement Summary
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitError('');
                        setStep('form');
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800"
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Back to Edit Requirements</span>
                    </button>
                  </div>

                  <dl className="grid gap-3 text-xs sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="text-slate-500">Full Name</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 break-words">{customerFullName}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Email Address</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 break-all">{customerEmail}</dd>
                    </div>
                    {(academicOrder || (editDocOrder && enrollmentNumber)) && (
                      <div className="min-w-0">
                        <dt className="text-slate-500">Student Enrollment Number</dt>
                        <dd className="mt-0.5 font-mono font-semibold text-blue-700 break-all">
                          {enrollmentNumber}
                        </dd>
                      </div>
                    )}
                    {editDocOrder && referenceOrderNumber && (
                      <div className="min-w-0">
                        <dt className="text-slate-500">Original Academic Project Report</dt>
                        <dd className="mt-0.5 font-mono font-semibold text-emerald-700 break-all">
                          {referenceOrderNumber}
                        </dd>
                      </div>
                    )}
                    <div className="min-w-0">
                      <dt className="text-slate-500">Selected Service</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 break-words">{product.title}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Document / Project Title</dt>
                      <dd className="mt-0.5 font-medium text-slate-900 break-words">{projectTitle}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Target Pages / Formatting</dt>
                      <dd className="mt-0.5 text-slate-700 tabular-nums">
                        {targetPages} pages · {citationStyle}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-slate-500">Preferred Deadline</dt>
                      <dd className="mt-0.5 font-mono text-slate-700">
                        {deadlineDate || `Standard (${product.turnaround_days} days)`}
                      </dd>
                    </div>
                    {product.form_schema.map((field) => {
                      const val = customFields[field.key];
                      if (!val) return null;
                      return (
                        <div key={field.key} className="min-w-0 sm:col-span-2">
                          <dt className="text-slate-500">{field.label}</dt>
                          <dd className="mt-0.5 text-slate-800 whitespace-pre-wrap break-words">{val}</dd>
                        </div>
                      );
                    })}
                    <div className="min-w-0 sm:col-span-2">
                      <dt className="text-slate-500">Project Language</dt>
                      <dd className="mt-1 rounded-md border border-slate-200 bg-white px-3 py-2 font-medium text-slate-900">
                        {projectLanguage === 'Gujarati' ? 'Gujarati (ગુજરાતી)' : 'English'}
                      </dd>
                    </div>
                    <div className="min-w-0 sm:col-span-2">
                      <dt className="text-slate-500">
                        Reference Files ({totalAttachmentCount})
                      </dt>
                      <dd className="mt-1 text-slate-700 break-all">
                        {totalAttachmentCount === 0
                          ? 'None attached'
                          : [
                              ...activeExistingAttachments.map((a) => a.original_filename),
                              ...attachments.map((f) => f.name),
                            ].join(', ')}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Estimated Fee Summary (No Payment Collected Upfront) */}
                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-800">
                      {isFreeService
                        ? 'Final Payable Total (Free — No Charges)'
                        : 'Service Fee (Collected Only After Eligibility Approval)'}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {isFreeService
                        ? 'Eligible Edit Document requests require zero payment and queue immediately.'
                        : 'No payment is taken now. Once the storefront owner approves you as eligible, payment will be requested.'}
                    </div>
                  </div>
                  <div className={`font-mono text-2xl font-bold tabular-nums shrink-0 ${isFreeService ? 'text-emerald-700' : 'text-slate-900'}`}>
                    {formatPriceDisplay(product.price_inr)}
                  </div>
                </div>

                {submitError && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                    {submitError}
                  </div>
                )}

                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setSubmitError('');
                      setStep('form');
                    }}
                    className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Back to Edit Requirements</span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleConfirmOrder}
                    className={`inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg px-6 py-3 text-center text-sm font-semibold text-white transition-colors disabled:opacity-50 ${
                      isFreeService
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    <span>
                      {submitting
                        ? 'Submitting Application...'
                        : !user
                          ? isFreeService
                            ? 'Sign In to Submit Free Edit'
                            : 'Sign In to Apply'
                          : isFreeService
                            ? 'Submit Free Edit Request (₹0)'
                            : editOrderId
                              ? 'Save Application Changes'
                              : 'Apply'}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
