import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import Layout from './components/Layout';
import { FullScreenLoading } from './components/ui';

// Carga diferida por ruta: cada pantalla se descarga solo cuando se visita,
// reduciendo el tiempo de carga inicial y el peso del bundle principal.
const Login = lazy(() => import('./pages/Login'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const CompanySelect = lazy(() => import('./pages/CompanySelect'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Invoices = lazy(() => import('./pages/Invoices'));
const InvoiceForm = lazy(() => import('./pages/InvoiceForm'));
const InvoiceDetail = lazy(() => import('./pages/InvoiceDetail'));
const NotesList = lazy(() => import('./pages/NotesList'));
const NoteForm = lazy(() => import('./pages/NoteForm'));
const NoteDetail = lazy(() => import('./pages/NoteDetail'));
const RemissionGuides = lazy(() => import('./pages/RemissionGuides'));
const RemissionGuideForm = lazy(() => import('./pages/RemissionGuideForm'));
const RemissionGuideDetail = lazy(() => import('./pages/RemissionGuideDetail'));
const Retentions = lazy(() => import('./pages/Retentions'));
const RetentionForm = lazy(() => import('./pages/RetentionForm'));
const RetentionDetail = lazy(() => import('./pages/RetentionDetail'));
const Contacts = lazy(() => import('./pages/Contacts'));
const ContactDetail = lazy(() => import('./pages/ContactDetail'));
const Products = lazy(() => import('./pages/Products'));
const ChartOfAccounts = lazy(() => import('./pages/ChartOfAccounts'));
const Journal = lazy(() => import('./pages/Journal'));
const Bank = lazy(() => import('./pages/Bank'));
const Reports = lazy(() => import('./pages/Reports'));
const Certificate = lazy(() => import('./pages/Certificate'));
const Settings = lazy(() => import('./pages/Settings'));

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
              <Suspense fallback={<FullScreenLoading label="Cargando aplicación…" />}>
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
              </Suspense>
            </BrowserRouter>
          </CompanyProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
