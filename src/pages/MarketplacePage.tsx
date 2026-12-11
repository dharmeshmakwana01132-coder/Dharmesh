import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Search } from 'lucide-react';
import { ServiceImage } from '../components/ServiceImage';
import { apiRequest } from '../lib/api';
import { formatINR } from '../shared/orderLogic';
import type { Category, Product } from '../types/marketplace';

interface MarketplacePageProps {
  onNavigate: (path: string) => void;
}

export function MarketplacePage({ onNavigate }: MarketplacePageProps) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ categories: Category[] }>('/api/catalog/categories')
      .then((res) => setCategories(res.categories))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (selectedCategory !== 'all') params.set('category', selectedCategory);
    if (searchQuery.trim()) params.set('q', searchQuery.trim());

    apiRequest<{ products: Product[] }>(`/api/catalog/products?${params.toString()}`)
      .then((res) => setProducts(res.products))
      .catch(() => setProducts([]))
      .finally(() => setLoading(false));
  }, [selectedCategory, searchQuery]);

  const activeCategoryObj = categories.find((c) => c.slug === selectedCategory);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:py-12 sm:px-6 lg:px-8">
      <div className="border-b border-slate-200 pb-6 sm:pb-8">
        <p className="text-xs font-semibold tracking-wider text-blue-700 uppercase">
          Service Catalog
        </p>
        <h1 className="mt-2 font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900">
          Custom PDF Marketplace
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">
          Academic Project Report ordering and free Edit Document requests (for customers who paid for and received an Academic Project Report) are currently open. Other categories are temporarily under maintenance.
        </p>

        {/* Filter & Search Bar */}
        <div className="mt-6 sm:mt-7 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 overflow-x-auto sm:flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`min-h-[40px] shrink-0 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedCategory === 'all'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Services
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.slug)}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedCategory === cat.slug
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{cat.name}</span>
                {cat.is_under_maintenance ? (
                  <span className="text-[10px] font-normal text-amber-700">(Maintenance)</span>
                ) : cat.slug === 'edit-document' ? (
                  <span className="text-[10px] font-semibold text-emerald-700">(Free)</span>
                ) : null}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="catalog-search" className="sr-only">
              Search services
            </label>
            <input
              id="catalog-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search reports, edits, papers..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        {activeCategoryObj?.is_under_maintenance ? (
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold text-amber-950">
                {activeCategoryObj.name} is Currently Under Maintenance
              </p>
              <p className="mt-1 text-amber-800">
                New orders for this category are temporarily paused. Academic Project Reports and free Edit Document requests remain open.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="mt-12 rounded-xl border border-slate-200 bg-white p-12 text-center">
          <p className="text-base font-medium text-slate-900">No services match your current filter.</p>
          <p className="mt-1 text-sm text-slate-600">
            Clear your search query or switch back to all categories.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('all');
              setSearchQuery('');
            }}
            className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => {
            const isMaintenance = Boolean(product.category_under_maintenance);
            const isFree = product.price_inr === 0;
            return (
              <article
                key={product.id}
                className={`flex min-w-0 flex-col overflow-hidden rounded-xl border bg-white transition-all duration-200 ${
                  isMaintenance
                    ? 'border-slate-200 opacity-75'
                    : 'border-slate-200 hover:-translate-y-0.5 hover:border-slate-400 hover:shadow-sm'
                }`}
              >
                <div className="min-h-[220px] sm:min-h-[245px] sm:aspect-[4/3] w-full overflow-hidden border-b border-slate-200 bg-slate-100">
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
                      <span className="tabular-nums">{product.turnaround_days} days</span>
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
                  <h2 className="mt-2 font-display text-lg font-semibold text-slate-900">
                    {product.title}
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-700">{product.subtitle}</p>
                  <p className="mt-2 flex-1 text-xs leading-relaxed text-slate-500">
                    {product.description}
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                    <div>
                      <span className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
                        {isFree ? 'Free (₹0)' : formatINR(product.price_inr)}
                      </span>
                      {!isFree && <span className="ml-1.5 text-xs text-slate-500">INR</span>}
                    </div>
                    {isMaintenance ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap"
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
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap ${
                          isFree
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-slate-900 hover:bg-slate-800'
                        }`}
                      >
                        <span>{isFree ? 'Request Free Edit' : 'Configure Order'}</span>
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
    </div>
  );
}
