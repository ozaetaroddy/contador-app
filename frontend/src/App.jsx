import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import InvoiceList from './pages/InvoiceList';
import Contacts from './pages/Contacts';
import Certificate from './pages/Certificate';
import EmitirFactura from './pages/EmitirFactura';
import Settings from './pages/Settings';

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-6">Cargando...</div>;
  return user ? <Layout>{children}</Layout> : <Navigate to="/login" />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<PrivateRoute><Dashboard /></PrivateRoute>} />
          <Route path="/facturas" element={<PrivateRoute><InvoiceList /></PrivateRoute>} />
          <Route path="/contactos" element={<PrivateRoute><Contacts /></PrivateRoute>} />
          <Route path="/certificado" element={<PrivateRoute><Certificate /></PrivateRoute>} />
          <Route path="/emitir" element={<PrivateRoute><EmitirFactura /></PrivateRoute>} />
          <Route path="/ajustes" element={<PrivateRoute><Settings /></PrivateRoute>} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}