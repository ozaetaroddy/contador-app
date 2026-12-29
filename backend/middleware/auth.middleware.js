// middleware/auth.middleware.js
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');

// ─── Validación temprana (falla rápido si falta la variable) ─
if (!process.env.JWT_SECRET) {
  console.error('❌ [auth] JWT_SECRET no está configurado. Los tokens no se podrán verificar.');
} else if (process.env.JWT_SECRET.length < 32) {
  console.warn(
    '⚠️ [auth] JWT_SECRET es demasiado corto (< 32 caracteres). En producción debería ser de al menos 64.'
  );
}

// ─── Logger con marca ────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [auth] ${msg}`);
};

// IP real: Express la resuelve usando "trust proxy" (no confiar en XFF crudo)
const getClientIp = (req) => {
  const ip = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown';
  return String(ip).replace(/^::ffff:/, '');
};

// ¿El token fue emitido antes del último cambio de contraseña?
// `iat` tiene precisión de segundos: comparamos contra floor(changedAt/1000),
// permitiendo el token emitido en el mismo segundo del cambio.
const isTokenOlderThanPasswordChange = (decoded, user) => {
  if (!decoded?.iat || !user?.passwordChangedAt) return false;
  const changedMs = new Date(user.passwordChangedAt).getTime();
  if (!Number.isFinite(changedMs)) return false;
  return decoded.iat < Math.floor(changedMs / 1000);
};

// ─── Extraer y validar el header Authorization ───────
// Devuelve { token } o { error, status, message }
const extractToken = (req) => {
  const header = req.headers.authorization;
  if (!header) {
    return {
      error: true,
      status: 401,
      message: 'No autenticado. Falta el header Authorization.',
    };
  }
  const parts = header.split(' ');
  if (parts.length !== 2) {
    return {
      error: true,
      status: 401,
      message: 'Formato de Authorization inválido. Usa: Bearer <token>.',
    };
  }
  const [scheme, token] = parts;
  if (scheme.toLowerCase() !== 'bearer') {
    return {
      error: true,
      status: 401,
      message: 'Esquema de autenticación no soportado. Usa Bearer.',
    };
  }
  if (!token || token.length < 10) {
    return { error: true, status: 401, message: 'Token vacío o inválido.' };
  }
  return { token };
};

// ─── Verificar y decodificar el JWT con distinción de errores ─
const verifyToken = (token) => {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
    return { decoded };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return {
        error: true,
        status: 401,
        message: 'El token ha expirado. Inicia sesión nuevamente.',
        code: 'TOKEN_EXPIRED',
      };
    }
    if (err instanceof jwt.NotBeforeError) {
      return {
        error: true,
        status: 401,
        message: 'El token aún no es válido (nbf).',
        code: 'TOKEN_NOT_ACTIVE',
      };
    }
    if (err instanceof jwt.JsonWebTokenError) {
      return {
        error: true,
        status: 401,
        message: 'Token inválido.',
        code: 'INVALID_TOKEN',
      };
    }
    return {
      error: true,
      status: 401,
      message: 'No se pudo verificar el token.',
      code: 'TOKEN_VERIFY_FAILED',
    };
  }
};

// ─── Cargar el usuario desde la BD sin campos sensibles ──
const loadUser = async (userId) => {
  // Validar ObjectId antes de consultar (evita CastError)
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return { error: true, reason: 'invalid_id' };
  }
  // Excluir campos sensibles (aunque p12 está en Company, por si hay datos viejos)
  // e incluir passwordChangedAt (select:false) para validar revocación de tokens.
  const user = await User.findOne({ _id: userId, deletedAt: null })
    .select('-password -p12Encrypted -p12PasswordEncrypted +passwordChangedAt');
  if (!user) return { error: true, reason: 'not_found' };
  return { user };
};

