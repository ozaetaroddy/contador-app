const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const controller = require('../controllers/factura.controller');
const Invoice = require('../models/Invoice');
const Retention = require('../models/Retention');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [factura.routes] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Middleware: validar ObjectId en params ──────────
// Evita que Mongoose lance CastError (500) cuando llega un ID basura.
const validateId = (paramName = 'id') => (req, res, next) => {
  const value = req.params[paramName];
  if (!mongoose.Types.ObjectId.isValid(value)) {
    return res.status(400).json({
      message: `El ID "${value}" no es válido`,
      code: 'INVALID_ID',
    });
  }
  next();
};

// ─── Middleware: auditoría ───────────────────────────
const audit = (action) => (req, res, next) => {
  log(
    'info',
    `[${shortId(req.company._id)}] ${action} → ${req.method} ${req.originalUrl} por ${req.user.email}`
  );
  next();
};

// ─── Rate limiters ───────────────────────────────────
// Emitir factura al SRI: cada llamada consume al SRI (firma, red, tiempo).
// 50/hora por usuario (admin sin límite).
const emitFacturaLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 50,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.user?.role === 'admin',
  message: {
    message: 'Demasiados intentos de emisión de facturas. Espera 1 hora o contacta al admin.',
    code: 'RATE_LIMIT_EMIT_FACTURA',
  },
});

// Emitir retención: más frecuente pero misma protección. 100/hora.
const emitRetencionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 100,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.user?.role === 'admin',
  message: {
    message: 'Demasiados intentos de emisión de retenciones. Espera 1 hora.',
    code: 'RATE_LIMIT_EMIT_RETENCION',
  },
});

// ─── Middlewares base ────────────────────────────────
router.use(protect);
router.use(requireCompany);

// ═══════════════════════════════════════════════════
// RETENCIONES (rutas específicas primero)
// ═══════════════════════════════════════════════════

// POST /api/facturas/retencion/:id
// Emite una retención al SRI. Requiere rol admin o accountant.
// Acepta body opcional con `force: true` para forzar reintento (bypass de stale).
router.post(
  '/retencion/:id',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  emitRetencionLimiter,
  audit('Emitir retención al SRI'),
  controller.emitirRetencionSRI
);

// GET /api/facturas/retencion/:id/check-sri
// Consulta el estado actual de la retención en el SRI (sin reenviar).
router.get(
  '/retencion/:id/check-sri',
  validateId(),
  (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    next();
  },
  controller.checkRetentionSriStatus
);

// GET /api/facturas/retencion/:id/xml
// Descarga el XML firmado de la retención (requiere certificado real).
router.get(
  '/retencion/:id/xml',
  validateId(),
  controller.downloadRetentionXml
);

// HEAD /api/facturas/retencion/:id
// Verifica existencia de la retención sin devolver body.
// 200 si existe, 404 si no, 400 si el ID es inválido.
router.head(
  '/retencion/:id',
  validateId(),
  async (req, res, next) => {
    try {
      const exists = await Retention.exists({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
      res.status(exists ? 200 : 404).end();
    } catch (error) {
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// FACTURAS
// ═══════════════════════════════════════════════════

// POST /api/facturas/emitir
// Emite una factura al SRI. Acepta dos modos:
//   1) `{ invoiceId }` en body → carga la factura de la BD y la emite (recomendado)
//   2) Payload SRI directo → compatibilidad con clientes legacy
// El controller detecta automáticamente el modo y persiste el resultado.
router.post(
  '/emitir',
  requireCompanyRole('admin', 'accountant'),
  emitFacturaLimiter,
  audit('Emitir factura al SRI'),
  controller.emitir
);

// POST /api/facturas/:invoiceId/emit
// Alias RESTful: emite una factura existente por ID. Útil para clientes REST
// (Postman, Swagger, futuras versiones del frontend). Inyecta `invoiceId`
// en el body y delega al mismo controller.
router.post(
  '/:invoiceId/emit',
  validateId('invoiceId'),
  requireCompanyRole('admin', 'accountant'),
  emitFacturaLimiter,
  audit('Emitir factura al SRI (RESTful)'),
  (req, res, next) => {
    // Normalizar body: puede venir undefined si no se envió nada
    req.body = { ...(req.body || {}), invoiceId: req.params.invoiceId };
    controller.emitir(req, res, next);
  }
);

// GET /api/facturas/:invoiceId/check-sri
// Consulta el estado actual de la factura en el SRI (sin reenviar).
router.get(
  '/:invoiceId/check-sri',
  validateId('invoiceId'),
  (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    next();
  },
  controller.checkInvoiceSriStatus
);

// GET /api/facturas/:invoiceId/xml
// Descarga el XML firmado de la factura (requiere autorización SRI).
router.get(
  '/:invoiceId/xml',
  validateId('invoiceId'),
  controller.downloadInvoiceXml
);

// HEAD /api/facturas/:invoiceId
// Verifica existencia de la factura sin devolver body.
// 200 si existe, 404 si no, 400 si el ID es inválido.
router.head(
  '/:invoiceId',
  validateId('invoiceId'),
  async (req, res, next) => {
    try {
      const exists = await Invoice.exists({
        _id: req.params.invoiceId,
        company: req.company._id,
        deletedAt: null,
      });
      res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
      res.status(exists ? 200 : 404).end();
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;