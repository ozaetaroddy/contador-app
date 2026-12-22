// middleware/admin.middleware.js
//
// IMPORTANTE: Todos los middlewares de este archivo deben usarse
// DESPUÉS de `protect` (que carga req.user) y, si verifican roles
// de empresa, DESPUÉS de `requireCompany` (que carga req.company
// y precalcula req.companyRole).

// ─── Constantes de roles ─────────────────────────────
const ROLES = {
  GLOBAL_ADMIN: 'admin',
  GLOBAL_ACCOUNTANT: 'accountant',
  COMPANY_OWNER: 'owner',
  COMPANY_ADMIN: 'admin',
  COMPANY_ACCOUNTANT: 'accountant',
  COMPANY_ASSISTANT: 'assistant',
};

// ─── Logger con marca ────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [auth] ${msg}`);
};

// IP real detrás de proxy (Render envía X-Forwarded-For)
const getClientIp = (req) => {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length > 0) return xf.split(',')[0].trim();
  return req.ip || req.connection?.remoteAddress || 'unknown';
};

// Contexto mínimo para logs de auditoría
const auditContext = (req) => ({
  userId: req.user?._id?.toString() || 'anon',
  role: req.user?.role || 'none',
  companyId: req.company?._id?.toString() || 'none',
  companyRole: req.companyRole || 'none',
  method: req.method,
  path: req.originalUrl,
  ip: getClientIp(req),
});

// Formatear lista de roles de forma legible: ['a','b','c'] → "a, b o c"
const formatRoles = (roles) => {
  if (roles.length === 0) return '';
  if (roles.length === 1) return roles[0];
  return `${roles.slice(0, -1).join(', ')} o ${roles.slice(-1)}`;
};

// ─── Helper: saber si el usuario es admin global ─────
const isUserGlobalAdmin = (user) => !!user && user.role === ROLES.GLOBAL_ADMIN;

// ─── Helper: obtener el rol del usuario en una empresa
//     Prefiere req.companyRole (ya calculado) si está disponible.
const getUserCompanyRole = (user, company, req = null) => {
  // 1. Usar el precalculado por company.middleware.js si existe
  if (req && req.companyRole) return req.companyRole;

  // 2. Fallback: calcular manualmente
  if (!user || !company) return null;
  const uid = user._id.toString();
  if (company.owner?.toString() === uid) return ROLES.COMPANY_OWNER;
  const members = Array.isArray(company.members) ? company.members : [];
  const member = members.find(
    (m) => m.user?.toString() === uid && m.active !== false
  );
  return member?.role || null;
};

// ─── Helper: saber si el usuario es owner de la empresa
const isUserOwner = (user, company, req = null) => {
  if (req && req.companyRole === ROLES.COMPANY_OWNER) return true;
  if (!user || !company) return false;
  return company.owner?.toString() === user._id.toString();
};

// ─── Helper: saber si el usuario tiene alguno de los roles
const hasCompanyRole = (user, company, allowedRoles, req = null) => {
  const role = getUserCompanyRole(user, company, req);
  if (!role) return false;
  if (role === ROLES.COMPANY_OWNER) return true; // owner siempre pasa
  return allowedRoles.includes(role);
};

// ─── Middleware: solo administrador GLOBAL ───────────
// Uso: router.use(protect, requireAdmin)
const requireAdmin = (req, res, next) => {
  if (!req.user) {
    const c = auditContext(req);
    log('warn', `401 sin auth → ${c.method} ${c.path} ip=${c.ip}`);
    return res.status(401).json({
      message: 'No autenticado. Inicia sesión.',
      code: 'NOT_AUTHENTICATED',
    });
  }

  if (req.user.active === false) {
    const c = auditContext(req);
    log('warn', `403 cuenta desactivada → user=${c.userId} ip=${c.ip}`);
    return res.status(403).json({
      message: 'Tu cuenta está desactivada. Contacta al administrador.',
      code: 'ACCOUNT_DISABLED',
    });
  }

  if (!req.user.role) {
    const c = auditContext(req);
    log('warn', `403 sin rol asignado → user=${c.userId} ip=${c.ip}`);
    return res.status(403).json({
      message: 'Tu cuenta no tiene un rol asignado. Contacta al administrador.',
      code: 'NO_ROLE',
    });
  }

  if (req.user.role !== ROLES.GLOBAL_ADMIN) {
    const c = auditContext(req);
    log(
      'warn',
      `403 rol insuficiente → user=${c.userId} role=${c.role} ` +
        `ruta=${c.method} ${c.path} ip=${c.ip}`
    );
    return res.status(403).json({
      message: 'Acceso denegado. Se requiere rol de administrador del sistema.',
      code: 'INSUFFICIENT_ROLE',
    });
  }

  return next();
};

