import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import CompanySelector from './pages/CompanySelector';
import Dashboard from './pages/Dashboard';
import InvoiceList from './pages/InvoiceList';
import Contacts from './pages/Contacts';
import Certificate from './pages/Certificate';
import EmitirFactura from './pages/EmitirFactura';
import Settings from './pages/Settings';
// Nuevos módulos (placeholders que crearás después)
import Retentions from './pages/Retentions';
import ChartOfAccounts from './pages/ChartOfAccounts';
import Journal from './pages/Journal';
import Reports from './pages/Reports';
import Payroll from './pages/Payroll';
import FinancialStatements from './pages/FinancialStatements';
import BankReconciliation from './pages/BankReconciliation';
import Products from './pages/Products';
import PrintInvoice from './pages/PrintInvoice';
import ContactProfile from './pages/ContactProfile';
import CreditNotes from './pages/CreditNotes';

function ProtectedApp() {
  const { user, loading } = useAuth();
  const { activeCompany } = useCompany();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-8 h-8 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!activeCompany) return <Navigate to="/empresas" replace />;

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/facturas" element={<InvoiceList />} />
        <Route path="/emitir" element={<EmitirFactura />} />
        <Route path="/contactos" element={<Contacts />} />
        <Route path="/retenciones" element={<Retentions />} />
        <Route path="/plan-cuentas" element={<ChartOfAccounts />} />
        <Route path="/asientos" element={<Journal />} />
        <Route path="/reportes" element={<Reports />} />
        <Route path="/nomina" element={<Payroll />} />
        <Route path="/estados-financieros" element={<FinancialStatements />} />
        <Route path="/certificado" element={<Certificate />} />
        <Route path="/ajustes" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
        <Route path="/conciliacion" element={<BankReconciliation />} />
        <Route path="/productos" element={<Products />} />
<Route path="/facturas/:id/imprimir" element={<PrintInvoice />} />
<Route path="/contactos/:id" element={<ContactProfile />} />
<Route path="/notas-credito" element={<CreditNotes />} />
      </Routes>
    </Layout>
  );
}

function CompanyRoutes() {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center">Cargando...</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <CompanySelector />;
}

export default function App() {
  return (
    <AuthProvider>
      <CompanyProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/empresas" element={<CompanyRoutes />} />
            <Route path="/*" element={<ProtectedApp />} />
          </Routes>
        </BrowserRouter>
      </CompanyProvider>
    </AuthProvider>
  );
}