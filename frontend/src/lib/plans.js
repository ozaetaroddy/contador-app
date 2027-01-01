// lib/plans.js
// Catálogo comercial de planes de ContadorApp. Los límites espejan
// backend/config/plans.js. Todos los planes son de pago y la activación es
// manual (sin cobro automático). Los precios pueden ajustarse aquí sin tocar
// las pantallas.

export const PLAN_PRICES = {
  pro: 29,
  business: 79,
};

export const PRICE_NOTE =
  'Precios en USD, sin IVA. Todos los planes son de pago. La activación es manual: al crear tu cuenta solicitas el plan y un administrador lo activa y coordina el pago. No se realiza ningún cobro automático.';

export const NO_PLAN_LIMITS = { companies: 0, users: 0, invoicesPerMonth: 0, products: 0 };

export const PLAN_CATALOG = [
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

export const isPlanActive = (id) => Boolean(PLAN_BY_ID[id]);

export const planName = (id) => PLAN_BY_ID[id]?.name || 'Sin plan activo';

export const formatLimit = (value) => {
  if (typeof value !== 'number') return '—';
  if (value < 0) return 'Ilimitado';
  return value.toLocaleString('es-EC');
};

export const formatPrice = (value) => (Number(value) === 0 ? '$0' : `$${Number(value)}`);
