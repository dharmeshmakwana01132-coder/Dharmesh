import { useState } from 'react';
import { ArrowRight, FileCheck2, KeyRound, MailCheck, X } from 'lucide-react';
import { TermsDocumentView } from '../components/TermsDocumentView';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { isAuthorizedAdminAccount } from '../shared/ownerPolicy';
import { saveStoredTermsAcceptance, TERMS_VERSION } from '../shared/termsContent';

interface AuthPagesProps {
  mode: 'login' | 'register' | 'forgot';
  redirectPath?: string;
  onNavigate: (path: string) => void;
}

export function AuthPages({ mode, redirectPath = '/dashboard', onNavigate }: AuthPagesProps) {
  const { login, register } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Forgot/Reset Password state
  const [resetRequested, setResetRequested] = useState(false);
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetInfoMsg, setResetInfoMsg] = useState('');
  const [previewResetCode, setPreviewResetCode] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const u = await login(email, password);
      if (isAuthorizedAdminAccount(u) && redirectPath === '/dashboard') {
        onNavigate('/admin');
      } else {
        onNavigate(redirectPath);
      }
    } catch (err: any) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!termsAccepted) {
      setError('You must read and accept the Project Market Terms & Conditions before creating an account.');
      return;
    }
    setSubmitting(true);
    try {
      await register({
        email,
        password,
        fullName,
        phone,
        organization,
        termsAccepted: true,
        termsVersion: TERMS_VERSION,
      });
      saveStoredTermsAcceptance();
      onNavigate(redirectPath);
    } catch (err: any) {
      setError(err.message || 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string; previewResetToken?: string }>(
        '/api/auth/forgot-password',
        { method: 'POST', body: { email } },
      );
    setResetRequested(true);
    setResetInfoMsg(res.message);
    if (res.previewResetToken) {
      setPreviewResetCode(res.previewResetToken);
      setResetToken(res.previewResetToken);
    } else {
      setPreviewResetCode('');
    }
  } catch (err: any) {
      setError(err.message || 'Unable to initiate password reset.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: { email, token: resetToken, newPassword },
      });
      setResetInfoMsg(res.message);
      setTimeout(() => onNavigate('/login'), 1200);
    } catch (err: any) {
      setError(err.message || 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-8 sm:py-14 sm:px-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-8">
        {mode === 'login' && (
          <>
            <h1 className="font-display text-2xl font-bold text-slate-900">Sign In to Project Market</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Access your custom PDF orders, tracking, and approved downloads.
            </p>
            <form onSubmit={handleLogin} className="mt-6 space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => onNavigate('/forgot-password')}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
              {error && (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <p className="mt-5 text-center text-xs text-slate-600">
              New customer?{' '}
              <button
                type="button"
                onClick={() => onNavigate(`/register?redirect=${encodeURIComponent(redirectPath)}`)}
                className="font-semibold text-blue-700 hover:text-blue-800"
              >
                Create an account
              </button>
            </p>
          </>
        )}

        {mode === 'register' && (
          <>
            <h1 className="font-display text-2xl font-bold text-slate-900">Create Customer Account</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Commission bespoke PDFs and manage revisions in one private workspace.
            </p>
            <form onSubmit={handleRegister} className="mt-6 space-y-4">
              <div>
                <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700">
                  Full Name
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700">
                    Phone (Optional)
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91..."
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reg-org" className="block text-xs font-medium text-slate-700">
                    University / Company
                  </label>
                  <input
                    id="reg-org"
                    type="text"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="reg-password" className="block text-xs font-medium text-slate-700">
                  Password (min 8 characters)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <label htmlFor="reg-terms" className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700">
                  <input
                    id="reg-terms"
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => {
                      setTermsAccepted(e.target.checked);
                      if (e.target.checked) setError('');
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-slate-900"
                  />
                  <span>
                    I have read, understood, and agreed to the{' '}
                    <strong className="text-slate-900">Project Market Terms &amp; Conditions</strong>{' '}
                    (including Accuracy Disclaimer, Academic Integrity, Manual Fulfilment, and No-Refund Policy).
                  </span>
                </label>
                <div className="mt-2 pl-6">
                  <button
                    type="button"
                    onClick={() => setShowTermsModal(true)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 underline underline-offset-2 hover:text-blue-800"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Read full Terms &amp; Conditions</span>
                  </button>
                </div>
              </div>
              {error && (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                <span>{submitting ? 'Creating Account...' : 'Create Account'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
            <p className="mt-5 text-center text-xs text-slate-600">
              Already registered?{' '}
              <button
                type="button"
                onClick={() => onNavigate(`/login?redirect=${encodeURIComponent(redirectPath)}`)}
                className="font-semibold text-blue-700 hover:text-blue-800"
              >
                Sign in
              </button>
            </p>
          </>
        )}

        {mode === 'forgot' && (
          <>
            <div className="flex items-center gap-2 text-blue-700">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
              <h1 className="font-display text-2xl font-bold text-slate-900">Reset Password</h1>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Generate a 30-minute reset code for your account and set a new password.
            </p>

            {!resetRequested ? (
              <form onSubmit={handleForgotSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="forgot-email" className="block text-xs font-medium text-slate-700">
                    Registered Email
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                {error && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? 'Generating...' : 'Request Reset Token'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleResetConfirm} className="mt-6 space-y-4">
                <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <p>{resetInfoMsg}</p>
                    {previewResetCode && (
                      <p className="mt-1 font-mono text-emerald-950 break-all">
                        Preview Reset Token: {previewResetCode}
                      </p>
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="reset-token" className="block text-xs font-medium text-slate-700">
                    Reset Token
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reset-new-pw" className="block text-xs font-medium text-slate-700">
                    New Password (min 8 characters)
                  </label>
                  <input
                    id="reset-new-pw"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                {error && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? 'Updating Password...' : 'Confirm Password Reset'}
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="mt-5 block w-full py-2 text-center text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Back to Sign In
            </button>
          </>
        )}
      </div>

      {showTermsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reg-terms-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
        >
          <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4">
              <div className="min-w-0">
                <h2 id="reg-terms-modal-title" className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Project Market — Terms &amp; Conditions
                </h2>
                <p className="text-xs text-slate-500">Custom PDFs. Made to order.</p>
              </div>
              <button
                type="button"
                aria-label="Close Terms & Conditions modal"
                onClick={() => setShowTermsModal(false)}
                className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto bg-slate-50 px-4 py-4 sm:px-5">
              <TermsDocumentView />
            </div>
            <div className="flex flex-col gap-2.5 border-t border-slate-200 bg-white px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p className="text-[11px] text-slate-500">
                If you do not agree, please do not use our services.
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowTermsModal(false)}
                  className="min-h-[42px] flex-1 sm:flex-none rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTermsAccepted(true);
                    setError('');
                    setShowTermsModal(false);
                  }}
                  className="min-h-[42px] flex-1 sm:flex-none rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                >
                  Accept &amp; Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
