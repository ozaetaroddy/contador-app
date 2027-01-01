// config/plans.js
// Planes comerciales de ContadorApp y límites asociados.
// -1 significa ilimitado. Los límites se aplican por cuenta (empresas) y por
// empresa (comprobantes/mes, usuarios, productos).

const PLAN_LIMITS = {
  free: { invoicesPerMonth: 50, companies: 1, users: 1, products: 100 },
  pro: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 },
  business: { invoicesPerMonth: -1, companies: -1, users: -1, products: -1 },
};

const PLAN_KEYS = Object.keys(PLAN_LIMITS);

const limitsForPlan = (plan) => {
  const source = PLAN_LIMITS[plan] || PLAN_LIMITS.free;
  return {
    invoicesPerMonth: source.invoicesPerMonth,
    companies: source.companies,
    users: source.users,
    products: source.products,
  };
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
  limitsForPlan,
  isUnlimited,
  startOfCurrentMonth,
};
