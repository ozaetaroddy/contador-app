import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api, { session, errorMessage } from '../api/client';
import { useToast } from './ToastContext';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  useEffect(() => {
    let alive = true;
    const bootstrap = async () => {
      if (!session.getToken()) {
        setLoading(false);
        return;
      }
      try {
        const { data } = await api.get('/auth/me');
        if (alive) setUser(data);
      } catch {
        session.clear();
        if (alive) setUser(null);
      } finally {
        if (alive) setLoading(false);
      }
    };
    bootstrap();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onExpired = () => {
      setUser((prev) => {
        if (prev) toast.info('Tu sesión expiró. Inicia sesión nuevamente.');
        return null;
      });
    };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [toast]);

  const login = useCallback(async (email, password, options = {}) => {
    try {
      const { data } = await api.post('/auth/login', {
        email: String(email).trim().toLowerCase(),
        password,
      });
      session.setToken(data.token);
      if (!options.deferUser) setUser(data.user);
      return { ok: true, companies: data.companies || [], user: data.user };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }, []);

  const logout = useCallback(() => {
    session.clear();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const { data } = await api.get('/auth/me');
      setUser(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const updateUserLocal = useCallback((patch) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, logout, refreshUser, updateUserLocal, setUser }),
    [user, loading, login, logout, refreshUser, updateUserLocal]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
};
