import React from 'react';
import { BarChart3, Moon, Sun, ArrowRight } from 'lucide-react';
import AppLink from './AppLink';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

/**
 * Marco público para la landing, precios y páginas legales.
 * Mantiene la misma estética traslúcida "Tinta & Cristal".
 */
export default function PublicShell({ children, active = '' }) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="lp-shell">
      <header className="lp-header">
        <div className="lp-header-inner">
          <AppLink to="/" className="lp-brand" aria-label="ContadorApp, inicio">
            <span className="lp-brand-mark"><BarChart3 size={19} /></span>
            <span className="lp-brand-text">
              ContadorApp <small>SRI Ecuador</small>
            </span>
          </AppLink>

          <nav className="lp-nav" aria-label="Navegación principal">
            <AppLink to="/inicio" className={active === 'inicio' ? 'is-active' : ''}>Inicio</AppLink>
            <AppLink to="/inicio#planes">Planes</AppLink>
            <AppLink to="/inicio#seguridad">Seguridad</AppLink>
            <AppLink to="/terminos" className={active === 'terms' ? 'is-active' : ''}>Términos</AppLink>
            <AppLink to="/privacidad" className={active === 'privacy' ? 'is-active' : ''}>Privacidad</AppLink>
          </nav>

          <div className="lp-header-actions">
            <button
              type="button"
              className="lp-icon-btn"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            {user ? (
              <AppLink to="/" className="btn btn-primary btn-sm">
                Ir al panel <ArrowRight size={15} />
              </AppLink>
            ) : (
              <>
                <AppLink to="/login" className="btn btn-secondary btn-sm lp-hide-sm">Iniciar sesión</AppLink>
                <AppLink to="/registro" className="btn btn-primary btn-sm">Crear cuenta</AppLink>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="lp-main">{children}</main>

      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div className="lp-footer-brand">
            <span className="lp-brand-mark small"><BarChart3 size={16} /></span>
            <div>
              <strong>ContadorApp</strong>
              <p>Contabilidad y facturación electrónica para Ecuador.</p>
            </div>
          </div>
          <div className="lp-footer-links">
            <AppLink to="/inicio">Inicio</AppLink>
            <AppLink to="/inicio#planes">Planes</AppLink>
            <AppLink to="/terminos">Términos y condiciones</AppLink>
            <AppLink to="/privacidad">Política de privacidad</AppLink>
            <AppLink to="/cookies">Política de cookies</AppLink>
          </div>
          <div className="lp-footer-legal">
            <span>ContadorApp · Creado por Roddy Ismael Ozaeta Cedeño · RUC 1314899178001</span>
            <span>Ozaeta&apos;s Electronics · 2027 · Hecho en Ecuador</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
