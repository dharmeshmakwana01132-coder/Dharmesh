import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, ensureCsrfToken, setAuthToken } from '../lib/api';

export interface AuthUser {
  id: number;
  email: string;
  role: 'customer' | 'admin';
  isOwner?: boolean;
  full_name: string;
  terms_accepted?: number;
  terms_accepted_at?: string | null;
  terms_version?: string;
}

export interface CustomerProfile {
  user_id: number;
  phone: string;
  organization: string;
  academic_level: string;
  preferred_citation_style: string;
  billing_state: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  profile: CustomerProfile | null;
  adminNeedsSetup: boolean;
  loading: boolean;
  refreshAuth: () => Promise<void>;
  login: (email: string, password: string, options?: { ownerOnly?: boolean }) => Promise<AuthUser>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    organization?: string;
    termsAccepted: boolean;
    termsVersion?: string;
  }) => Promise<AuthUser>;
  bootstrapAdmin: (payload: { email: string; fullName: string; password: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [adminNeedsSetup, setAdminNeedsSetup] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshAuth = useCallback(async () => {
    try {
      await ensureCsrfToken();
      const data = await apiRequest<{
        user: AuthUser | null;
        profile: CustomerProfile | null;
        adminNeedsSetup: boolean;
      }>('/api/auth/me');
      setUser(data.user);
      setProfile(data.profile);
      setAdminNeedsSetup(Boolean(data.adminNeedsSetup));
    } catch {
      setUser(null);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(
    async (email: string, password: string, options?: { ownerOnly?: boolean }) => {
      const data = await apiRequest<{ user: AuthUser; profile: CustomerProfile | null; token: string }>(
        '/api/auth/login',
        { method: 'POST', body: { email, password, ownerOnly: Boolean(options?.ownerOnly) } },
      );
      setAuthToken(data.token);
      setUser(data.user);
      setProfile(data.profile);
      return data.user;
    },
    [],
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      fullName: string;
      phone?: string;
      organization?: string;
      termsAccepted: boolean;
      termsVersion?: string;
    }) => {
      const data = await apiRequest<{ user: AuthUser; profile: CustomerProfile | null; token: string }>(
        '/api/auth/register',
        { method: 'POST', body: payload },
      );
      setAuthToken(data.token);
      setUser(data.user);
      setProfile(data.profile);
      return data.user;
    },
    [],
  );

  const bootstrapAdmin = useCallback(
    async (payload: { email: string; fullName: string; password: string }) => {
      const data = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/admin-bootstrap', {
        method: 'POST',
        body: payload,
      });
      setAuthToken(data.token);
      setUser(data.user);
      setProfile(null);
      setAdminNeedsSetup(false);
      return data.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
      setUser(null);
      setProfile(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        adminNeedsSetup,
        loading,
        refreshAuth,
        login,
        register,
        bootstrapAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
