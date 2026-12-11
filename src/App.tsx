import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { TermsGateModal } from './components/TermsGateModal';
import { AuthProvider } from './context/AuthContext';
import { FirebaseProvider } from './context/FirebaseContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AuthPages } from './pages/AuthPages';
import { CheckoutPage } from './pages/CheckoutPage';
import { CustomerDashboardPage } from './pages/CustomerDashboardPage';
import { HomePage } from './pages/HomePage';
import { MarketplacePage } from './pages/MarketplacePage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { TermsPage } from './pages/TermsPage';
import { TrackOrderPage } from './pages/TrackOrderPage';
import { readStoredTermsAcceptance, saveStoredTermsAcceptance } from './shared/termsContent';

function parseLocation() {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function AppRouter() {
  const [loc, setLoc] = useState(parseLocation);
  const [termsAccepted, setTermsAccepted] = useState<boolean>(() => readStoredTermsAcceptance());

  useEffect(() => {
    const onPop = () => setLoc(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path === window.location.pathname + window.location.search) return;
    window.history.pushState({}, '', path);
    setLoc(parseLocation());
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const queryParams = new URLSearchParams(loc.search);
  const redirectParam = queryParams.get('redirect') || '/dashboard';
  const editOrderIdParam = Number(queryParams.get('editOrderId') || 0);
  const path = loc.pathname;

  const renderPage = () => {
    if (path === '/' || path === '') {
      return <HomePage onNavigate={navigate} />;
    }
    if (path === '/marketplace') {
      return <MarketplacePage onNavigate={navigate} />;
    }
    if (path.startsWith('/services/')) {
      const slug = decodeURIComponent(path.replace('/services/', ''));
      return (
        <ProductDetailPage
          slug={slug}
          editOrderId={Number.isInteger(editOrderIdParam) && editOrderIdParam > 0 ? editOrderIdParam : undefined}
          onNavigate={navigate}
        />
      );
    }
    if (path.startsWith('/checkout/')) {
      const orderId = Number(path.replace('/checkout/', ''));
      return <CheckoutPage orderId={orderId} onNavigate={navigate} />;
    }
    if (path === '/track') {
      const initialTrackQuery =
        queryParams.get('email') || queryParams.get('query') || queryParams.get('order') || '';
      return <TrackOrderPage initialOrderNumber={initialTrackQuery} onNavigate={navigate} />;
    }
    if (path.startsWith('/track/')) {
      const orderNumber = decodeURIComponent(path.replace('/track/', ''));
      return <TrackOrderPage initialOrderNumber={orderNumber} onNavigate={navigate} />;
    }
    if (path === '/login') {
      return <AuthPages mode="login" redirectPath={redirectParam} onNavigate={navigate} />;
    }
    if (path === '/register') {
      return <AuthPages mode="register" redirectPath={redirectParam} onNavigate={navigate} />;
    }
    if (path === '/forgot-password') {
      return <AuthPages mode="forgot" onNavigate={navigate} />;
    }
    if (path === '/dashboard') {
      return <CustomerDashboardPage initialTab="orders" onNavigate={navigate} />;
    }
    if (path === '/info') {
      return <CustomerDashboardPage initialTab="info" onNavigate={navigate} />;
    }
    if (path === '/support') {
      return <CustomerDashboardPage initialTab="support" onNavigate={navigate} />;
    }
    if (path === '/admin') {
      return <AdminDashboardPage onNavigate={navigate} />;
    }
    if (path === '/terms') {
      return (
        <TermsPage
          onAccepted={() => setTermsAccepted(true)}
          onNavigate={navigate}
        />
      );
    }
    return <HomePage onNavigate={navigate} />;
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-slate-50 text-slate-900">
      <Navbar currentPath={path} onNavigate={navigate} />
      <main className="min-w-0 flex-1">{renderPage()}</main>
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-8 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-display font-semibold text-slate-900">Project Market</span>
            <span className="text-slate-300">·</span>
            <span>Custom PDFs. Made to order.</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href="/marketplace"
              onClick={(e) => {
                e.preventDefault();
                navigate('/marketplace');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Marketplace
            </a>
            <a
              href="/info"
              onClick={(e) => {
                e.preventDefault();
                navigate('/info');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Info
            </a>
            <a
              href="/track"
              onClick={(e) => {
                e.preventDefault();
                navigate('/track');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Track Order
            </a>
            <a
              href="/support"
              onClick={(e) => {
                e.preventDefault();
                navigate('/support');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Support
            </a>
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                navigate('/terms');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Terms &amp; Conditions
            </a>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault();
                navigate('/admin');
              }}
              className="py-1 hover:text-slate-900 transition-colors"
            >
              Owner Console
            </a>
          </div>
        </div>
      </footer>
      {!termsAccepted && path !== '/terms' && path !== '/admin' && (
        <TermsGateModal
          onAccept={() => {
            saveStoredTermsAcceptance();
            setTermsAccepted(true);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
