const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const TaxObligation = require('../models/TaxObligation');
const taxCalendar = require('../services/tax-calendar.service');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [tax-calendar] ${msg}`);
};

router.use(protect);
router.use(requireCompany);

const validateId = (req, res, next) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: 'ID de obligación inválido', code: 'INVALID_ID' });
  }
  next();
};

const customSchema = Joi.object({
  title: Joi.string().trim().min(2).max(200).required(),
  description: Joi.string().allow('').max(1000).optional(),
  type: Joi.string()
    .valid('iva', 'ats', 'retencion', 'renta', 'rimpe', 'laboral', 'municipal', 'otro')
    .default('otro'),
  dueDate: Joi.date().required(),
  amount: Joi.number().min(0).allow(null).optional(),
  formNumber: Joi.string().allow('').max(20).optional(),
  period: Joi.string().allow('').max(20).optional(),
  reference: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
});

const updateSchema = Joi.object({
  title: Joi.string().trim().min(2).max(200).optional(),
  description: Joi.string().allow('').max(1000).optional(),
  type: Joi.string().valid('iva', 'ats', 'retencion', 'renta', 'rimpe', 'laboral', 'municipal', 'otro').optional(),
  dueDate: Joi.date().optional(),
  amount: Joi.number().min(0).allow(null).optional(),
  formNumber: Joi.string().allow('').max(20).optional(),
  period: Joi.string().allow('').max(20).optional(),
  status: Joi.string().valid('pending', 'filed', 'paid', 'not_applicable').optional(),
  reference: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
}).min(1);

// ─────────────────────────────────────────────────────
// GET /summary — Próximos vencimientos (widget dashboard)
// ─────────────────────────────────────────────────────
router.get('/summary', async (req, res, next) => {
  try {
    const days = parseInt(req.query.days, 10) || 45;
    const data = await taxCalendar.getUpcoming(req.company, { days });
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json(data);
  } catch (error) { next(error); }
});

// ─────────────────────────────────────────────────────
// GET / — Calendario anual de obligaciones
// ─────────────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const now = taxCalendar.todayInTimeZone(req.company.timezone);
    const year = req.query.year !== undefined ? parseInt(req.query.year, 10) : now.getUTCFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ message: 'El año debe estar entre 2000 y 2100.', code: 'INVALID_YEAR' });
    }

    // Garantizamos las obligaciones generadas para el año y el anterior:
    // las de diciembre del año previo (IVA/ATS) y la renta del ejercicio
    // previo vencen dentro del año consultado.
    await taxCalendar.ensureYear(req.company, year - 1);
    await taxCalendar.ensureYear(req.company, year);

    const rangeStart = new Date(Date.UTC(year, 0, 1));
    const rangeEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
    const obligations = await TaxObligation.find({
      company: req.company._id,
      dueDate: { $gte: rangeStart, $lte: rangeEnd },
    })
      .sort({ dueDate: 1, _id: 1 })
      .lean();

    const { today, counts, next } = taxCalendar.buildSummary(obligations, req.company);
    const rucInfo = taxCalendar.getRucInfo(req.company);

    res.json({
      year,
      today,
      ruc: {
        digit: rucInfo.digit,
        dueDay: rucInfo.dueDay,
        personalized: rucInfo.personalized,
      },
      summary: { ...counts, next },
      obligations,
    });
  } catch (error) { next(error); }
});

// ─────────────────────────────────────────────────────
// POST / — Crear obligación personalizada
// ─────────────────────────────────────────────────────
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = customSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
          code: 'VALIDATION_ERROR',
        });
      }

      const dueDate = new Date(value.dueDate);
      if (Number.isNaN(dueDate.getTime())) {
        return res.status(400).json({ message: 'Fecha de vencimiento inválida.' });
      }

      const year = dueDate.getUTCFullYear();
      const ob = await TaxObligation.create({
        company: req.company._id,
        code: `CUSTOM-${new mongoose.Types.ObjectId()}`,
        year,
        period: value.period || `${year}`,
        type: value.type || 'otro',
        title: value.title,
        description: value.description || '',
        formNumber: value.formNumber || '',
        dueDate,
        amount: value.amount !== null && value.amount !== undefined ? value.amount : undefined,
        status: 'pending',
        reference: value.reference || '',
        notes: value.notes || '',
        custom: true,
        autoGenerated: false,
        createdBy: req.user._id,
        updatedBy: req.user._id,
      });

      log('info', `Obligación personalizada creada: ${ob.title} (${year})`);
      res.status(201).json(ob);
    } catch (error) { next(error); }
  }
);

// ─────────────────────────────────────────────────────
// PATCH /:id — Actualizar estado, fechas o datos
// ─────────────────────────────────────────────────────
router.patch(
  '/:id',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const ob = await TaxObligation.findOne({
        _id: req.params.id,
        company: req.company._id,
      });
      if (!ob) return res.status(404).json({ message: 'Obligación no encontrada.' });

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
          code: 'VALIDATION_ERROR',
        });
      }

      const allowed = [
        'title', 'description', 'type', 'dueDate', 'amount',
        'formNumber', 'period', 'reference', 'notes',
      ];
      for (const field of allowed) {
        if (value[field] !== undefined) ob[field] = value[field];
      }

      if (value.status && value.status !== ob.status) {
        ob.status = value.status;
        if (value.status === 'filed') {
          ob.filedAt = new Date();
          ob.paidAt = undefined;
        } else if (value.status === 'paid') {
          if (!ob.filedAt) ob.filedAt = new Date();
          ob.paidAt = new Date();
        } else {
          ob.filedAt = undefined;
          ob.paidAt = undefined;
        }
      }

      if (ob.dueDate) ob.year = new Date(ob.dueDate).getUTCFullYear();
      ob.updatedBy = req.user._id;
      await ob.save();

      res.json(ob);
    } catch (error) { next(error); }
  }
);

// ─────────────────────────────────────────────────────
// DELETE /:id — Eliminar obligación personalizada
// ─────────────────────────────────────────────────────
router.delete(
  '/:id',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const ob = await TaxObligation.findOne({
        _id: req.params.id,
        company: req.company._id,
      });
      if (!ob) return res.status(404).json({ message: 'Obligación no encontrada.' });
      if (!ob.custom) {
        return res.status(400).json({
          message: 'Las obligaciones automáticas no se eliminan. Puedes marcarlas como "No aplica".',
          code: 'AUTO_OBLIGATION',
        });
      }
      await ob.deleteOne();
      res.json({ message: 'Obligación eliminada.', id: req.params.id });
    } catch (error) { next(error); }
  }
);

module.exports = router;
