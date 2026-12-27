import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api, { session } from '../api/client';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

const CompanyContext = createContext(null);

const resolveRole = (company, user) => {
  if (!company || !user) return null;
  const uid = user.id || user._id;
  const ownerId = company.owner?._id || company.owner;
  if (ownerId && String(ownerId) === String(uid)) return 'owner';
  const member = (company.members || []).find((m) => {
    const memberId = m.user?._id || m.user;
    return String(memberId) === String(uid) && m.active !== false;
  });
  return member?.role || null;
};

export function CompanyProvider({ children }) {
  const { user, logout, loading: authLoading } = useAuth();
  const toast = useToast();
  const [companies, setCompanies] = useState([]);
  const [activeCompany, setActiveCompany] = useState(() => session.getCompany());
  const [loading, setLoading] = useState(false);
  // Indica si ya se consultaron las empresas del usuario actual. Evita que
  // RequireCompany redirija a /empresas antes de restaurar la empresa activa.
  const [companiesLoaded, setCompaniesLoaded] = useState(false);
  // Solo recargar empresas cuando cambia la identidad del usuario. Cambios de
  // perfil/preferencias crean un objeto `user` nuevo pero no deben desmontar
  // la página activa ni perder su estado (pestaña, borradores, etc.).
  const userId = user?.id || user?._id || null;

  const refreshCompanies = useCallback(async () => {
    if (!userId) {
      setCompanies([]);
      return [];
    }
    setLoading(true);
    try {
      const { data } = await api.get('/companies');
      const list = Array.isArray(data) ? data : [];
      setCompanies(list);
      const stored = session.getCompany();
      if (stored?._id) {
        const match = list.find((c) => c._id === stored._id);
        if (match) {
          session.setCompany(match);
          setActiveCompany(match);
        } else {
          session.setCompany(null);
          setActiveCompany(null);
        }
      }
      return list;
    } catch (error) {
      if (error?.response?.status !== 401) {
        console.warn('[companies] No se pudieron cargar las empresas:', error?.message);
      }
      return [];
    } finally {
      setLoading(false);
      setCompaniesLoaded(true);
    }
  }, [userId]);

  useEffect(() => {
    if (authLoading) return;
    if (userId) {
      setCompaniesLoaded(false);
      refreshCompanies();
    } else {
      setCompanies([]);
      setActiveCompany(null);
      setCompaniesLoaded(false);
    }
  }, [userId, authLoading, refreshCompanies]);

  useEffect(() => {
    const onCleared = () => {
      setActiveCompany(null);
    };
    window.addEventListener('company:cleared', onCleared);
    return () => window.removeEventListener('company:cleared', onCleared);
  }, []);

  const selectCompany = useCallback((company) => {
    session.setCompany(company);
    setActiveCompany(company);
    return company;
  }, []);

  const createCompany = useCallback(async (payload) => {
    const { data } = await api.post('/companies', payload);
    setCompanies((prev) => [data, ...prev]);
    return data;
  }, []);

  const updateCompanyLocal = useCallback((company) => {
    if (!company?._id) return;
    setCompanies((prev) => prev.map((c) => (c._id === company._id ? { ...c, ...company } : c)));
    setActiveCompany((prev) => {
      if (prev?._id === company._id) {
        const next = { ...prev, ...company };
        session.setCompany(next);
        return next;
      }
      return prev;
    });
  }, []);

  const refreshActiveCompany = useCallback(async () => {
    const current = session.getCompany();
    if (!current?._id) return null;
    try {
      const { data } = await api.get(`/companies/${current._id}`);
      updateCompanyLocal(data);
      return data;
    } catch {
      return null;
    }
  }, [updateCompanyLocal]);

  const removeCompany = useCallback(
    async (company) => {
      await api.delete(`/companies/${company._id}`);
      setCompanies((prev) => prev.filter((c) => c._id !== company._id));
      if (activeCompany?._id === company._id) {
        session.setCompany(null);
        setActiveCompany(null);
      }
      toast.success('Empresa eliminada');
    },
    [activeCompany, toast]
  );

  const companyRole = useMemo(
    () => resolveRole(activeCompany, user),
    [activeCompany, user]
  );

  const value = useMemo(
    () => ({
      companies,
      loading,
      companiesLoaded,
      activeCompany,
      companyRole,
      isOwner: companyRole === 'owner',
      canManage: companyRole === 'owner' || companyRole === 'admin',
      canWrite: ['owner', 'admin', 'accountant'].includes(companyRole),
      refreshCompanies,
      selectCompany,
      createCompany,
      updateCompanyLocal,
      refreshActiveCompany,
      removeCompany,
      setActiveCompany: selectCompany,
    }),
    [
      companies,
      loading,
      companiesLoaded,
      activeCompany,
      companyRole,
      refreshCompanies,
      selectCompany,
      createCompany,
      updateCompanyLocal,
      refreshActiveCompany,
      removeCompany,
    ]
  );

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export const useCompany = () => {
  const ctx = useContext(CompanyContext);
  if (!ctx) throw new Error('useCompany debe usarse dentro de CompanyProvider');
  return ctx;
};
