const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Retention = require('../models/Retention');
const Sequence = require('../models/Sequence');

router.use(protect);
router.use(requireCompany);

const retentionSchema = Joi.object({
  date: Joi.date().required(),
  contact: Joi.string().required(),
  invoiceRef: Joi.object({
    number: Joi.string().required(),
    date: Joi.date().required(),
    type: Joi.string().optional(),
  }).required(),
  rentRetentions: Joi.array().items(Joi.object({
    codigo: Joi.string().required(),
    baseImponible: Joi.number().min(0).required(),
    porcentaje: Joi.number().min(0).max(100).required(),
    valor: Joi.number().min(0).required(),
  })).default([]),
  ivaRetentions: Joi.array().items(Joi.object({
    codigo: Joi.string().required(),
    baseImponible: Joi.number().min(0).required(),
    porcentaje: Joi.number().min(0).max(100).required(),
    valor: Joi.number().min(0).required(),
  })).default([]),
});

const { requireCompany } = require('../middleware/company.middleware');
const { requireRole } = require('../middleware/role.middleware');
router.post('/', protect, requireCompany, requireRole('owner', 'admin', 'accountant'), async (req, res) => {
  try {
    const { error } = retentionSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Secuencial
    const seq = await Sequence.findOneAndUpdate(
      { company: req.company._id, documentType: 'RETENCION' },
      { $inc: { value: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const number = `${req.company.establecimiento}-${req.company.puntoEmision}-${seq.value.toString().padStart(9, '0')}`;

    const totalRetenido = [
      ...(req.body.rentRetentions || []),
      ...(req.body.ivaRetentions || []),
    ].reduce((sum, r) => sum + (r.valor || 0), 0);

    const retention = await Retention.create({
      ...req.body,
      company: req.company._id,
      number,
      totalRetenido: Number(totalRetenido.toFixed(2)),
    });

    res.status(201).json(retention);
  } catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const filter = { company: req.company._id };
    const data = await Retention.find(filter)
      .populate('contact', 'name taxId')
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await Retention.countDocuments(filter);
    res.json({ data, total });
  } catch (error) { next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const r = await Retention.findOne({ _id: req.params.id, company: req.company._id }).populate('contact');
    if (!r) return res.status(404).json({ message: 'Retención no encontrada' });
    res.json(r);
  } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const r = await Retention.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!r) return res.status(404).json({ message: 'Retención no encontrada' });
    res.json({ message: 'Retención eliminada' });
  } catch (error) { next(error); }
});

module.exports = router;