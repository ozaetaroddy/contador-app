import React from 'react';
import {
  BarChart3, ShieldCheck, Zap, CloudOff, CheckCircle2, Moon, Sun, FileCheck2,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import AppLink from './AppLink';

const FEATURES = [
  'Facturas, notas de crédito y débito, guías de remisión y retenciones.',
  'Integración directa con el SRI y RIDE listos para descargar.',
  'Conciliación bancaria, inventario y reportes tributarios.',
];

const BARS = [38, 54, 46, 72, 62, 84, 96];

export default function AuthShell({ children, title, subtitle }) {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="auth-shell">
      <button
        type="button"
        className="auth-theme-toggle"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
        title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
      >
        <span key={theme} className="theme-icon-swap" aria-hidden="true">
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </span>
      </button>

      <section className="auth-hero">
        <div className="auth-hero-brand">
          <span className="auth-hero-logo">
            <BarChart3 size={19} />
          </span>
          <span>ContadorApp</span>
          <span className="auth-hero-tag">SRI Ecuador</span>
        </div>

        <div className="auth-hero-content">
          <span className="auth-eyebrow">Suite contable · Ecuador</span>
          <h1>Contabilidad ecuatoriana, simple y completa.</h1>
          <p>
            Facturación electrónica, SRI, inventario, bancos y estados financieros
            en un solo lugar. Diseñado para contadores que quieren trabajar rápido y sin fricción.
          </p>

          <div className="auth-hero-preview" aria-hidden="true">
            <div className="auth-preview-top">
              <div>
                <span className="auth-preview-label">Factura electrónica</span>
                <strong>001-001-000000042</strong>
              </div>
              <span className="auth-preview-badge">
                <FileCheck2 size={13} /> Autorizada SRI
              </span>
            </div>
            <div className="auth-preview-main">
              <div>
                <span className="auth-preview-label">Ventas del mes</span>
                <div className="auth-preview-amount">$12,480<small>.00</small></div>
              </div>
              <div className="auth-preview-bars">
                {BARS.map((height, index) => (
                  <span
                    key={index}
                    style={{ height: `${height}%` }}
                    className={index === BARS.length - 1 ? 'is-active' : undefined}
                  />
                ))}
              </div>
            </div>
            <div className="auth-preview-foot">
              <span><i /> RIDE y XML listos</span>
              <span>Actualizado hoy</span>
            </div>
          </div>

          <div className="auth-hero-features">
            {FEATURES.map((line) => (
              <div key={line}>
                <CheckCircle2 size={15} />
                <span>{line}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="auth-hero-points">
          <span><ShieldCheck size={14} /> Datos protegidos</span>
          <span><Zap size={14} /> Emisión ágil</span>
          <span><CloudOff size={14} /> Multiempresa</span>
        </div>
      </section>

      <main className="auth-main">
        <div className="auth-mobile-brand">
          <span className="brand-mark" style={{ width: 36, height: 36 }}>
            <BarChart3 size={18} />
          </span>
          <div>
            <div className="brand-name">ContadorApp</div>
            <div className="brand-sub">Contabilidad &amp; SRI Ecuador</div>
          </div>
        </div>
        <div className="auth-card">
          {title && <h2>{title}</h2>}
          {subtitle && <p>{subtitle}</p>}
          {children}
          <div className="auth-footer">
            ContadorApp · Creado por Roddy Ismael Ozaeta Cedeño · RUC 1314899178001
            <br />
            <span className="auth-footer-links">
              <AppLink to="/inicio">Inicio</AppLink> · <AppLink to="/terminos">Términos</AppLink> ·{' '}
              <AppLink to="/privacidad">Privacidad</AppLink> · <AppLink to="/cookies">Cookies</AppLink>
            </span>
            <br />
            Ozaeta&apos;s Electronics · 2027
          </div>
        </div>
      </main>
    </div>
  );
}
