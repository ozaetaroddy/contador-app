import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ArrowRight, BarChart3, Boxes, Building2, CalendarClock, CheckCircle2,
  FileCheck2, FileText, Landmark, Lock, Receipt, Rocket, ShieldCheck,
  Sparkles, UserPlus, Zap,
} from 'lucide-react';
import AppLink from '../components/AppLink';
import PublicShell from '../components/PublicShell';
import { useAuth } from '../context/AuthContext';
import {
  PLAN_CATALOG, PLAN_PRICES, PRICE_NOTE, formatLimit, formatPrice,
} from '../lib/plans';

const BARS = [38, 54, 46, 72, 62, 84, 96];

const PREVIEW_POINTS = [
  'Facturas, notas de crédito y débito, guías de remisión y retenciones.',
  'Integración directa con el SRI y RIDE listos para descargar.',
  'Conciliación bancaria, inventario y reportes tributarios.',
];

const FEATURES = [
  {
    icon: FileCheck2,
    title: 'Facturación electrónica SRI',
    text: 'Emite comprobantes con XML firmado, firma electrónica, envío al SRI y RIDE en PDF listo para entregar.',
  },
  {
    icon: Receipt,
    title: 'Comprobantes completos',
    text: 'Facturas de venta y compra, notas de crédito y débito, guías de remisión y comprobantes de retención.',
  },
  {
    icon: Boxes,
    title: 'Inventario y activos fijos',
    text: 'Stock por bodega con costos y movimientos, más control y depreciación de activos fijos.',
  },
  {
    icon: Landmark,
    title: 'Bancos y conciliación',
    text: 'Cuentas bancarias, movimientos y conciliación para mantener tus saldos siempre al día.',
  },
  {
    icon: BarChart3,
    title: 'Contabilidad y reportes',
    text: 'Plan de cuentas NIIF, asientos contables, estados financieros y reportes tributarios.',
  },
  {
    icon: CalendarClock,
    title: 'Calendario tributario',
    text: 'Vencimientos de IVA, ATS y renta según tu RUC, con alertas y obligaciones personalizadas.',
  },
];

const STEPS = [
  {
    icon: UserPlus,
    title: 'Elige tu plan y crea tu cuenta',
    text: 'Regístrate como contador y solicita el plan Pro o Business. Un administrador coordina el pago y activa tu cuenta.',
  },
  {
    icon: Building2,
    title: 'Registra tu empresa',
    text: 'Con el plan activo, ingresa el RUC y los datos fiscales. Cada empresa tiene su propia información aislada.',
  },
  {
    icon: Rocket,
    title: 'Emite y contabiliza',
    text: 'Configura tu firma electrónica, emite comprobantes, concilia bancos y descarga reportes.',
  },
];

const SECURITY = [
  {
    icon: ShieldCheck,
    title: 'Aislamiento por empresa',
    text: 'Cada empresa tiene su propio espacio de datos y roles. Un contador solo accede a las empresas donde es propietario o miembro activo.',
  },
  {
    icon: Lock,
    title: 'Contraseñas y sesiones protegidas',
    text: 'Las contraseñas se almacenan con hash bcrypt, con política de complejidad y sesiones con vencimiento.',
  },
  {
    icon: Zap,
    title: 'Comunicaciones cifradas',
    text: 'Todo el tráfico viaja por HTTPS. La API restringe el origen permitido (CORS) y aplica cabeceras de seguridad y CSP.',
  },
  {
    icon: FileText,
    title: 'Credenciales SRI efímeras',
    text: 'Las claves del SRI se usan solo en el momento de la consulta o emisión y no se guardan en claro en la base de datos.',
  },
];

const FAQ = [
  {
    q: '¿Cómo se activan los planes Pro y Business?',
    a: 'No hay versión gratuita: todos los planes son de pago. Al crear tu cuenta eliges el plan que deseas y tu solicitud queda pendiente; un administrador revisa la solicitud, coordina el pago contigo y activa el plan. No hay cobros automáticos.',
  },
  {
    q: '¿Puedo emitir comprobantes electrónicos al SRI?',
    a: 'Sí. Configura tu empresa y tu certificado de firma electrónica; la aplicación genera el XML, lo firma y lo envía al SRI en ambiente de pruebas o producción.',
  },
  {
    q: '¿Varios contadores pueden usar el sistema?',
    a: 'Sí. Cada contador tiene su propia cuenta y sus propias empresas. Además puedes invitar miembros a una empresa con roles de propietario, administrador, contador o asistente.',
  },
  {
    q: '¿Mis datos se mezclan con los de otras empresas?',
    a: 'No. Cada consulta y operación se valida contra la empresa activa y la membresía del usuario. Si una cuenta no pertenece a la empresa, la API responde con acceso denegado.',
  },
  {
    q: '¿Puedo cambiar de plan más adelante?',
    a: 'Sí. Puedes solicitar un plan superior en cualquier momento. Los planes aplican sus límites de empresas, usuarios, productos y facturas de venta mensuales.',
  },
];

