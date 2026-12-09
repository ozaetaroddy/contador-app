import { NavLink, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '📊', exact: true },
  { to: '/facturas', label: 'Facturas', icon: '🧾' },
  { to: '/contactos', label: 'Contactos', icon: '👥' },
  { to: '/emitir', label: 'Emitir al SRI', icon: '📤' },
  { to: '/certificado', label: 'Certificado', icon: '🔐' },
  { to: '/ajustes', label: 'Ajustes', icon: '⚙️' },
];

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const Sidebar = () => (
    <aside className="w-64 bg-slate-900 text-slate-100 flex flex-col min-h-screen">
      <div className="p-5 border-b border-slate-800">
        <h1 className="text-xl font-bold text-white">ContadorApp</h1>
        <p className="text-xs text-slate-400 mt-1">Gestión contable EC</p>
      </div>

      <nav className="flex-1 p-3 space-y-1">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.exact}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`
            }
          >
            <span className="text-lg">{item.icon}</span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-800">
        <div className="px-3 py-2 mb-2">
          <p className="text-xs text-slate-400">Conectado como</p>
          <p className="text-sm font-medium text-white truncate">{user?.name || 'Usuario'}</p>
          <p className="text-xs text-slate-500 truncate">{user?.email}</p>
          {user?.ruc && <p className="text-xs text-slate-500">RUC: {user.ruc}</p>}
        </div>
        <button
          onClick={handleLogout}
          className="w-full text-left px-3 py-2 text-sm text-red-400 hover:bg-slate-800 rounded-lg transition"
        >
          🚪 Cerrar sesión
        </button>
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Sidebar desktop */}
      <div className="hidden md:block">
        <Sidebar />
      </div>

      {/* Sidebar mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-50 h-full">
            <Sidebar />
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="md:hidden bg-white border-b px-4 py-3 flex items-center justify-between">
          <button onClick={() => setMobileOpen(true)} className="text-2xl">☰</button>
          <span className="font-semibold">ContadorApp</span>
          <span />
        </header>

        <main className="flex-1 p-4 md:p-6 overflow-y-auto">
          {children}
        </main>

        <footer className="text-center text-xs text-slate-500 py-3 border-t bg-white">
          © 2026 ContadorApp · Desarrollado por <strong>Roddy Ismael Ozaeta Cedeño</strong> · RUC: 1314899178001
        </footer>
      </div>
    </div>
  );
}