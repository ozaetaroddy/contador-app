// lib/plans.js
// Catálogo comercial de planes de ContadorApp. Los límites espejan
// backend/config/plans.js. Los precios son de lanzamiento y pueden ajustarse
// aquí sin tocar las pantallas; la activación es manual (sin cobro automático).

export const PLAN_PRICES = {
  free: 0,
  pro: 19,
  business: 49,
};

export const PRICE_NOTE =
  'Precios de lanzamiento en USD, sin IVA. La activación es manual: solicita tu plan y un administrador lo activa y coordina el pago. No se realiza ningún cobro automático.';

export const PLAN_CATALOG = [
  {
    id: 'free',
    name: 'Gratis',
    price: PLAN_PRICES.free,
    tagline: 'Para empezar con una empresa y probar todo el flujo contable.',
    limits: { companies: 1, users: 1, invoicesPerMonth: 50, products: 100 },
    features: [
      '1 empresa administrada',
      '1 usuario por empresa',
      '50 facturas de venta al mes',
      '100 productos',
      'Facturación electrónica, SRI, RIDE y XML',
      'Calendario tributario y reportes',
    ],
    cta: 'Crear cuenta gratis',
  },
  {
    id: 'pro',
    name: 'Pro',
    price: PLAN_PRICES.pro,
    tagline: 'Para contadores que llevan varias empresas y trabajan con equipo.',
    limits: { companies: 3, users: 3, invoicesPerMonth: 500, products: 1000 },
    featured: true,
    features: [
      'Hasta 3 empresas',
      'Hasta 3 usuarios por empresa',
      '500 facturas de venta al mes',
      '1.000 productos',
      'Todos los módulos contables y tributarios',
      'Roles: propietario, administrador, contador y asistente',
    ],
    cta: 'Elegir Pro',
  },
  {
    id: 'business',
    name: 'Business',
    price: PLAN_PRICES.business,
    tagline: 'Para firmas contables y despachos sin límite de volumen.',
    limits: { companies: -1, users: -1, invoicesPerMonth: -1, products: -1 },
    features: [
      'Empresas ilimitadas',
      'Usuarios ilimitados por empresa',
      'Facturas de venta ilimitadas',
      'Productos ilimitados',
      'Todos los módulos contables y tributarios',
      'Atención prioritaria para activación y soporte',
    ],
    cta: 'Elegir Business',
  },
];

export const PLAN_BY_ID = PLAN_CATALOG.reduce((acc, plan) => {
  acc[plan.id] = plan;
  return acc;
}, {});

export const planName = (id) => PLAN_BY_ID[id]?.name || 'Gratis';

export const formatLimit = (value) => {
  if (typeof value !== 'number') return '—';
  if (value < 0) return 'Ilimitado';
  return value.toLocaleString('es-EC');
};

export const formatPrice = (value) => (Number(value) === 0 ? '$0' : `$${Number(value)}`);