export default function Landing() {
  const { user } = useAuth();
  const location = useLocation();

  useEffect(() => {
    const id = location.hash ? decodeURIComponent(location.hash.replace('#', '')) : '';
    if (!id) return undefined;
    const timer = setTimeout(() => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => clearTimeout(timer);
  }, [location.hash, location.key]);

  const currentPlan = user?.plan || null;

  const ctaFor = (plan) => {
    if (!user) {
      return { to: `/registro?plan=${plan.id}`, label: plan.cta };
    }
    if (currentPlan === plan.id) {
      return { to: '/', label: 'Ir al panel' };
    }
    if (currentPlan === 'business') {
      return { to: '/', label: 'Ya tienes el plan superior' };
    }
    if (!currentPlan) {
      return {
        to: '/empresas',
        label: plan.id === 'pro' ? 'Solicitar plan Pro' : 'Solicitar plan Business',
      };
    }
    return {
      to: '/configuracion?tab=plan',
      label: plan.id === 'pro' ? 'Solicitar plan Pro' : 'Solicitar plan Business',
    };
  };

  return (
    <PublicShell active="inicio">
      {/* ─── Hero ─────────────────────────────────────────── */}
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <span className="auth-eyebrow">Suite contable · Ecuador</span>
          <h1>Contabilidad ecuatoriana, simple y completa.</h1>
          <p>
            Facturación electrónica, SRI, inventario, bancos y estados financieros en
            un solo lugar. Diseñado para contadores que quieren trabajar rápido y sin fricción.
          </p>
          <div className="lp-hero-cta">
            <AppLink to={user ? '/' : '/registro'} className="btn btn-primary btn-lg">
              {user ? 'Ir al panel' : 'Elegir mi plan'} <ArrowRight size={16} />
            </AppLink>
            <a href="#planes" className="btn btn-secondary btn-lg lp-ghost-light">
              Ver planes y precios
            </a>
          </div>
          <div className="lp-hero-points">
            <span><CheckCircle2 size={14} /> Planes de pago con activación manual</span>
            <span><Building2 size={14} /> Multiempresa aislada</span>
            <span><Sparkles size={14} /> Desde {formatPrice(PLAN_PRICES.pro)} USD / mes</span>
          </div>
        </div>

        <div className="lp-hero-visual">
          <div className="auth-hero-preview lp-preview" aria-hidden="true">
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
          <ul className="lp-hero-checks">
            {PREVIEW_POINTS.map((line) => (
              <li key={line}><CheckCircle2 size={15} /><span>{line}</span></li>
            ))}
          </ul>
        </div>
      </section>

      {/* ─── Franja de confianza ──────────────────────────── */}
      <section className="lp-strip" aria-label="Beneficios principales">
        <div><ShieldCheck size={16} /><span>Datos separados por empresa</span></div>
        <div><FileCheck2 size={16} /><span>Facturación electrónica SRI</span></div>
        <div><Landmark size={16} /><span>Contabilidad y bancos</span></div>
        <div><CalendarClock size={16} /><span>Calendario tributario</span></div>
      </section>

      {/* ─── Funciones ────────────────────────────────────── */}
      <section className="lp-section" id="funciones">
        <div className="lp-section-head">
          <span className="lp-kicker">Funcionalidades</span>
          <h2>Todo lo que tu despacho necesita, en una sola app</h2>
          <p>
            Desde la emisión del comprobante hasta el estado financiero: menos hojas de cálculo
            y más tiempo para tus clientes.
          </p>
        </div>
        <div className="lp-grid-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <article key={title} className="lp-feature">
              <span className="lp-feature-icon"><Icon size={19} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ─── Cómo funciona ────────────────────────────────── */}
      <section className="lp-section">
        <div className="lp-section-head">
          <span className="lp-kicker">Cómo funciona</span>
          <h2>Empieza en tres pasos</h2>
        </div>
        <div className="lp-grid-3">
          {STEPS.map(({ icon: Icon, title, text }, index) => (
            <article key={title} className="lp-step">
              <div className="lp-step-top">
                <span className="lp-step-num">0{index + 1}</span>
                <span className="lp-feature-icon"><Icon size={18} /></span>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ─── Planes ───────────────────────────────────────── */}
      <section className="lp-section lp-pricing" id="planes">
        <div className="lp-section-head">
          <span className="lp-kicker">Planes y precios</span>
          <h2>Un plan para cada etapa de tu práctica contable</h2>
          <p>
            Todos los planes incluyen facturación electrónica, contabilidad, inventario,
            bancos, calendario tributario y reportes.
          </p>
        </div>

        <div className="lp-plans-grid">
          {PLAN_CATALOG.map((plan) => {
            const cta = ctaFor(plan);
            const isCurrent = Boolean(user) && currentPlan === plan.id;
            return (
              <article
                key={plan.id}
                className={`lp-plan${plan.featured ? ' is-featured' : ''}${isCurrent ? ' is-current' : ''}`}
              >
                <div className="lp-plan-head">
                  <div className="row gap-8" style={{ alignItems: 'center' }}>
                    <h3>{plan.name}</h3>
                    {plan.featured && <span className="lp-plan-tag">Más elegido</span>}
                    {isCurrent && <span className="lp-plan-tag is-current">Tu plan actual</span>}
                  </div>
                  <p>{plan.tagline}</p>
                </div>

                <div className="lp-price">
                  <strong>{formatPrice(plan.price)}</strong>
                  <span>USD / mes</span>
                </div>

                <ul className="lp-plan-list">
                  {plan.features.map((feature) => (
                    <li key={feature}><CheckCircle2 size={15} /><span>{feature}</span></li>
                  ))}
                </ul>

                <AppLink
                  to={cta.to}
                  className={`btn btn-block ${plan.featured ? 'btn-primary' : 'btn-secondary'}`}
                >
                  {cta.label} <ArrowRight size={15} />
                </AppLink>
              </article>
            );
          })}
        </div>

        <p className="lp-price-note">{PRICE_NOTE}</p>

        <div className="lp-limits-table">
          <div className="lp-limits-head">
            <span>Comparativa de límites</span>
            {PLAN_CATALOG.map((plan) => <span key={plan.id}>{plan.name}</span>)}
          </div>
          {[
            ['Empresas administradas', 'companies'],
            ['Usuarios por empresa', 'users'],
            ['Facturas de venta al mes', 'invoicesPerMonth'],
            ['Productos por empresa', 'products'],
          ].map(([label, key]) => (
            <div className="lp-limits-row" key={key}>
              <span>{label}</span>
              {PLAN_CATALOG.map((plan) => (
                <span key={plan.id}>{formatLimit(plan.limits[key])}</span>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* ─── Seguridad ────────────────────────────────────── */}
      <section className="lp-section" id="seguridad">
        <div className="lp-section-head">
          <span className="lp-kicker">Seguridad</span>
          <h2>Seguridad pensada para datos contables</h2>
          <p>
            Tu información y la de tus clientes es sensible. Por eso aplicamos controles de
            acceso y protección en cada capa de la aplicación.
          </p>
        </div>
        <div className="lp-grid-4">
          {SECURITY.map(({ icon: Icon, title, text }) => (
            <article key={title} className="lp-feature">
              <span className="lp-feature-icon"><Icon size={18} /></span>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ─── Preguntas frecuentes ─────────────────────────── */}
      <section className="lp-section">
        <div className="lp-section-head">
          <span className="lp-kicker">Preguntas frecuentes</span>
          <h2>Lo que suelen preguntarnos</h2>
        </div>
        <div className="lp-faq">
          {FAQ.map((item) => (
            <details key={item.q} className="lp-faq-item">
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ─── CTA final ────────────────────────────────────── */}
      <section className="lp-cta">
        <div>
          <span className="auth-eyebrow">Empieza hoy</span>
          <h2>Ordena la contabilidad de tus empresas desde el primer día</h2>
          <p>
            Elige tu plan, crea tu cuenta y, una vez activado, registra tu primera empresa
            y emite tu primer comprobante.
          </p>
        </div>
        <div className="lp-cta-actions">
          <AppLink to={user ? '/' : '/registro'} className="btn btn-primary btn-lg">
            {user ? 'Ir al panel' : 'Elegir mi plan'} <ArrowRight size={16} />
          </AppLink>
          <AppLink to={user ? '/configuracion?tab=plan' : '/login'} className="btn btn-secondary btn-lg lp-ghost-light">
            {user ? 'Ver mi plan' : 'Ya tengo cuenta'}
          </AppLink>
        </div>
      </section>
    </PublicShell>
  );
}
