import React from 'react';
import { BarChart3, ShieldCheck, Zap, CloudOff, CheckCircle2 } from 'lucide-react';

export default function AuthShell({ children, title, subtitle }) {
  return (
    <div className="auth-shell">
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
