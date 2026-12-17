import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { downloadAuthenticatedFile } from '../utils/download';
import type { AuthUser, IntegrationStatus } from '../types/hotel';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  integrationStatus: IntegrationStatus | null;
  apiFetch: <T = any>(url: string, init?: RequestInit) => Promise<T>;
  downloadFile: (url: string, fallbackFilename: string) => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
  setAuthSession: (user: AuthUser | null, token?: string | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const tokenRef = React.useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus | null>(null);

  const apiFetch = useCallback(async <T = any,>(url: string, init: RequestInit = {}): Promise<T> => {
    const activeToken = tokenRef.current;
    const headers = new Headers(init.headers || {});
    headers.set('X-Requested-With', 'BlissfulAbodesClient');
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const resp = await fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data?.error || `Request failed (${resp.status})`) as Error & {
        status?: number;
        code?: string;
        data?: any;
      };
      err.status = resp.status;
      err.code = data?.code;
      err.data = data;
      throw err;
    }
    return data as T;
  }, []);

  const downloadFile = useCallback(async (url: string, fallbackFilename: string) => {
    await downloadAuthenticatedFile(url, fallbackFilename, tokenRef.current);
  }, []);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const activeToken = tokenRef.current;
      const [meRes, statusRes] = await Promise.all([
        fetch('/api/auth/me', {
          headers: {
            'X-Requested-With': 'BlissfulAbodesClient',
            ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
          },
          credentials: 'include',
        }),
        fetch('/api/rooms/status'),
      ]);
      if (meRes.ok) {
        const meData = await meRes.json();
        setUser(meData.user || null);
        if (statusRes.ok) {
          setIntegrationStatus(await statusRes.json());
        }
        return meData.user || null;
      }
      setUser(null);
      return null;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const setAuthSession = useCallback((nextUser: AuthUser | null, nextToken?: string | null) => {
    if (nextToken !== undefined) {
      tokenRef.current = nextToken;
    }
    setUser(nextUser);
  }, []);

  const logout = useCallback(async () => {
    const activeToken = tokenRef.current;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          'X-Requested-With': 'BlissfulAbodesClient',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        credentials: 'include',
      });
    } finally {
      tokenRef.current = null;
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, loading, integrationStatus, apiFetch, downloadFile, refreshUser, setAuthSession, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
