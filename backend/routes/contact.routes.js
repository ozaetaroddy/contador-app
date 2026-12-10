const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Contact = require('../models/Contact');
const Invoice = require('../models/Invoice');

router.use(protect);
router.use(requireCompany);

const contactSchema = Joi.object({
  name: Joi.string().min(2).max(200).required(),
  type: Joi.string().valid('client', 'supplier').required(),
  taxId: Joi.string().allow('').max(20).optional(),
  taxType: Joi.string().valid('04', '05', '06', '07', '08', '09').optional(),
  email: Joi.string().email().allow('').optional(),
  phone: Joi.string().allow('').max(30).optional(),
  address: Joi.string().allow('').max(300).optional(),
  isRimpe: Joi.boolean().optional(),
  retentionRate: Joi.number().min(0).max(100).optional(),
});

// ─── Crear ────────────────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { error } = contactSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });
    const contact = await Contact.create({ ...req.body, company: req.company._id });
    res.status(201).json(contact);
  } catch (error) { next(error); }
});

// ─── Listar ───────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { type, search, page = 1, limit = 50 } = req.query;
    const filter = { company: req.company._id };
    if (type) filter.type = type;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { taxId: { $regex: search, $options: 'i' } },
      ];
    }
    const contacts = await Contact.find(filter)
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await Contact.countDocuments(filter);
    res.json({ data: contacts, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) { next(error); }
});

// ─── Obtener ──────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const c = await Contact.findOne({ _id: req.params.id, company: req.company._id });
    if (!c) return res.status(404).json({ message: 'Contacto no encontrado' });
    res.json(c);
  } catch (error) { next(error); }
});

// ─── Historial de facturas del contacto ───────────────
router.get('/:id/invoices', async (req, res, next) => {
  try {
    const invoices = await Invoice.find({ company: req.company._id, contact: req.params.id })
      .select('type number date total status')
      .sort({ date: -1 });
    const summary = {
      salesCount: invoices.filter((i) => i.type === 'sale').length,
      salesTotal: invoices.filter((i) => i.type === 'sale').reduce((s, i) => s + (i.total || 0), 0),
      purchasesCount: invoices.filter((i) => i.type === 'purchase').length,
      purchasesTotal: invoices.filter((i) => i.type === 'purchase').reduce((s, i) => s + (i.total || 0), 0),
    };
    res.json({ invoices, summary });
  } catch (error) { next(error); }
});

// ─── Estado de cuenta (saldo pendiente) ───────────────
router.get('/:id/statement', async (req, res, next) => {
  try {
    const invoices = await Invoice.find({
      company: req.company._id,
      contact: req.params.id,
      status: { $nin: ['paid', 'cancelled'] },
    })
      .select('type number date total dueDate status')
      .sort({ date: -1 });
    const receivable = invoices.filter((i) => i.type === 'sale').reduce((s, i) => s + (i.total || 0), 0);
    const payable = invoices.filter((i) => i.type === 'purchase').reduce((s, i) => s + (i.total || 0), 0);
    res.json({ invoices, receivable, payable, net: receivable - payable });
  } catch (error) { next(error); }
});

// ─── Actualizar ───────────────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const c = await Contact.findOne({ _id: req.params.id, company: req.company._id });
    if (!c) return res.status(404).json({ message: 'Contacto no encontrado' });
    const { error } = contactSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });
    Object.assign(c, req.body);
    await c.save();
    res.json(c);
  } catch (error) { next(error); }
});

// ─── Eliminar ─────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const hasInvoices = await Invoice.exists({ contact: req.params.id, company: req.company._id });
    if (hasInvoices) return res.status(400).json({ message: 'El contacto tiene facturas asociadas' });
    const c = await Contact.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!c) return res.status(404).json({ message: 'Contacto no encontrado' });
    res.json({ message: 'Contacto eliminado' });
  } catch (error) { next(error); }
});

module.exports = router;