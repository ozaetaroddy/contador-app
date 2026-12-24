import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import Layout from './components/Layout';
import { FullScreenLoading } from './components/ui';

import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import CompanySelect from './pages/CompanySelect';
import Dashboard from './pages/Dashboard';
import Invoices from './pages/Invoices';
import InvoiceForm from './pages/InvoiceForm';
import InvoiceDetail from './pages/InvoiceDetail';
import NotesList from './pages/NotesList';
import NoteForm from './pages/NoteForm';
import NoteDetail from './pages/NoteDetail';
import RemissionGuides from './pages/RemissionGuides';
import RemissionGuideForm from './pages/RemissionGuideForm';
import RemissionGuideDetail from './pages/RemissionGuideDetail';
import Retentions from './pages/Retentions';
import RetentionForm from './pages/RetentionForm';
import RetentionDetail from './pages/RetentionDetail';
import Contacts from './pages/Contacts';
import ContactDetail from './pages/ContactDetail';
import Products from './pages/Products';
import ChartOfAccounts from './pages/ChartOfAccounts';
import Journal from './pages/Journal';
import Bank from './pages/Bank';
import Reports from './pages/Reports';
import Certificate from './pages/Certificate';
import Settings from './pages/Settings';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function PublicOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <FullScreenLoading label="Verificando sesión…" />;
  if (user) return <Navigate to="/" replace />;
  return children;
}

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <FullScreenLoading label="Verificando sesión…" />;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function RequireCompany() {
  const { user, loading } = useAuth();
  const { activeCompany, companies, loading: companiesLoading } = useCompany();

  if (loading) return <FullScreenLoading label="Verificando sesión…" />;
  if (!user) return <Navigate to="/login" replace />;

  if (!activeCompany) {
    if (companiesLoading) return <FullScreenLoading label="Cargando empresas…" />;
    if (companies.length === 1) return <CompanyAutoSelect company={companies[0]} />;
    return <Navigate to="/empresas" replace />;
  }
  return <Layout />;
}

function CompanyAutoSelect({ company }) {
  const { selectCompany } = useCompany();
  useEffect(() => {
    selectCompany(company);
  }, [company, selectCompany]);
  return <FullScreenLoading label="Preparando empresa…" />;
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <CompanyProvider>
            <BrowserRouter>
              <ScrollToTop />
              <Routes>
                <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
                <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
                <Route path="/reset-password/:token" element={<ResetPassword />} />

                <Route path="/empresas" element={<RequireAuth><CompanySelect /></RequireAuth>} />

                <Route element={<RequireCompany />}>
                  <Route path="/" element={<Dashboard />} />

                  <Route path="/facturas" element={<Invoices type="sale" />} />
                  <Route path="/facturas/nueva" element={<InvoiceForm type="sale" />} />
                  <Route path="/facturas/:id" element={<InvoiceDetail type="sale" />} />
                  <Route path="/facturas/:id/editar" element={<InvoiceForm type="sale" />} />

                  <Route path="/compras" element={<Invoices type="purchase" />} />
                  <Route path="/compras/nueva" element={<InvoiceForm type="purchase" />} />
                  <Route path="/compras/:id" element={<InvoiceDetail type="purchase" />} />
                  <Route path="/compras/:id/editar" element={<InvoiceForm type="purchase" />} />

                  <Route path="/notas-credito" element={<NotesList kind="credit" />} />
                  <Route path="/notas-credito/nueva" element={<NoteForm kind="credit" />} />
                  <Route path="/notas-credito/:id" element={<NoteDetail kind="credit" />} />

                  <Route path="/notas-debito" element={<NotesList kind="debit" />} />
                  <Route path="/notas-debito/nueva" element={<NoteForm kind="debit" />} />
                  <Route path="/notas-debito/:id/editar" element={<NoteForm kind="debit" />} />
                  <Route path="/notas-debito/:id" element={<NoteDetail kind="debit" />} />

                  <Route path="/guias-remision" element={<RemissionGuides />} />
                  <Route path="/guias-remision/nueva" element={<RemissionGuideForm />} />
                  <Route path="/guias-remision/:id/editar" element={<RemissionGuideForm />} />
                  <Route path="/guias-remision/:id" element={<RemissionGuideDetail />} />

                  <Route path="/retenciones" element={<Retentions />} />
                  <Route path="/retenciones/nueva" element={<RetentionForm />} />
                  <Route path="/retenciones/:id/editar" element={<RetentionForm />} />
                  <Route path="/retenciones/:id" element={<RetentionDetail />} />

                  <Route path="/contactos" element={<Contacts />} />
                  <Route path="/contactos/:id" element={<ContactDetail />} />
                  <Route path="/productos" element={<Products />} />
                  <Route path="/plan-cuentas" element={<ChartOfAccounts />} />
                  <Route path="/asientos" element={<Journal />} />
                  <Route path="/bancos" element={<Bank />} />
                  <Route path="/reportes" element={<Reports />} />
                  <Route path="/configuracion" element={<Settings />} />
                  <Route path="/certificado" element={<Certificate />} />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </CompanyProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
