import { NavLink, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import {
  LayoutDashboard, FileText, Users, UploadCloud, ShieldCheck, Settings,
  Building2, LogOut, Menu, X, ChevronDown, Receipt, BookOpen,
  Calculator, ClipboardList, Briefcase, PieChart, Sparkles, Repeat,
  Package, Landmark, Send, FileX
} from 'lucide-react';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/facturas', label: 'Facturas', icon: FileText },
  { to: '/notas-credito', label: 'Notas de crédito', icon: FileX },
  { to: '/emitir', label: 'Emitir al SRI', icon: UploadCloud },
  { to: '/productos', label: 'Productos', icon: Package },
  { to: '/contactos', label: 'Contactos', icon: Users },
  { section: 'Contabilidad' },
  { to: '/retenciones', label: 'Retenciones', icon: Receipt },
  { to: '/plan-cuentas', label: 'Plan de cuentas', icon: BookOpen },
  { to: '/asientos', label: 'Libro diario', icon: Calculator },
  { to: '/conciliacion', label: 'Conciliación bancaria', icon: Landmark },
  { section: 'Reportes' },
  { to: '/reportes', label: 'Reportes SRI', icon: ClipboardList },
  { to: '/nomina', label: 'Nómina', icon: Briefcase },
  { to: '/estados-financieros', label: 'Estados financieros', icon: PieChart },
  { section: 'Configuración' },
  { to: '/certificado', label: 'Certificado', icon: ShieldCheck },
  { to: '/ajustes', label: 'Ajustes', icon: Settings },
];

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const { activeCompany, setActiveCompany } = useCompany();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [companyMenu, setCompanyMenu] = useState(false);

  const handleLogout = () => {
    logout();
    setActiveCompany(null);
    navigate('/login');
  };

  const switchCompany = () => {
    setCompanyMenu(false);
    navigate('/empresas');
  };

  const SidebarContent = () => (
    <>
      <div className="p-5 border-b border-slate-800/50">
        <div className="flex items-center gap-2.5 mb-4">
          <div className="w-9 h-9 bg-gradient-to-br from-blue-500 to-emerald-500 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/30">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white leading-tight">ContadorApp</h1>
            <p className="text-[10px] text-slate-400">Contabilidad EC</p>
          </div>
        </div>

        {activeCompany && (
          <div className="relative">
            <button
              onClick={() => setCompanyMenu(!companyMenu)}
              className="w-full bg-slate-800/50 hover:bg-slate-800 border border-slate-700 rounded-xl p-3 flex items-center gap-2.5 text-left transition"
            >
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ backgroundColor: `${activeCompany.color}30`, color: activeCompany.color }}
              >
                <Building2 className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-white truncate">
                  {activeCompany.nombreComercial || activeCompany.razonSocial}
                </p>
                <p className="text-[10px] text-slate-400 truncate">RUC: {activeCompany.ruc}</p>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform ${companyMenu ? 'rotate-180' : ''}`}
              />
            </button>
            {companyMenu && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-slate-800 border border-slate-700 rounded-xl overflow-hidden shadow-xl z-20">
                <button
                  onClick={switchCompany}
                  className="w-full px-3 py-2.5 text-left text-sm text-slate-200 hover:bg-slate-700 flex items-center gap-2"
                >
                  <Repeat className="w-4 h-4" />
                  Cambiar empresa
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV.map((item, i) => {
          if (item.section) {
            return (
              <p
                key={i}
                className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider px-3 pt-4 pb-1"
              >
                {item.section}
              </p>
            );
          }
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-800/50">
        <div className="px-2 py-2 mb-2">
          <p className="text-[10px] text-slate-500 uppercase">Conectado</p>
          <p className="text-sm font-medium text-white truncate">{user?.name}</p>
          <p className="text-xs text-slate-500 truncate">{user?.email}</p>
        </div>
        <button
          onClick={handleLogout}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-500/10 rounded-lg transition"
        >
          <LogOut className="w-4 h-4" />
          Cerrar sesión
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      <div className="hidden md:flex flex-col w-64 bg-slate-900 min-h-screen">
        <SidebarContent />
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-64 h-full bg-slate-900 flex flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-4 text-white p-1"
            >
              <X className="w-5 h-5" />
            </button>
            <SidebarContent />
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="md:hidden bg-white border-b px-4 py-3 flex items-center justify-between sticky top-0 z-30">
          <button onClick={() => setMobileOpen(true)} className="text-slate-700">
            <Menu className="w-6 h-6" />
          </button>
          <span className="font-semibold text-slate-900">ContadorApp</span>
          <div className="w-6" />
        </header>

        <main className="flex-1 p-4 md:p-6 overflow-y-auto">{children}</main>

        <footer className="text-center text-xs text-slate-500 py-3 border-t bg-white print:hidden">
          © 2026 ContadorApp · Desarrollado por <strong>Roddy Ismael Ozaeta Cedeño</strong> · RUC: 1314899178001
        </footer>
      </div>
    </div>
  );
}