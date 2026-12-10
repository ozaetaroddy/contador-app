const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');

router.use(protect);
router.use(requireCompany);

const invoiceSchema = Joi.object({
  type: Joi.string().valid('purchase', 'sale').required(),
  number: Joi.string().allow('').max(30).optional(),
  date: Joi.date().required(),
  dueDate: Joi.date().allow(null).optional(),
  contact: Joi.string().required(),
  items: Joi.array().items(Joi.object({
    description: Joi.string().required(),
    quantity: Joi.number().min(0.01).required(),
    unitPrice: Joi.number().min(0).required(),
    taxRate: Joi.number().min(0).default(15),
  })).min(1).required(),
  notes: Joi.string().allow('').optional(),
  status: Joi.string().valid('draft', 'sent', 'paid', 'overdue', 'cancelled', 'authorized', 'returned').optional(),
  claveAcceso: Joi.string().optional(),
  numeroAutorizacion: Joi.string().optional(),
  xmlFirmado: Joi.string().optional(),
  sriStatus: Joi.string().valid('pending', 'authorized', 'returned', 'error').optional(),
});

const calculateTotals = (items) => {
  let subtotal = 0, taxTotal = 0;
  items.forEach((item) => {
    const line = item.quantity * item.unitPrice;
    subtotal += line;
    taxTotal += line * ((item.taxRate || 0) / 100);
  });
  return {
    subtotal: Number(subtotal.toFixed(2)),
    taxTotal: Number(taxTotal.toFixed(2)),
    total: Number((subtotal + taxTotal).toFixed(2)),
  };
};

// ─── Generador de número secuencial ────────────────────
const generateInvoiceNumber = async (company, type) => {
  const documentType = type === 'sale' ? 'FACTURA' : 'COMPRA';
  const seq = await Sequence.findOneAndUpdate(
    { company: company._id, documentType },
    { $inc: { value: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  const estab = company.establecimiento || '001';
  const pe = company.puntoEmision || '001';
  return `${estab}-${pe}-${seq.value.toString().padStart(9, '0')}`;
};

// ─── Crear factura ─────────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const { subtotal, taxTotal, total } = calculateTotals(req.body.items);

    // Numeración: si viene vacía o no viene, generar automáticamente
    let number = (req.body.number || '').trim();
    if (!number) {
      number = await generateInvoiceNumber(req.company, req.body.type);
    }

    // Validar duplicado si el usuario escribió uno manual
    const duplicate = await Invoice.findOne({ company: req.company._id, number });
    if (duplicate) {
      return res.status(400).json({ message: `Ya existe una factura con el número ${number}` });
    }

    const invoice = await Invoice.create({
      ...req.body,
      number,
      company: req.company._id,
      subtotal, taxTotal, total,
    });

    // Asiento automático (silencioso si falta plan de cuentas)
    try {
      const { createSaleEntry, createPurchaseEntry } = require('../services/accounting.service');
      if (invoice.type === 'sale') await createSaleEntry(invoice, req.company._id);
      else await createPurchaseEntry(invoice, req.company._id);
    } catch (e) {
      console.warn('No se pudo crear asiento automático:', e.message);
    }

    res.status(201).json(invoice);
  } catch (error) { next(error); }
});

// ─── Listar ────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { type, status, from, to, page = 1, limit = 20 } = req.query;
    const filter = { company: req.company._id };
    if (type) filter.type = type;
    if (status) filter.status = status;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }
    const invoices = await Invoice.find(filter)
      .populate('contact', 'name type taxId')
      .sort({ date: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await Invoice.countDocuments(filter);
    res.json({ data: invoices, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) { next(error); }
});

// ─── Obtener ───────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({ _id: req.params.id, company: req.company._id }).populate('contact');
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json(inv);
  } catch (error) { next(error); }
});

// ─── Actualizar ────────────────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({ _id: req.params.id, company: req.company._id });
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const { subtotal, taxTotal, total } = calculateTotals(req.body.items);

    // Si el usuario dejó el número vacío, mantener el existente
    let number = (req.body.number || '').trim() || inv.number;

    // Si cambió el número, validar duplicado
    if (number !== inv.number) {
      const dup = await Invoice.findOne({ company: req.company._id, number, _id: { $ne: inv._id } });
      if (dup) return res.status(400).json({ message: `Ya existe otra factura con el número ${number}` });
    }

    Object.assign(inv, { ...req.body, number, subtotal, taxTotal, total });
    await inv.save();
    res.json(inv);
  } catch (error) { next(error); }
});

// ─── Eliminar ──────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json({ message: 'Factura eliminada' });
  } catch (error) { next(error); }
});

module.exports = router;