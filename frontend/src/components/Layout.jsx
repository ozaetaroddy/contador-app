import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, FileText, ShoppingCart, FileMinus, FilePlus, Truck, Receipt,
  Users, Package, ListTree, BookOpen, Landmark, BarChart3, ShieldCheck, Settings,
  LogOut, Moon, Sun, Plus, Menu, X, Building2, Bell, User, ChevronRight,
  CalendarClock, Upload, DatabaseBackup,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import api from '../api/client';
import { companyRoleLabel, formatDateTime, pickContactName } from '../lib/format';
import { Alert, Button, IconButton, Spinner } from './ui';
import { CompanyLogo, UserAvatar } from './Media';
import { useSessionTransition } from './SessionTransition';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { preloadRoute } from '../routes';

const NAV_GROUPS = [
  {
    label: 'Principal',
    items: [{ to: '/', label: 'Inicio', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Ventas',
    items: [
      { to: '/facturas', label: 'Facturas de venta', icon: FileText },
      { to: '/notas-credito', label: 'Notas de crédito', icon: FileMinus },
      { to: '/notas-debito', label: 'Notas de débito', icon: FilePlus },
      { to: '/guias-remision', label: 'Guías de remisión', icon: Truck },
    ],
  },
  {
    label: 'Compras',
    items: [
      { to: '/compras', label: 'Facturas de compra', icon: ShoppingCart },
      { to: '/retenciones', label: 'Retenciones', icon: Receipt },
    ],
  },
  {
    label: 'Terceros e inventario',
    items: [
      { to: '/contactos', label: 'Contactos', icon: Users },
      { to: '/productos', label: 'Productos e inventario', icon: Package },
    ],
  },
  {
    label: 'Contabilidad',
    items: [
      { to: '/plan-cuentas', label: 'Plan de cuentas', icon: ListTree },
      { to: '/asientos', label: 'Asientos contables', icon: BookOpen },
      { to: '/bancos', label: 'Bancos y conciliación', icon: Landmark },
      { to: '/calendario-tributario', label: 'Calendario tributario', icon: CalendarClock },
      { to: '/activos-fijos', label: 'Activos fijos', icon: Building2 },
      { to: '/reportes', label: 'Reportes', icon: BarChart3 },
    ],
  },
  {
    label: 'Datos',
    items: [
      { to: '/importar', label: 'Importar datos', icon: Upload },
    ],
  },
  {
    label: 'Configuración',
    items: [
      { to: '/configuracion', label: 'Empresa y usuarios', icon: Settings },
      { to: '/certificado', label: 'Certificado SRI', icon: ShieldCheck },
    ],
  },
];

function navGroupsFor(user) {
  if (user?.role !== 'admin') return NAV_GROUPS;
  return [
    ...NAV_GROUPS,
    {
      label: 'Administración',
      items: [
        { to: '/admin/datos', label: 'Datos y respaldo', icon: DatabaseBackup },
      ],
    },
  ];
}

const PAGE_TITLES = [
  ['/facturas/nueva', 'Nueva factura de venta'],
  ['/compras/nueva', 'Nueva factura de compra'],
  ['/facturas/', 'Detalle de factura'],
  ['/compras/', 'Detalle de factura de compra'],
  ['/facturas', 'Facturas de venta'],
  ['/compras', 'Facturas de compra'],
  ['/notas-credito', 'Notas de crédito'],
  ['/notas-debito', 'Notas de débito'],
  ['/guias-remision', 'Guías de remisión'],
  ['/retenciones', 'Retenciones'],
  ['/contactos', 'Contactos'],
  ['/productos', 'Productos e inventario'],
  ['/plan-cuentas', 'Plan de cuentas'],
  ['/asientos', 'Asientos contables'],
  ['/bancos', 'Bancos y conciliación'],
  ['/calendario-tributario', 'Calendario tributario'],
  ['/activos-fijos', 'Activos fijos'],
  ['/importar', 'Centro de importación'],
  ['/reportes', 'Reportes'],
  ['/configuracion', 'Configuración'],
  ['/certificado', 'Certificado digital SRI'],
];

export default function Layout() {
  const { user, logout } = useAuth();
  const { activeCompany } = useCompany();
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const { runTransition } = useSessionTransition();
  const navigate = useAppNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [navPill, setNavPill] = useState({ ready: false, left: 0, top: 0, width: 0, height: 0 });
  const notifRef = useRef(null);
  const navRef = useRef(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Pastilla activa deslizante del menú lateral, con transición tipo iOS.
  const syncNavPill = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const active = nav.querySelector('.nav-item.active');
    if (!active) {
      setNavPill((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    const next = {
      ready: true,
      left: rect.left - navRect.left - nav.clientLeft + nav.scrollLeft,
      top: rect.top - navRect.top - nav.clientTop + nav.scrollTop,
      width: rect.width,
      height: rect.height,
    };
    setNavPill((prev) => (
      prev.ready &&
      Math.abs(prev.left - next.left) < 0.5 &&
      Math.abs(prev.top - next.top) < 0.5 &&
      Math.abs(prev.width - next.width) < 0.5 &&
      Math.abs(prev.height - next.height) < 0.5
        ? prev
        : next
    ));
  }, []);

  useLayoutEffect(() => {
    syncNavPill();
  }, [location.pathname, sidebarOpen, user?.role, syncNavPill]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => syncNavPill())
      : null;
    observer?.observe(nav);
    window.addEventListener('resize', syncNavPill);
    const raf = requestAnimationFrame(syncNavPill);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncNavPill);
      cancelAnimationFrame(raf);
    };
  }, [syncNavPill]);

  useEffect(() => {
    setSidebarOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  // Mantiene visible el elemento activo cuando la navegación requiere scroll
  // (pantallas bajas o menú móvil abierto).
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const active = nav.querySelector('.nav-item.active');
    if (!active) return;
    const navRect = nav.getBoundingClientRect();
    const actRect = active.getBoundingClientRect();
    if (actRect.top < navRect.top + 6 || actRect.bottom > navRect.bottom - 6) {
      const target = nav.scrollTop + (actRect.top - navRect.top) - (nav.clientHeight - actRect.height) / 2;
      nav.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    }
  }, [location.pathname, sidebarOpen]);

  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    try {
      const { data } = await api.get('/auth/me/notifications');
      setNotifications(data?.data || []);
      setUnread(data?.unreadCount || 0);
    } catch {
      /* silencioso: no bloquear la navegación */
    } finally {
      setNotifLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadNotifications();
  }, [user, loadNotifications]);

  useEffect(() => {
    if (!notifOpen) return undefined;
    const onDown = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [notifOpen]);

  const markRead = async (n) => {
    if (n.read) return;
    try {
      await api.patch(`/auth/me/notifications/${n._id}/read`);
      setNotifications((prev) => prev.map((x) => (x._id === n._id ? { ...x, read: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
    } catch (error) {
      toast.error('No se pudo marcar la notificación como leída.');
    }
  };

  const title = location.pathname === '/'
    ? 'Inicio'
    : (PAGE_TITLES.find(([prefix]) =>
      prefix.endsWith('/') ? location.pathname.startsWith(prefix) : location.pathname === prefix || location.pathname.startsWith(`${prefix}/`)
    )?.[1] || 'ContadorApp');

  const handleNavClick = (event, to) => {
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };

  const handleLogout = () => {
    runTransition(
      {
        label: 'Cerrando sesión',
        sublabel: 'Hasta pronto. Tus datos están seguros.',
        variant: 'logout',
      },
      () => {
        flushSync(() => {
          logout();
          navigate('/login', { replace: true, motion: false });
        });
        toast.info('Sesión cerrada correctamente.');
      }
    );
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">
            <BarChart3 size={20} />
          </div>
          <div className="grow">
            <div className="brand-name">ContadorApp</div>
            <div className="brand-sub">Contabilidad &amp; SRI Ecuador</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon topbar-menu"
            style={{ display: sidebarOpen ? 'inline-flex' : undefined }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Cerrar menú"
          >
            <X size={18} />
          </button>
        </div>

        {activeCompany && (
          <button
            type="button"
            className="sidebar-company"
            onClick={() => navigate('/empresas')}
            title="Cambiar o administrar empresas"
          >
            <CompanyLogo company={activeCompany} size={30} />
            <span className="grow" style={{ minWidth: 0 }}>
              <strong>{activeCompany.nombreComercial || activeCompany.razonSocial}</strong>
              <span>RUC {activeCompany.ruc}</span>
            </span>
            <ChevronRight size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
          </button>
        )}

        <nav ref={navRef} className="sidebar-nav" aria-label="Navegación principal">
          <span
            className={`nav-active-pill${navPill.ready ? ' is-ready' : ''}`}
            style={{
              width: navPill.width,
              height: navPill.height,
              transform: `translate3d(${navPill.left}px, ${navPill.top}px, 0)`,
            }}
            aria-hidden="true"
          />
          {navGroupsFor(user).map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onMouseEnter={() => { preloadRoute(item.to); }}
                    onFocus={() => { preloadRoute(item.to); }}
                    onClick={(event) => handleNavClick(event, item.to)}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <UserAvatar user={user} size={32} />
            <div className="sidebar-user-info">
              <strong title={user?.name || 'Usuario'}>{user?.name || 'Usuario'}</strong>
              <span title={user?.email || ''}>{user?.email}</span>
            </div>
            <IconButton icon={LogOut} label="Cerrar sesión" onClick={handleLogout} />
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className={`topbar${scrolled ? ' is-scrolled' : ''}`}>
          <div className="row gap-8">
            <button
              type="button"
              className="btn btn-ghost btn-icon topbar-menu"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
            >
              <Menu size={19} />
            </button>
            <div className="topbar-heading">
              {activeCompany && (
                <span className="topbar-eyebrow">
                  {activeCompany.nombreComercial || activeCompany.razonSocial}
                </span>
              )}
              <span className="topbar-title">{title}</span>
            </div>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => navigate('/facturas/nueva')}
              onMouseEnter={() => { preloadRoute('/facturas/nueva'); }}
            >
              <Plus size={15} /> <span className="nowrap">Nueva factura</span>
            </button>

            <div style={{ position: 'relative' }} ref={notifRef}>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  if (!notifOpen) loadNotifications();
                }}
                aria-label="Notificaciones"
                aria-expanded={notifOpen}
                title="Notificaciones"
                style={{ position: 'relative' }}
              >
                <span
                  key={unread > 0 ? 'unread' : 'read'}
                  className={unread > 0 ? 'bell-ring' : undefined}
                  style={{ display: 'inline-flex' }}
                  aria-hidden="true"
                >
                  <Bell size={17} />
                </span>
                {unread > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: 4,
                      right: 3,
                      minWidth: 16,
                      height: 16,
                      borderRadius: 99,
                      background: 'var(--danger)',
                      color: '#fff',
                      fontSize: 9.5,
                      fontWeight: 700,
                      display: 'grid',
                      placeItems: 'center',
                      padding: '0 4px',
                    }}
                  >
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div
                  className="card notif-popover"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 44,
                    width: 'min(360px, calc(100vw - 32px))',
                    zIndex: 80,
                    boxShadow: 'var(--shadow-lg)',
                  }}
                >
                  <div className="card-header bordered" style={{ paddingTop: 14, paddingBottom: 12 }}>
                    <div>
                      <h3 className="card-title">Notificaciones</h3>
                      <p className="card-subtitle">{unread} sin leer</p>
                    </div>
                    <IconButton icon={X} label="Cerrar" size="sm" onClick={() => setNotifOpen(false)} />
                  </div>
                  <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                    {notifLoading && notifications.length === 0 ? (
                      <div className="loading-inline" style={{ padding: 24 }}><Spinner /></div>
                    ) : notifications.length === 0 ? (
                      <div style={{ padding: '24px 18px', fontSize: 12.5, color: 'var(--text-secondary)', textAlign: 'center' }}>
                        No tienes notificaciones por ahora.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n._id}
                          type="button"
                          className={`notif-item${n.read ? '' : ' unread'}`}
                          onClick={() => markRead(n)}
                        >
                          <div className="row between top">
                            <strong style={{ fontSize: 12.5 }}>{n.title || 'Notificación'}</strong>
                            {!n.read && <span className="status-dot" style={{ color: 'var(--accent)' }} />}
                          </div>
                          <div className="small muted" style={{ marginTop: 2, lineHeight: 1.45 }}>
                            {n.message || n.body || ''}
                          </div>
                          <div className="xsmall tertiary" style={{ marginTop: 4 }}>
                            {formatDateTime(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
            >
              <span key={theme} className="theme-icon-swap" aria-hidden="true">
                {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </span>
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate('/configuracion')}
              onMouseEnter={() => { preloadRoute('/configuracion'); }}
              title="Mi perfil"
              style={{ paddingLeft: 4, paddingRight: 8 }}
            >
              <UserAvatar user={user} size={28} style={{ fontSize: 10.5 }} />
              <span className="nowrap" style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {user?.name?.split(' ')[0] || 'Perfil'}
              </span>
            </button>
          </div>
        </header>

        <main className="content">
          <div className="page-transition" key={location.pathname}>
            {user && !user.plan && location.pathname !== '/configuracion' && (
              <Alert
                tone="warning"
                title="Tu cuenta no tiene un plan activo"
                style={{ marginBottom: 16 }}
                action={(
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => navigate('/configuracion?tab=plan')}
                  >
                    Solicitar plan
                  </Button>
                )}
              >
                Todos los planes son de pago. Activa un plan Pro o Business para crear empresas y registrar productos o facturas de venta.
              </Alert>
            )}
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