// ─── Middleware principal ────────────────────────────
const protect = async (req, res, next) => {
  // 1. Extraer token del header
  const extracted = extractToken(req);
  if (extracted.error) {
    const ip = getClientIp(req);
    log('warn', `401 ${extracted.message} → ${req.method} ${req.originalUrl} ip=${ip}`);
    return res.status(extracted.status).json({
      message: extracted.message,
      code: 'MISSING_TOKEN',
    });
  }

  // 2. Verificar JWT
  const verified = verifyToken(extracted.token);
  if (verified.error) {
    const ip = getClientIp(req);
    log(
      'warn',
      `401 ${verified.message} (${verified.code}) → ${req.method} ${req.originalUrl} ip=${ip}`
    );
    return res.status(verified.status).json({
      message: verified.message,
      code: verified.code,
    });
  }

  // 3. Verificar que el payload tenga el id esperado
  const decoded = verified.decoded;
  if (!decoded || !decoded.id) {
    const ip = getClientIp(req);
    log('warn', `401 token sin campo id → ${req.method} ${req.originalUrl} ip=${ip}`);
    return res.status(401).json({
      message: 'Token inválido: falta identidad.',
      code: 'INVALID_TOKEN_PAYLOAD',
    });
  }

  // 4. Cargar usuario desde la BD
  let loaded;
  try {
    loaded = await loadUser(decoded.id);
  } catch (dbErr) {
    log('error', `Error consultando usuario: ${dbErr.message}`);
    return res.status(500).json({ message: 'Error interno autenticando al usuario.' });
  }

  if (loaded.error) {
    const ip = getClientIp(req);
    const msg =
      loaded.reason === 'invalid_id'
        ? 'Token inválido: identidad malformada.'
        : 'La cuenta del usuario ya no existe.';
    log('warn', `401 ${msg} → user=${decoded.id} ip=${ip}`);
    return res.status(401).json({
      message: msg,
      code: loaded.reason === 'invalid_id' ? 'INVALID_TOKEN_PAYLOAD' : 'USER_NOT_FOUND',
    });
  }

  const user = loaded.user;

  // 4.1 Rechazar tokens emitidos antes del último cambio de contraseña
  if (isTokenOlderThanPasswordChange(decoded, user)) {
    const ip = getClientIp(req);
    log('warn', `401 token revocado por cambio de contraseña → user=${user._id} ip=${ip}`);
    return res.status(401).json({
      message: 'Tu sesión expiró porque la contraseña cambió. Inicia sesión nuevamente.',
      code: 'TOKEN_REVOKED',
    });
  }

  // 5. Rechazar cuentas desactivadas
  if (user.active === false) {
    const ip = getClientIp(req);
    log('warn', `403 cuenta desactivada → user=${user._id} ip=${ip}`);
    return res.status(403).json({
      message: 'Tu cuenta está desactivada. Contacta al administrador.',
      code: 'ACCOUNT_DISABLED',
    });
  }

  // 6. Rechazar usuarios sin rol (datos incompletos)
  if (!user.role) {
    const ip = getClientIp(req);
    log('warn', `403 usuario sin rol → user=${user._id} ip=${ip}`);
    return res.status(403).json({
      message: 'Tu cuenta no tiene un rol asignado. Contacta al administrador.',
      code: 'NO_ROLE',
    });
  }

  // 7. Adjuntar al request
  req.user = user;
  req.token = extracted.token; // útil para logout/blacklist futuro
  req.tokenDecoded = decoded; // útil para exp, iat

  // 8. next() FUERA del try/catch principal
  //    Así, si un middleware posterior lanza error, NO se convierte en 401
  return next();
};

// ─── Optional auth: para rutas públicas que mejoran con login ─
// Ej: portal del cliente puede mostrar más datos si el user está logueado
const optionalAuth = async (req, res, next) => {
  if (!req.headers.authorization) return next();

  const extracted = extractToken(req);
  if (extracted.error) return next(); // ignorar silenciosamente

  const verified = verifyToken(extracted.token);
  if (verified.error) return next();

  if (!verified.decoded?.id) return next();

  try {
    const loaded = await loadUser(verified.decoded.id);
    if (
      !loaded.error &&
      loaded.user.active !== false &&
      loaded.user.role &&
      !isTokenOlderThanPasswordChange(verified.decoded, loaded.user)
    ) {
      req.user = loaded.user;
      req.token = extracted.token;
      req.tokenDecoded = verified.decoded;
    }
  } catch (_) {
    // silencioso
  }
  return next();
};

// ─── Helper: firmar tokens (evita duplicar en auth.routes.js) ─
const signToken = (userId, options = {}) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET no configurado');
  }
  const payload = { id: userId.toString() };
  if (Number.isFinite(options.sessionStart)) {
    payload.sessionStart = Math.floor(options.sessionStart);
  }
  return jwt.sign(payload, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: options.expiresIn || process.env.JWT_EXPIRES_IN || '7d',
  });
};

// ─── Exports ─────────────────────────────────────────
module.exports = { protect, optionalAuth, signToken };