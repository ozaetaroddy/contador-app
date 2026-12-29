const express = require('express');
const router = express.Router();
const Joi = require('joi');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const {
  consultarRucSRI,
  consultarIdentificacionSRI,
  consultarComprobanteSRI,
  SriConsultaError,
  normalizeClaveAcceso,
} = require('../services/sri-consulta.service');
const {
  verificarCuentaSriPortal,
  SriPortalError,
} = require('../services/sri-portal.service');

const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`[sri.routes] ${prefix} ${msg}`);
};

const consultaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Demasiadas consultas al SRI. Espera unos minutos antes de intentar nuevamente.',
    code: 'RATE_LIMIT_SRI',
  },
});

const comprobanteBodySchema = Joi.object({
  claveAcceso: Joi.string().allow('').max(80).optional(),
  numeroAutorizacion: Joi.string().allow('').max(80).optional(),
}).or('claveAcceso', 'numeroAutorizacion');

// Límite estricto: cada intento implica autenticarse en el portal del SRI.
const portalVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  keyGenerator: (req) => `portal-sri:${req.user?._id?.toString() || req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message:
      'Demasiados intentos de verificación con SRI en Línea. Espera 15 minutos antes de intentar nuevamente.',
    code: 'RATE_LIMIT_SRI_PORTAL',
  },
});

const portalVerifySchema = Joi.object({
  identificacion: Joi.string()
    .trim()
    .pattern(/^\d{10}$|^\d{13}$/)
    .required()
    .messages({
      'string.pattern.base': 'Ingresa un RUC de 13 dígitos o una cédula de 10 dígitos.',
      'string.empty': 'Ingresa tu RUC o cédula del SRI.',
      'any.required': 'Ingresa tu RUC o cédula del SRI.',
    }),
  password: Joi.string().min(1).max(64).required().messages({
    'string.empty': 'Ingresa la clave de tu cuenta del SRI.',
    'any.required': 'Ingresa la clave de tu cuenta del SRI.',
    'string.max': 'La clave del SRI no puede superar los 64 caracteres.',
  }),
});

const sendSriError = (res, err) => {
  if (err instanceof SriConsultaError) {
    return res.status(err.status || 502).json({
      message: err.message,
      code: err.code,
      ...(err.details || {}),
    });
  }
  return null;
};

router.use(protect);
router.use(requireCompany);

// ─── GET /api/sri/ruc/:ruc — Datos del contribuyente por RUC ──
router.get('/ruc/:ruc', consultaLimiter, async (req, res, next) => {
  try {
    const data = await consultarRucSRI(req.params.ruc);
    log('info', `Consulta RUC ${data.ruc}: ${data.razonSocial}`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json(data);
  } catch (err) {
    if (sendSriError(res, err)) return;
    next(err);
  }
});

// ─── GET /api/sri/identificacion/:identificacion — Cédula o RUC ──
router.get('/identificacion/:identificacion', consultaLimiter, async (req, res, next) => {
  try {
    const data = await consultarIdentificacionSRI(req.params.identificacion);
    log(
      'info',
      `Consulta ${data.tipoIdentificacion === '05' ? 'cédula' : 'RUC'} ${data.identificacion}: ${data.razonSocial}`
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json(data);
  } catch (err) {
    if (sendSriError(res, err)) return;
    next(err);
  }
});

// ─── GET /api/sri/comprobante/:claveAcceso — Comprobante autorizado ──
router.get('/comprobante/:claveAcceso', consultaLimiter, async (req, res, next) => {
  try {
    const clave = normalizeClaveAcceso(req.params.claveAcceso);
    const data = await consultarComprobanteSRI(clave);
    log(
      'info',
      `Consulta comprobante ${data.comprobante?.numero || clave.slice(-9)} (${data.estado})`
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json(data);
  } catch (err) {
    if (sendSriError(res, err)) return;
    next(err);
  }
});

// ─── POST /api/sri/comprobante — Consulta por número de autorización ──
router.post('/comprobante', consultaLimiter, async (req, res, next) => {
  try {
    const { error, value } = comprobanteBodySchema.validate(req.body || {}, {
      abortEarly: false,
    });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
        code: 'VALIDATION_ERROR',
      });
    }
    const clave = normalizeClaveAcceso(
      value.claveAcceso || value.numeroAutorizacion
    );
    const data = await consultarComprobanteSRI(clave);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json(data);
  } catch (err) {
    if (sendSriError(res, err)) return;
    next(err);
  }
});

// ─── POST /api/sri/portal/verify — Verificar cuenta SRI en Línea ──
// La clave SRI se usa solo durante esta solicitud: no se guarda ni se registra.
router.post('/portal/verify', portalVerifyLimiter, async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  try {
    const { error, value } = portalVerifySchema.validate(req.body || {}, {
      abortEarly: false,
    });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
        code: 'VALIDATION_ERROR',
      });
    }
    const data = await verificarCuentaSriPortal({
      identificacion: value.identificacion,
      password: value.password,
      company: req.company,
    });
    log(
      'info',
      `Verificación SRI en Línea (empresa ${req.company?._id}): ${data.comparacion.coincidencias}/${data.comparacion.totalCampos} campos coinciden, ${data.comparacion.diferencias} diferencias`
    );
    res.json(data);
  } catch (err) {
    if (err instanceof SriPortalError) {
      return res.status(err.status || 502).json({
        message: err.message,
        code: err.code,
        ...(err.details || {}),
      });
    }
    next(err);
  }
});

module.exports = router;
