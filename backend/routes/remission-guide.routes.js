const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const controller = require('../controllers/remission-guide.controller');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [remission-guide.routes] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Middleware base ─────────────────────────────────
router.use(protect);
router.use(requireCompany);

// ─── Validación de ObjectId en rutas con :id ─────────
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
const emitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Demasiados intentos de emisión al SRI. Espera 1 hora.',
    code: 'RATE_LIMIT_EMIT',
  },
  skip: (req) => req.user?.role === 'admin',
});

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

// GET /api/remission-guides
router.get('/', controller.list);

// HEAD /api/remission-guides/:id
router.head('/:id', validateIdParam(), async (req, res, next) => {
  try {
    const RemissionGuide = require('../models/RemissionGuide');
    const exists = await RemissionGuide.exists({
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

// GET /api/remission-guides/:id/xml
router.get('/:id/xml', validateIdParam(), controller.downloadXml);

// GET /api/remission-guides/:id/ride
router.get('/:id/ride', validateIdParam(), controller.downloadRide);

// GET /api/remission-guides/:id/check-sri
router.get('/:id/check-sri', validateIdParam(), controller.checkSriStatus);

// GET /api/remission-guides/:id
router.get('/:id', validateIdParam(), controller.getOne);

// ═══════════════════════════════════════════════════
// RUTAS DE ESCRITURA (admin / accountant)
// ═══════════════════════════════════════════════════

// POST /api/remission-guides
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Crear guía de remisión por ${req.user.email}`);
    next();
  },
  controller.create
);

// PUT /api/remission-guides/:id
router.put(
  '/:id',
  validateIdParam(),
  requireCompanyRole('admin', 'accountant'),
  (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Actualizar guía ${shortId(req.params.id)} por ${req.user.email}`);
    next();
  },
  controller.update
);

// POST /api/remission-guides/:id/emit
router.post(
  '/:id/emit',
  validateIdParam(),
  requireCompanyRole('admin', 'accountant'),
  emitLimiter,
  (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Emitir guía ${shortId(req.params.id)} al SRI por ${req.user.email}`);
    next();
  },
  controller.emitToSri
);

// POST /api/remission-guides/:id/cancel
router.post(
  '/:id/cancel',
  validateIdParam(),
  requireCompanyRole('admin', 'accountant'),
  cancelLimiter,
  (req, res, next) => {
    log('warn', `[${shortId(req.company._id)}] Cancelar guía ${shortId(req.params.id)} por ${req.user.email}`);
    next();
  },
  controller.cancel
);

// DELETE /api/remission-guides/:id
router.delete(
  '/:id',
  validateIdParam(),
  requireCompanyRole('admin'),
  (req, res, next) => {
    log('warn', `[${shortId(req.company._id)}] Eliminar guía ${shortId(req.params.id)} por ${req.user.email}`);
    next();
  },
  controller.remove
);

module.exports = router;
