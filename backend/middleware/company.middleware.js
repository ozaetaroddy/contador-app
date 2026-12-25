// middleware/company.middleware.js
//
// Uso:
//   router.use(protect, requireCompany)          // protege todo el router
//   router.get('/x', protect, requireCompany)    // protege una ruta
//
// Fuente del companyId (en este orden de prioridad):
//   1. Header  X-Company-Id
//   2. Query   ?companyId=xxx  (útil para descargas PDF/XML)
//   3. Body    body.companyId  (útil para POST sin header)

const mongoose = require('mongoose');
const Company = require('../models/Company');

// ─── Logger con marca ────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [company] ${msg}`);
};

// IP real detrás de proxy: Express resuelve req.ip según "trust proxy",
// evitando confiar en un X-Forwarded-For manipulado por el cliente.
const getClientIp = (req) => {
  return req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown';
};

// ─── Extraer companyId de múltiples fuentes ──────────
const extractCompanyId = (req) => {
  // 1. Header (preferido)
  let raw = req.headers['x-company-id'];
  if (Array.isArray(raw)) raw = raw[0]; // si llegan duplicados, tomar el primero
  if (raw && typeof raw === 'string' && raw.trim()) return raw.trim();

  // 2. Query string (fallback para descargas)
  if (req.query?.companyId && typeof req.query.companyId === 'string') {
    return req.query.companyId.trim();
  }

  // 3. Body (fallback para POST sin header)
  if (req.body?.companyId && typeof req.body.companyId === 'string') {
    return req.body.companyId.trim();
  }

  return null;
};

// ─── Calcular el rol del usuario en una empresa ──────
// Retorna: 'owner' | 'admin' | 'accountant' | 'assistant' | null
const resolveCompanyRole = (userId, company) => {
  if (!userId || !company) return null;
  const uid = userId.toString();
  if (company.owner?.toString() === uid) return 'owner';
  const member = (company.members || []).find(
    (m) => m.user?.toString() === uid && m.active !== false
  );
  return member?.role || null;
};

// ─── Middleware principal ────────────────────────────
const requireCompany = async (req, res, next) => {
  const ip = getClientIp(req);
  const path = `${req.method} ${req.originalUrl}`;

  // 1. Verificar que `protect` ya se haya ejecutado
  if (!req.user) {
    log('error', `requireCompany sin protect → ${path} ip=${ip}`);
    return res.status(401).json({
      message: 'No autenticado. Falta ejecutar protect antes de requireCompany.',
      code: 'NO_USER_CONTEXT',
    });
  }

  // 2. Cache dentro del request (evita doble query si hay middleware duplicado)
  if (req.company) {
    return next();
  }

  // 3. Extraer companyId
  const companyId = extractCompanyId(req);
  if (!companyId) {
    log('warn', `400 falta companyId → user=${req.user._id} ${path} ip=${ip}`);
    return res.status(400).json({
      message: 'Debes indicar la empresa activa. Envía el header X-Company-Id.',
      code: 'MISSING_COMPANY',
    });
  }

  // 4. Validar que sea un ObjectId (evita CastError 500)
  if (!mongoose.Types.ObjectId.isValid(companyId)) {
    log('warn', `400 ObjectId inválido → user=${req.user._id} id=${companyId} ip=${ip}`);
    return res.status(400).json({
      message: 'El ID de empresa no es válido.',
      code: 'INVALID_COMPANY_ID',
    });
  }

  // 5. Cargar la empresa con proyección explícita
  //    - Excluye `certificado.p12Encrypted` y `certificado.p12PasswordEncrypted`
  //      (tienen select:false, pero ser explícito es más seguro si el schema cambia)
  let company;
  try {
    company = await Company.findById(companyId).select(
      '-certificado.p12Encrypted -certificado.p12PasswordEncrypted'
    );
  } catch (dbErr) {
    log('error', `Error consultando empresa ${companyId}: ${dbErr.message}`);
    return res.status(500).json({ message: 'Error interno consultando la empresa.' });
  }

  // 6. Distinguir "no existe" (404) de "sin acceso" (403)
  if (!company) {
    log(
      'warn',
      `404 empresa inexistente → user=${req.user._id} id=${companyId} ip=${ip}`
    );
    return res.status(404).json({
      message: 'La empresa no existe o fue eliminada.',
      code: 'COMPANY_NOT_FOUND',
    });
  }

  // 7. Rechazar empresas desactivadas (soft delete)
  if (company.active === false) {
    log(
      'warn',
      `403 empresa inactiva → user=${req.user._id} id=${companyId} ip=${ip}`
    );
    return res.status(403).json({
      message: 'Esta empresa está desactivada.',
      code: 'COMPANY_DISABLED',
    });
  }

  // 8. Verificar membresía y calcular el rol
  const role = resolveCompanyRole(req.user._id, company);
  if (!role) {
    log(
      'warn',
      `403 sin membresía → user=${req.user._id} company=${companyId} ip=${ip} ruta=${path}`
    );
    return res.status(403).json({
      message: 'No tienes acceso a esta empresa.',
      code: 'NOT_A_MEMBER',
    });
  }

  // 9. Adjuntar al request
  req.company = company;
  req.companyRole = role; // 'owner' | 'admin' | 'accountant' | 'assistant'
  req.companyId = company._id.toString();

  return next();
};

// ─── Helper: verificar empresa por ID arbitrario ─────
// Útil en controladores que manejan múltiples empresas (ej: transferir factura)
const loadCompanyById = async (userId, companyId) => {
  if (!mongoose.Types.ObjectId.isValid(companyId)) return null;
  const company = await Company.findById(companyId).select(
    '-certificado.p12Encrypted -certificado.p12PasswordEncrypted'
  );
  if (!company) return null;
  const role = resolveCompanyRole(userId, company);
  if (!role) return null;
  return { company, role };
};

// ─── Exports ─────────────────────────────────────────
module.exports = {
  requireCompany,
  loadCompanyById,
  resolveCompanyRole,
};