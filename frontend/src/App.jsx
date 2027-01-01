import React, { useEffect, useLayoutEffect } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import { SessionTransitionProvider } from './components/SessionTransition';
import AmbientBackdrop from './components/AmbientBackdrop';
import Layout from './components/Layout';
import { FullScreenLoading } from './components/ui';
import {
  Landing, Register, Legal,
  Login, ForgotPassword, ResetPassword, CompanySelect, Dashboard, Invoices,
  InvoiceForm, InvoiceDetail, NotesList, NoteForm, NoteDetail, RemissionGuides,
  RemissionGuideForm, RemissionGuideDetail, Retentions, RetentionForm, RetentionDetail,
  Contacts, ContactDetail, Products, ChartOfAccounts, Journal, Bank, TaxCalendar,
  FixedAssets, Reports, Certificate, Settings, ImportCenter, AdminData,
} from './routes';

function ScrollToTop() {
  const { pathname } = useLocation();
  // Se ejecuta antes de pintar para que la nueva captura de la transición
  // de vista ya esté en la parte superior de la página.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

// La raíz muestra la landing pública a visitantes anónimos y el panel a usuarios
// autenticados. Así el dominio principal sirve para vender sin romper la app.
function HomeGate() {
  const { user, loading } = useAuth();
  if (loading) return <FullScreenLoading label="Verificando sesión…" />;
  if (!user) return <Landing />;
  return <Outlet />;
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
  const { activeCompany, companies, companiesLoaded } = useCompany();

  if (loading) return <FullScreenLoading label="Verificando sesión…" />;
  if (!user) return <Navigate to="/login" replace />;

  if (!companiesLoaded) return <FullScreenLoading label="Cargando empresas…" />;

  if (!activeCompany) {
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
            <SessionTransitionProvider>
              <AmbientBackdrop />
              <BrowserRouter>
                <ScrollToTop />
                <Routes>
                  <Route path="/" element={<HomeGate />}>
                    <Route element={<RequireCompany />}>
                      <Route index element={<Dashboard />} />
                    </Route>
                  </Route>
                  <Route path="/inicio" element={<Landing />} />
                  <Route path="/registro" element={<PublicOnly><Register /></PublicOnly>} />
                  <Route path="/terminos" element={<Legal kind="terms" />} />
                  <Route path="/privacidad" element={<Legal kind="privacy" />} />
                  <Route path="/cookies" element={<Legal kind="cookies" />} />
                  <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
                  <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
                  <Route path="/reset-password/:token" element={<ResetPassword />} />

                  <Route path="/empresas" element={<RequireAuth><CompanySelect /></RequireAuth>} />
                  <Route path="/admin/datos" element={<RequireAuth><AdminData /></RequireAuth>} />

                  <Route element={<RequireCompany />}>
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
                    <Route path="/calendario-tributario" element={<TaxCalendar />} />
                    <Route path="/activos-fijos" element={<FixedAssets />} />
                    <Route path="/importar" element={<ImportCenter />} />
                    <Route path="/reportes" element={<Reports />} />
                    <Route path="/configuracion" element={<Settings />} />
                    <Route path="/certificado" element={<Certificate />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </SessionTransitionProvider>
          </CompanyProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
