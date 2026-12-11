import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, FileCheck2, Lock, PenTool, ShieldCheck } from 'lucide-react';
import { ServiceImage } from '../components/ServiceImage';
import { apiRequest } from '../lib/api';
import { formatINR } from '../shared/orderLogic';
import type { Product } from '../types/marketplace';

interface HomePageProps {
  onNavigate: (path: string) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ products: Product[] }>('/api/catalog/products')
      .then((res) => setProducts(res.products))
      .catch(() => setProducts([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="bg-slate-50 text-slate-900">
      {/* Section 1: Hero Split Showcase */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="grid items-stretch gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="flex min-w-0 flex-col justify-center lg:col-span-6">
              <p className="text-xs font-semibold tracking-wider text-blue-700 uppercase">
                Project Market · Manual PDF Fulfilment Studio
              </p>
              <h1 className="mt-3 sm:mt-4 font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08] [text-wrap:balance]">
                Custom PDFs. Made to order.
              </h1>
              <p className="mt-4 sm:mt-5 max-w-xl text-sm sm:text-lg leading-relaxed text-slate-600">
                Commission bespoke academic project reports, journal-formatted research papers, executive resumes, and custom technical PDFs—each drafted, formatted, and approved manually by our studio team before delivery.
              </p>

              <div className="mt-6 sm:mt-8 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 sm:gap-4">
                <a
                  href="/marketplace"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/marketplace');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-6 py-3 text-sm font-semibold text-white shadow-xs hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <span>Browse Services</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="/track"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/track');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-medium text-slate-700 hover:border-slate-400 hover:text-slate-900 transition-colors whitespace-nowrap"
                >
                  <span>Track Existing Order</span>
                </a>
              </div>

              <div className="mt-8 sm:mt-10 grid grid-cols-1 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-3 sm:gap-6 sm:pt-6">
                <div>
                  <div className="font-mono text-base sm:text-lg font-semibold text-slate-900 tabular-nums">100%</div>
                  <div className="mt-0.5 sm:mt-1 text-xs text-slate-500">Manual Specialist Craft</div>
                </div>
                <div>
                  <div className="font-mono text-base sm:text-lg font-semibold text-slate-900 tabular-nums">Razorpay &amp; UPI</div>
                  <div className="mt-0.5 sm:mt-1 text-xs text-slate-500">Cards, NetBanking &amp; Any UPI App</div>
                </div>
                <div>
                  <div className="font-mono text-base sm:text-lg font-semibold text-slate-900 tabular-nums">Free Edits</div>
                  <div className="mt-0.5 sm:mt-1 text-xs text-slate-500">₹0 Edits for Received Reports</div>
                </div>
              </div>
            </div>

            <div className="min-w-0 lg:col-span-6">
              <div className="h-full min-h-[240px] sm:min-h-[300px] overflow-hidden rounded-xl border border-slate-200 bg-slate-900 shadow-sm">
                <ServiceImage
                  variant="hero"
                  title="Project Market Studio"
                  alt="Project Market manual PDF typesetting studio workflow"
                  className="h-full w-full"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Featured Services Collection */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Bespoke PDF Services
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Academic Project Reports and free Edit Document requests (for delivered Academic Project Reports) are open now. Other categories are temporarily under maintenance.
            </p>
          </div>
          <a
            href="/marketplace"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/marketplace');
            }}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
          >
            <span>View full catalog</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>

        {loading ? (
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : (
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => {
              const isMaintenance = Boolean(product.category_under_maintenance);
              const isFree = product.price_inr === 0;
              return (
                <article
                  key={product.id}
                  className={`group flex min-w-0 flex-col overflow-hidden rounded-xl border bg-white transition-all duration-200 ${
                    isMaintenance
                      ? 'border-slate-200 opacity-75'
                      : 'border-slate-200 hover:-translate-y-0.5 hover:border-slate-400 hover:shadow-sm'
                  }`}
                >
                  <div className="relative min-h-[220px] sm:min-h-[245px] sm:aspect-[4/3] w-full overflow-hidden border-b border-slate-200 bg-slate-100">
                    <ServiceImage
                      slug={product.slug}
                      title={product.title}
                      categoryName={product.category_name}
                      subtitle={product.subtitle}
                      turnaroundDays={product.turnaround_days}
                      priceInr={product.price_inr}
                      isUnderMaintenance={isMaintenance}
                      variant="card"
                      alt={product.title}
                      className="h-full w-full"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{product.category_name}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="tabular-nums">{product.turnaround_days} days turnaround</span>
                      </div>
                      {isMaintenance ? (
                        <span className="text-[11px] font-semibold text-amber-700">
                          Under Maintenance
                        </span>
                      ) : isFree ? (
                        <span className="text-[11px] font-semibold text-emerald-700">
                          Free · No Charges
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-blue-700">
                          Available
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 font-display text-lg font-semibold text-slate-900">
                      {product.title}
                    </h3>
                    <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-600">
                      {product.subtitle}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                      <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                        {isFree ? 'Free (₹0)' : formatINR(product.price_inr)}
                      </span>
                      {isMaintenance ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap"
                        >
                          <span>Under Maintenance</span>
                        </button>
                      ) : (
                        <a
                          href={`/services/${product.slug}`}
                          onClick={(e) => {
                            e.preventDefault();
                            onNavigate(`/services/${product.slug}`);
                          }}
                          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap ${
                            isFree
                              ? 'bg-emerald-600 hover:bg-emerald-700'
                              : 'bg-slate-900 hover:bg-slate-800'
                          }`}
                        >
                          <span>{isFree ? 'Request Free Edit' : 'Order Service'}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Manual Fulfilment Workflow */}
      <section className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              How Manual Fulfilment Works
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              No automated template dumps. Every order moves through a verified human authoring and owner-approval pipeline.
            </p>
          </div>

          <div className="mt-8 sm:mt-10 grid gap-5 sm:gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                num: '01. Brief & Pay',
                title: 'Requirements & INR Checkout',
                desc: 'Submit your custom specifications, attach reference files, and complete payment via Razorpay or any UPI app once eligible.',
                icon: ShieldCheck,
              },
              {
                num: '02. Manual Creation',
                title: 'Specialist Preparation',
                desc: 'Our team reviews your brief and manually drafts, diagrams, and typesets your PDF document.',
                icon: PenTool,
              },
              {
                num: '03. Quality Gate',
                title: 'Administrator Approval',
                desc: 'The storefront owner previews the uploaded PDF version and explicitly approves it before release.',
                icon: FileCheck2,
              },
              {
                num: '04. Secure Delivery',
                title: 'Authenticated Download',
                desc: 'Download your approved PDF from your private dashboard or request tracked revisions if needed.',
                icon: Lock,
              },
            ].map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.num}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-5"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-blue-700">
                    <span>{step.num}</span>
                    <Icon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  </div>
                  <h3 className="mt-3 font-display text-base font-semibold text-slate-900">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-8 sm:mt-10 flex flex-col items-stretch justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-5 sm:p-6 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Private Storage &amp; Revision Versioning Built In
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Reference documents and deliverables never expose public file URLs. Access is strictly verified per order.
                </p>
              </div>
            </div>
            <a
              href="/marketplace"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/marketplace');
              }}
              className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Start Your Order</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
