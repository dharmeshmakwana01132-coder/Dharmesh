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
      <div className="border-b border-slate-800/80 pb-6 sm:pb-8">
        <p className="text-xs font-medium tracking-wider text-indigo-300 uppercase">
          Service Catalog
        </p>
        <h1 className="mt-2 font-display text-2xl sm:text-4xl font-bold tracking-tight text-white">
          Custom PDF Marketplace
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Academic Project Report ordering and free Edit Document requests (for customers who paid for and received an Academic Project Report) are currently open. Other categories are temporarily under maintenance.
        </p>

        {/* Filter & Search Bar */}
        <div className="mt-6 sm:mt-7 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1.5 overflow-x-auto sm:flex-wrap rounded-lg border border-slate-800 bg-[#0B1022] p-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`min-h-[40px] shrink-0 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedCategory === 'all'
                  ? 'bg-indigo-500 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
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
                    ? 'bg-indigo-500 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                <span>{cat.name}</span>
                {cat.is_under_maintenance ? (
                  <span className="text-[10px] font-normal text-amber-300">(Maintenance)</span>
                ) : cat.slug === 'edit-document' ? (
                  <span className="text-[10px] font-semibold text-emerald-300">(Free)</span>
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
              className="w-full rounded-lg border border-slate-800 bg-[#0B1022] py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
            />
          </div>
        </div>

        {activeCategoryObj?.is_under_maintenance ? (
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div>
              <p className="font-semibold text-white">
                {activeCategoryObj.name} is Currently Under Maintenance
              </p>
              <p className="mt-1 text-amber-100/80">
                New orders for this category are temporarily paused. Academic Project Reports and free Edit Document requests remain open.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-96 animate-pulse rounded-xl border border-slate-800 bg-[#0B1022]" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="mt-12 rounded-xl border border-slate-800 bg-[#0B1022] p-12 text-center">
          <p className="text-base font-medium text-white">No services match your current filter.</p>
          <p className="mt-1 text-sm text-slate-400">
            Clear your search query or switch back to all categories.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('all');
              setSearchQuery('');
            }}
            className="mt-4 rounded-lg border border-slate-700 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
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
                className={`flex min-w-0 flex-col overflow-hidden rounded-xl border bg-[#0B1022] transition-transform duration-200 ${
                  isMaintenance
                    ? 'border-slate-800/70 opacity-85'
                    : 'border-slate-800/90 hover:-translate-y-0.5 hover:border-indigo-500/40'
                }`}
              >
                <div className="min-h-[220px] sm:min-h-[245px] sm:aspect-[4/3] w-full overflow-hidden bg-[#101730]">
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
                    className={`h-full w-full ${isMaintenance ? 'opacity-80' : ''}`}
                  />
                </div>
                <div className="flex flex-1 flex-col p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{product.category_name}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{product.turnaround_days} days</span>
                    </div>
                    {isMaintenance ? (
                      <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                        Under Maintenance
                      </span>
                    ) : isFree ? (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        Free · No Charges
                      </span>
                    ) : (
                      <span className="rounded border border-indigo-500/40 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-200">
                        Available
                      </span>
                    )}
                  </div>
                  <h2 className="mt-2 font-display text-lg font-semibold text-white">
                    {product.title}
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-300">{product.subtitle}</p>
                  <p className="mt-2 flex-1 text-xs leading-relaxed text-slate-400">
                    {product.description}
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
                    <div>
                      <span className="font-mono text-xl font-semibold text-white tabular-nums">
                        {isFree ? 'Free (₹0)' : formatINR(product.price_inr)}
                      </span>
                      {!isFree && <span className="ml-1.5 text-xs text-slate-500">INR</span>}
                    </div>
                    {isMaintenance ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-200 cursor-not-allowed whitespace-nowrap"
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
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white hover:opacity-95 transition-opacity whitespace-nowrap ${
                          isFree
                            ? 'bg-emerald-600 hover:bg-emerald-500'
                            : 'bg-gradient-to-r from-indigo-500 to-violet-500'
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
