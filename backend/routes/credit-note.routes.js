const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const controller = require('../controllers/credit-note.controller');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [credit-note.routes] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Middleware base ─────────────────────────────────
router.use(protect);
router.use(requireCompany);

// ─── Validación de ObjectId en rutas con :id ─────────
// Evita que Mongoose lance CastError (500) cuando llega un ID basura.
const validateIdParam = (paramName = 'id') => (req, res, next) => {
  const value = req.params[paramName];
  if (!mongoose.Types.ObjectId.isValid(value)) {
    return res.status(400).json({
      message: `El ID "${value}" no es válido`,
      code: 'INVALID_ID',
    });
  }
  next();
};

// ─── Rate limiters ───────────────────────────────────
// Emisión al SRI: cada llamada cuesta (firma, red, timeout). 20/hora por IP.
const emitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Demasiados intentos de emisión al SRI. Espera 1 hora.',
    code: 'RATE_LIMIT_EMIT',
  },
  skip: (req) => req.user?.role === 'admin', // admin puede emitir más
});

// Cancelación: barata pero protegida contra abuso. 100/hora.
const cancelLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Demasiadas cancelaciones. Espera 1 hora.',
    code: 'RATE_LIMIT_CANCEL',
  },
});

// ═══════════════════════════════════════════════════
// RUTAS DE LECTURA (todos los miembros)
// ═══════════════════════════════════════════════════

// GET /api/credit-notes
// Lista con filtros: sriStatus, from, to, contact, invoice, includeDeleted, page, limit
router.get('/', controller.list);

// HEAD /api/credit-notes/:id
// Verifica existencia sin descargar el JSON (útil antes de mostrar el botón de emitir)
router.head('/:id', validateIdParam(), async (req, res, next) => {
  try {
    const CreditNote = require('../models/CreditNote');
    const exists = await CreditNote.exists({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.status(exists ? 200 : 404).end();
  } catch (error) {
    next(error);
  }
});

// GET /api/credit-notes/:id
// Detalle completo con contacto e invoice populados
router.get('/:id', validateIdParam(), controller.getOne);

// GET /api/credit-notes/:id/xml
// Descarga el XML firmado por el SRI (usa .select('+xmlFirmado'))
router.get('/:id/xml', validateIdParam(), controller.downloadXml);

// GET /api/credit-notes/:id/ride
// Descarga el RIDE (PDF) de la nota de crédito
// Funciona aunque la nota no esté autorizada (muestra "PENDIENTE" en el PDF)
router.get('/:id/ride', validateIdParam(), controller.downloadRide);

// GET /api/credit-notes/:id/check-sri
// Consulta el estado actual en el SRI (sin reenviar)
router.get('/:id/check-sri', validateIdParam(), controller.checkSriStatus);

// ═══════════════════════════════════════════════════
// RUTAS DE ESCRITURA (admin / accountant)
// ═══════════════════════════════════════════════════

// POST /api/credit-notes
// Crea una nueva nota de crédito (valida saldo, motivo, ítems, restaura stock si aplica)
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Crear NC por ${req.user.email}`);
    next();
  },
  controller.create
);

// POST /api/credit-notes/:id/emit
// Envía al SRI. Con rate limit para no saturar el servicio.
router.post(
  '/:id/emit',
  validateIdParam(),
  requireCompanyRole('admin', 'accountant'),
  emitLimiter,
  (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Emitir NC ${shortId(req.params.id)} al SRI por ${req.user.email}`);
    next();
  },
  controller.emitToSri
);

// POST /api/credit-notes/:id/cancel
// Anula la nota ANTES de que sea autorizada (soft delete + sriStatus: 'cancelled')
router.post(
  '/:id/cancel',
  validateIdParam(),
  requireCompanyRole('admin', 'accountant'),
  cancelLimiter,
  (req, res, next) => {
    log('warn', `[${shortId(req.company._id)}] Cancelar NC ${shortId(req.params.id)} por ${req.user.email}`);
    next();
  },
  controller.cancel
);

// DELETE /api/credit-notes/:id
// Elimina físicamente (solo notas NO autorizadas y NO canceladas)
router.delete(
  '/:id',
  validateIdParam(),
  requireCompanyRole('admin'),
  (req, res, next) => {
    log('warn', `[${shortId(req.company._id)}] Eliminar NC ${shortId(req.params.id)} por ${req.user.email}`);
    next();
  },
  controller.remove
);

module.exports = router;