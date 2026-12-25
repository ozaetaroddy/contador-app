import React from 'react';
import { BarChart3, ShieldCheck, Zap, CloudOff, CheckCircle2, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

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
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>
      <section className="auth-hero">
        <div className="auth-hero-brand">
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: 'rgba(255,255,255,0.16)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <BarChart3 size={19} />
          </span>
          ContadorApp
        </div>

        <div className="auth-hero-content">
          <h1>Contabilidad ecuatoriana, simple y completa.</h1>
          <p>
            Facturación electrónica, SRI, inventario, bancos y estados financieros
            en un solo lugar. Diseñado para contadores que quieren trabajar rápido y sin fricción.
          </p>
          <div className="mt-24 col" style={{ gap: 10, color: 'rgba(255,255,255,0.86)', fontSize: 13.5 }}>
            {[
              'Facturas, notas de crédito y débito, guías de remisión y retenciones.',
              'Integración directa con el SRI y RIDE listos para descargar.',
              'Conciliación bancaria, inventario y reportes tributarios.',
            ].map((line) => (
              <div key={line} className="row top" style={{ gap: 8 }}>
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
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
            Ozaeta&apos;s Electronics · 2027
          </div>
        </div>
      </main>
    </div>
  );
}
