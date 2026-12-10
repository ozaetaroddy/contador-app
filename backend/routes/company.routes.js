const express = require('express');
const router = express.Router();
const Joi = require('joi');
const Company = require('../models/Company');
const { protect } = require('../middleware/auth.middleware');

router.use(protect);

const companySchema = Joi.object({
  ruc: Joi.string().length(13).required(),
  razonSocial: Joi.string().max(300).required(),
  nombreComercial: Joi.string().max(300).allow('').optional(),
  dirMatriz: Joi.string().max(300).required(),
  establecimiento: Joi.string().length(3).default('001'),
  puntoEmision: Joi.string().length(3).default('001'),
  direccionEstablecimiento: Joi.string().max(300).allow('').optional(),
  obligadoContabilidad: Joi.boolean().default(true),
  regimen: Joi.string().valid('general', 'rimpe_emprendedor', 'rimpe_negocio_popular', 'rise').optional(),
  color: Joi.string().optional(),
});

// Listar mis empresas
router.get('/', async (req, res, next) => {
  try {
    const companies = await Company.find({
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    }).sort({ createdAt: -1 });
    res.json(companies);
  } catch (error) {
    next(error);
  }
});

// Crear empresa
router.post('/', async (req, res, next) => {
  try {
    const { error } = companySchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const exists = await Company.findOne({ ruc: req.body.ruc });
    if (exists) return res.status(400).json({ message: 'Ya existe una empresa con ese RUC' });

    const company = await Company.create({
      ...req.body,
      owner: req.user._id,
      members: [{ user: req.user._id, role: 'owner' }],
    });
    res.status(201).json(company);
  } catch (error) {
    next(error);
  }
});

// Obtener una empresa
router.get('/:id', async (req, res, next) => {
  try {
    const company = await Company.findOne({
      _id: req.params.id,
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });
    res.json(company);
  } catch (error) {
    next(error);
  }
});

// Actualizar empresa
router.put('/:id', async (req, res, next) => {
  try {
    const company = await Company.findOne({
      _id: req.params.id,
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    const { error } = companySchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    Object.assign(company, req.body);
    await company.save();
    res.json(company);
  } catch (error) {
    next(error);
  }
});
const { requireRole } = require('../middleware/role.middleware');
// Eliminar empresa (solo owner)
router.delete('/:id', protect, requireRole('owner'), async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, owner: req.user._id });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada o no eres el dueño' });
    await company.deleteOne();
    res.json({ message: 'Empresa eliminada' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;