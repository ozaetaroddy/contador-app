const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Account = require('../models/Account');

router.use(protect);
router.use(requireCompany);

const accountSchema = Joi.object({
  code: Joi.string().required(),
  name: Joi.string().required(),
  type: Joi.string().valid('activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto', 'costo').required(),
  level: Joi.number().optional(),
  parent: Joi.string().allow(null).optional(),
  isPostable: Joi.boolean().optional(),
});

// PLAN NIIF PARA PYMES PRECARGADO
const DEFAULT_PLAN = [
  // ACTIVO
  { code: '1', name: 'ACTIVO', type: 'activo', level: 1, isPostable: false },
  { code: '1.1', name: 'Activo Corriente', type: 'activo', level: 2, isPostable: false },
  { code: '1.1.01', name: 'Caja', type: 'activo', level: 3 },
  { code: '1.1.02', name: 'Bancos', type: 'activo', level: 3 },
  { code: '1.1.03', name: 'Cuentas por cobrar clientes', type: 'activo', level: 3 },
  { code: '1.1.04', name: 'IVA crédito tributario', type: 'activo', level: 3 },
  { code: '1.1.05', name: 'Inventario', type: 'activo', level: 3 },
  { code: '1.2', name: 'Activo No Corriente', type: 'activo', level: 2, isPostable: false },
  { code: '1.2.01', name: 'Propiedad, planta y equipo', type: 'activo', level: 3 },
  { code: '1.2.02', name: 'Depreciación acumulada', type: 'activo', level: 3 },
  // PASIVO
  { code: '2', name: 'PASIVO', type: 'pasivo', level: 1, isPostable: false },
  { code: '2.1', name: 'Pasivo Corriente', type: 'pasivo', level: 2, isPostable: false },
  { code: '2.1.01', name: 'Cuentas por pagar proveedores', type: 'pasivo', level: 3 },
  { code: '2.1.02', name: 'IVA débito fiscal', type: 'pasivo', level: 3 },
  { code: '2.1.03', name: 'Retenciones por pagar', type: 'pasivo', level: 3 },
  { code: '2.1.04', name: 'IESS por pagar', type: 'pasivo', level: 3 },
  { code: '2.1.05', name: 'Sueldos por pagar', type: 'pasivo', level: 3 },
  // PATRIMONIO
  { code: '3', name: 'PATRIMONIO', type: 'patrimonio', level: 1, isPostable: false },
  { code: '3.1.01', name: 'Capital social', type: 'patrimonio', level: 3 },
  { code: '3.1.02', name: 'Resultados acumulados', type: 'patrimonio', level: 3 },
  { code: '3.1.03', name: 'Resultado del ejercicio', type: 'patrimonio', level: 3 },
  // INGRESOS
  { code: '4', name: 'INGRESOS', type: 'ingreso', level: 1, isPostable: false },
  { code: '4.1.01', name: 'Ventas', type: 'ingreso', level: 3 },
  { code: '4.1.02', name: 'Servicios prestados', type: 'ingreso', level: 3 },
  // COSTOS
  { code: '5', name: 'COSTOS', type: 'costo', level: 1, isPostable: false },
  { code: '5.1.01', name: 'Costo de ventas', type: 'costo', level: 3 },
  // GASTOS
  { code: '6', name: 'GASTOS', type: 'gasto', level: 1, isPostable: false },
  { code: '6.1.01', name: 'Sueldos y salarios', type: 'gasto', level: 3 },
  { code: '6.1.02', name: 'Aportes IESS', type: 'gasto', level: 3 },
  { code: '6.1.03', name: 'Servicios básicos', type: 'gasto', level: 3 },
  { code: '6.1.04', name: 'Arrendamientos', type: 'gasto', level: 3 },
];

// Seed del plan de cuentas
router.post('/seed', async (req, res, next) => {
  try {
    const exists = await Account.countDocuments({ company: req.company._id });
    if (exists > 0) {
      return res.status(400).json({ message: 'Ya hay cuentas creadas para esta empresa' });
    }
    const accounts = DEFAULT_PLAN.map(a => ({ ...a, company: req.company._id }));
    const created = await Account.insertMany(accounts);
    res.status(201).json({ message: `Plan de cuentas creado (${created.length} cuentas)`, count: created.length });
  } catch (error) { next(error); }
});

router.post('/', async (req, res, next) => {
  try {
    const { error } = accountSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });
    const account = await Account.create({ ...req.body, company: req.company._id });
    res.status(201).json(account);
  } catch (error) {
    if (error.code === 11000) return res.status(400).json({ message: 'Ya existe una cuenta con ese código' });
    next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const accounts = await Account.find({ company: req.company._id }).sort({ code: 1 });
    res.json(accounts);
  } catch (error) { next(error); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const acc = await Account.findOne({ _id: req.params.id, company: req.company._id });
    if (!acc) return res.status(404).json({ message: 'Cuenta no encontrada' });
    Object.assign(acc, req.body);
    await acc.save();
    res.json(acc);
  } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const acc = await Account.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!acc) return res.status(404).json({ message: 'Cuenta no encontrada' });
    res.json({ message: 'Cuenta eliminada' });
  } catch (error) { next(error); }
});

module.exports = router;