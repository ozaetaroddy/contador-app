const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const Contact = require('../models/Contact');

// Todas las rutas requieren autenticación
router.use(protect);

// Esquema de validación con Joi
const contactSchema = Joi.object({
  name: Joi.string().min(2).max(100).required(),
  type: Joi.string().valid('client', 'supplier').required(),
  taxId: Joi.string().allow('').max(30).optional(),
  email: Joi.string().email().allow('').optional(),
  phone: Joi.string().allow('').max(30).optional(),
  address: Joi.string().allow('').max(200).optional(),
});

// ─────────────────────────────────────────────
// POST /api/contacts — Crear contacto
// ─────────────────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { error } = contactSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const contact = await Contact.create({
      ...req.body,
      user: req.user._id,
    });

    res.status(201).json(contact);
  } catch (error) {
    next(error);
  }
});

// ─────────────────────────────────────────────
// GET /api/contacts — Listar con filtros y paginación
// ─────────────────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { type, search, page = 1, limit = 20 } = req.query;

    const filter = { user: req.user._id };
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

    res.json({
      data: contacts,
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    next(error);
  }
});

// ─────────────────────────────────────────────
// GET /api/contacts/:id — Obtener un contacto
// ─────────────────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const contact = await Contact.findOne({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!contact) {
      return res.status(404).json({ message: 'Contacto no encontrado' });
    }

    res.json(contact);
  } catch (error) {
    next(error);
  }
});

// ─────────────────────────────────────────────
// PUT /api/contacts/:id — Actualizar contacto
// ─────────────────────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const contact = await Contact.findOne({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!contact) {
      return res.status(404).json({ message: 'Contacto no encontrado' });
    }

    const { error } = contactSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    Object.assign(contact, req.body);
    await contact.save();

    res.json(contact);
  } catch (error) {
    next(error);
  }
});

// ─────────────────────────────────────────────
// DELETE /api/contacts/:id — Eliminar contacto
// ─────────────────────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    // Verificar si el contacto tiene facturas asociadas antes de eliminar
    const Invoice = require('../models/Invoice');
    const hasInvoices = await Invoice.exists({
      contact: req.params.id,
      user: req.user._id,
    });

    if (hasInvoices) {
      return res.status(400).json({
        message: 'No se puede eliminar: el contacto tiene facturas asociadas',
      });
    }

    const contact = await Contact.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!contact) {
      return res.status(404).json({ message: 'Contacto no encontrado' });
    }

    res.json({ message: 'Contacto eliminado correctamente' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;