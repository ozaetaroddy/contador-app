// config/plans.js
// Planes comerciales de ContadorApp y límites asociados.
// Todos los planes son de pago. -1 significa ilimitado. Los límites se aplican
// por cuenta (empresas) y por empresa (comprobantes/mes, usuarios, productos).
// Una cuenta sin plan activo (plan null o legado) tiene límites en cero.

const PLAN_LIMITS = {
  pro: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 },
  business: { invoicesPerMonth: -1, companies: -1, users: -1, products: -1 },
};

const EMPTY_LIMITS = { invoicesPerMonth: 0, companies: 0, users: 0, products: 0 };

const PLAN_KEYS = Object.keys(PLAN_LIMITS);

const isPlanActive = (plan) => Boolean(PLAN_LIMITS[plan]);

const limitsForPlan = (plan) => {
  const source = PLAN_LIMITS[plan];
  if (!source) return { ...EMPTY_LIMITS };
  return {
    invoicesPerMonth: source.invoicesPerMonth,
    companies: source.companies,
    users: source.users,
    products: source.products,
  };
};

/**
 * Resuelve el plan efectivo de un usuario. Los administradores globales tienen
 * acceso total aunque su cuenta no tenga un plan comercial asignado.
 */
const resolvePlan = (plan, role) => {
  if (PLAN_LIMITS[plan]) return plan;
  if (role === 'admin') return 'business';
  return null;
};

const isUnlimited = (limit) => typeof limit === 'number' && limit < 0;

/**
 * Devuelve el inicio del mes calendario actual en hora de Ecuador (UTC-5).
 * Ecuador no aplica horario de verano, por lo que el primer día del mes
 * equivale a las 05:00 UTC.
 */
const startOfCurrentMonth = (now = new Date()) => {
  const ecuador = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  return new Date(Date.UTC(ecuador.getUTCFullYear(), ecuador.getUTCMonth(), 1, 5, 0, 0, 0));
};

module.exports = {
  PLAN_LIMITS,
  PLAN_KEYS,
  EMPTY_LIMITS,
  isPlanActive,
  limitsForPlan,
  resolvePlan,
  isUnlimited,
  startOfCurrentMonth,
};