// ─── Middleware: cualquiera de los roles GLOBALES ────
// Uso: requireAnyRole('admin', 'accountant')
const requireAnyRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: 'No autenticado. Inicia sesión.',
        code: 'NOT_AUTHENTICATED',
      });
    }
    if (req.user.active === false) {
      return res.status(403).json({
        message: 'Tu cuenta está desactivada.',
        code: 'ACCOUNT_DISABLED',
      });
    }
    if (!req.user.role) {
      return res.status(403).json({
        message: 'Tu cuenta no tiene un rol asignado.',
        code: 'NO_ROLE',
      });
    }
    if (!allowedRoles.includes(req.user.role)) {
      const c = auditContext(req);
      log(
        'warn',
        `403 rol insuficiente → user=${c.userId} role=${c.role} ` +
          `requiere=${allowedRoles.join('|')} ruta=${c.method} ${c.path}`
      );
      return res.status(403).json({
        message: `Acceso denegado. Roles permitidos: ${formatRoles(allowedRoles)}.`,
        code: 'INSUFFICIENT_ROLE',
      });
    }
    return next();
  };
};

// ─── Middleware: solo OWNER de la empresa activa ─────
// Requiere req.company (de requireCompany)
const requireCompanyOwner = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      message: 'No autenticado.',
      code: 'NOT_AUTHENTICATED',
    });
  }
  if (!req.company) {
    return res.status(400).json({
      message: 'Falta contexto de empresa. Usa requireCompany antes.',
      code: 'NO_COMPANY_CONTEXT',
    });
  }
  if (req.company.active === false) {
    return res.status(403).json({
      message: 'Esta empresa está desactivada.',
      code: 'COMPANY_DISABLED',
    });
  }

  if (!isUserOwner(req.user, req.company, req)) {
    const c = auditContext(req);
    log(
      'warn',
      `403 no es owner → user=${c.userId} company=${c.companyId} ` +
        `ruta=${c.method} ${c.path}`
    );
    return res.status(403).json({
      message:
        'Acceso denegado. Solo el propietario de la empresa puede realizar esta acción.',
      code: 'NOT_OWNER',
    });
  }
  return next();
};

// ─── Middleware: roles dentro de la empresa activa ───
// Uso: requireCompanyRole('admin', 'accountant')
// El owner SIEMPRE pasa.
const requireCompanyRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: 'No autenticado.',
        code: 'NOT_AUTHENTICATED',
      });
    }
    if (!req.company) {
      return res.status(400).json({
        message: 'Falta contexto de empresa. Usa requireCompany antes.',
        code: 'NO_COMPANY_CONTEXT',
      });
    }
    if (req.company.active === false) {
      return res.status(403).json({
        message: 'Esta empresa está desactivada.',
        code: 'COMPANY_DISABLED',
      });
    }

    // Usa req.companyRole (precalculado) o recalcula como fallback
    const role = getUserCompanyRole(req.user, req.company, req);

    if (!role) {
      const c = auditContext(req);
      log(
        'warn',
        `403 no miembro → user=${c.userId} company=${c.companyId} ip=${c.ip}`
      );
      return res.status(403).json({
        message: 'No eres miembro de esta empresa.',
        code: 'NOT_A_MEMBER',
      });
    }

    // El owner siempre tiene acceso
    if (role === ROLES.COMPANY_OWNER) return next();

    if (!allowedRoles.includes(role)) {
      const c = auditContext(req);
      log(
        'warn',
        `403 rol insuficiente en empresa → user=${c.userId} role=${role} ` +
          `requiere=${allowedRoles.join('|')} company=${c.companyId} ip=${c.ip}`
      );
      return res.status(403).json({
        message: `Acceso denegado. Roles permitidos en esta empresa: ${formatRoles(allowedRoles)}.`,
        code: 'INSUFFICIENT_ROLE',
      });
    }
    return next();
  };
};

// ─── Exports ─────────────────────────────────────────
module.exports = {
  ROLES,
  requireAdmin,
  requireAnyRole,
  requireCompanyOwner,
  requireCompanyRole,
  // Helpers para uso en controladores
  getUserCompanyRole,
  isUserGlobalAdmin,
  isUserOwner,
  hasCompanyRole,
};