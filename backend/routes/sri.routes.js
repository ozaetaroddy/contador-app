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

module.exports = router;
