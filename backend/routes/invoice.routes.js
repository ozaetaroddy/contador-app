const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const Invoice = require('../models/Invoice');
const Joi = require('joi');

// Todas las rutas requieren autenticación
router.use(protect);

const invoiceSchema = Joi.object({
  type: Joi.string().valid('purchase', 'sale').required(),
  number: Joi.string().required(),
  date: Joi.date().required(),
  dueDate: Joi.date().optional(),
  contact: Joi.string().required(), // ID del contacto
  items: Joi.array().items(Joi.object({
    description: Joi.string().required(),
    quantity: Joi.number().min(1).required(),
    unitPrice: Joi.number().min(0).required(),
    taxRate: Joi.number().min(0).default(0)
  })).min(1).required(),
  notes: Joi.string().allow('').optional(),
});

// Calcular totales automáticamente
const calculateTotals = (items) => {
  let subtotal = 0;
  let taxTotal = 0;
  items.forEach(item => {
    const lineTotal = item.quantity * item.unitPrice;
    const lineTax = lineTotal * (item.taxRate / 100);
    subtotal += lineTotal;
    taxTotal += lineTax;
  });
  return { subtotal, taxTotal, total: subtotal + taxTotal };
};

// Crear factura
router.post('/', async (req, res, next) => {
  try {
    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const { subtotal, taxTotal, total } = calculateTotals(req.body.items);
    const invoice = await Invoice.create({
      ...req.body,
      user: req.user._id,
      subtotal,
      taxTotal,
      total
    });
    res.status(201).json(invoice);
  } catch (error) {
    next(error);
  }
});

// Listar facturas con filtros y paginación
router.get('/', async (req, res, next) => {
  try {
    const { type, status, page = 1, limit = 10 } = req.query;
    const filter = { user: req.user._id };
    if (type) filter.type = type;
    if (status) filter.status = status;

    const invoices = await Invoice.find(filter)
      .populate('contact', 'name type')
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    const total = await Invoice.countDocuments(filter);
    res.json({ data: invoices, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) {
    next(error);
  }
});

// Obtener una factura
router.get('/:id', async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, user: req.user._id }).populate('contact');
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json(invoice);
  } catch (error) {
    next(error);
  }
});

// Actualizar factura
router.put('/:id', async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, user: req.user._id });
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });

    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const { subtotal, taxTotal, total } = calculateTotals(req.body.items);
    Object.assign(invoice, { ...req.body, subtotal, taxTotal, total });
    await invoice.save();
    res.json(invoice);
  } catch (error) {
    next(error);
  }
});

// Eliminar factura
router.delete('/:id', async (req, res, next) => {
  try {
    const invoice = await Invoice.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json({ message: 'Factura eliminada' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;