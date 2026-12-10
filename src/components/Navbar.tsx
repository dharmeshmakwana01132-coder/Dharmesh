import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isAuthorizedAdminAccount } from '../shared/ownerPolicy';

interface NavbarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function Navbar({ currentPath, onNavigate }: NavbarProps) {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLink = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigate(path);
  };

  const navItems = [
    { label: 'Marketplace', path: '/marketplace' },
    { label: 'Info', path: '/info' },
    { label: 'Track Order', path: '/track' },
    { label: 'Support', path: '/support' },
    { label: 'Dashboard', path: '/dashboard' },
    { label: 'Admin', path: '/admin' },
  ];

  const isOwner = isAuthorizedAdminAccount(user);
  const primaryActionPath = user ? (isOwner ? '/admin' : '/dashboard') : '/login';
  const primaryActionLabel = user ? (isOwner ? 'Owner Console' : 'My Account') : 'Sign In';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#060914]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:gap-8 sm:px-6 sm:py-3.5 lg:px-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="/"
          onClick={(e) => handleLink(e, '/')}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-indigo-200 transition-colors"
        >
          Project Market
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
          {navItems.map((item) => {
            const active =
              currentPath === item.path ||
              (item.path === '/marketplace' && currentPath.startsWith('/services/'));
            return (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => handleLink(e, item.path)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b ${
                  active
                    ? 'text-white border-indigo-400'
                    : 'text-slate-300 border-transparent hover:text-white hover:border-slate-600'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action + Mobile Menu Trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={primaryActionPath}
            onClick={(e) => handleLink(e, primaryActionPath)}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
          >
            {primaryActionLabel}
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="inline-flex md:hidden items-center justify-center rounded-lg border border-slate-800 p-2 text-slate-300 hover:bg-slate-900 hover:text-white min-h-[44px] min-w-[44px]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-slate-800 bg-[#0A0F24] px-4 py-3 space-y-1.5">
          {navItems.map((item) => (
            <a
              key={item.path}
              href={item.path}
              onClick={(e) => handleLink(e, item.path)}
              className={`flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-medium ${
                currentPath === item.path
                  ? 'bg-indigo-500/15 text-white'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              {item.label}
            </a>
          ))}
          <a
            href={primaryActionPath}
            onClick={(e) => handleLink(e, primaryActionPath)}
            className="mt-2 flex min-h-[44px] items-center justify-center rounded-lg bg-gradient-to-r from-indigo-500 via-violet-500 to-fuchsia-500 px-4 py-2.5 text-center text-sm font-semibold text-white"
          >
            {primaryActionLabel}
          </a>
        </div>
      )}
    </header>
  );
}
