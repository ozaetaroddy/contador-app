const express = require('express');
const router = express.Router();
const Joi = require('joi');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { protect } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/admin.middleware');

// ─── Esquemas de validación ─────────────────────
const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

const createUserSchema = Joi.object({
  name: Joi.string().min(2).max(100).required(),
  email: Joi.string().email().required(),
  password: Joi.string().min(6).required(),
  role: Joi.string().valid('admin', 'accountant').default('accountant'),
  ruc: Joi.string().length(13).optional(),
  razonSocial: Joi.string().max(300).optional(),
  nombreComercial: Joi.string().max(300).optional(),
  dirMatriz: Joi.string().max(300).optional(),
  establecimiento: Joi.string().length(3).optional(),
  puntoEmision: Joi.string().length(3).optional(),
  direccionEstablecimiento: Joi.string().max(300).optional(),
});

const generateToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '7d' });

// ─── POST /api/auth/login — público ────────────
router.post('/login', async (req, res, next) => {
  try {
    const { error } = loginSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const { email, password } = req.body;
    const user = await User.findOne({ email }).select('+password');
    if (!user) return res.status(401).json({ message: 'Credenciales inválidas' });

    const isMatch = await user.comparePassword(password);
    if (!isMatch) return res.status(401).json({ message: 'Credenciales inválidas' });

    const token = generateToken(user._id);
    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        ruc: user.ruc,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /api/auth/me — protegido ──────────────
router.get('/me', protect, async (req, res) => {
  res.json(req.user);
});

// ─── POST /api/auth/users — solo admin ─────────
router.post('/users', protect, requireAdmin, async (req, res, next) => {
  try {
    const { error } = createUserSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const exists = await User.findOne({ email: req.body.email });
    if (exists) return res.status(400).json({ message: 'El email ya está registrado' });

    // Si se envía RUC, verificar duplicado
    if (req.body.ruc) {
      const rucExists = await User.findOne({ ruc: req.body.ruc });
      if (rucExists) return res.status(400).json({ message: 'El RUC ya está registrado' });
    }

    const user = await User.create(req.body);
    res.status(201).json({
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      ruc: user.ruc,
    });
  } catch (error) {
    next(error);
  }
});

// ─── GET /api/auth/users — solo admin ──────────
router.get('/users', protect, requireAdmin, async (req, res, next) => {
  try {
    const users = await User.find().select('-password').sort({ createdAt: -1 });
    res.json(users);
  } catch (error) {
    next(error);
  }
});

// ─── DELETE /api/auth/users/:id — solo admin ───
router.delete('/users/:id', protect, requireAdmin, async (req, res, next) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'No puedes eliminarte a ti mismo' });
    }
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });
    res.json({ message: 'Usuario eliminado' });
  } catch (error) {
    next(error);
  }
});

// ─── PUT /api/auth/me — actualizar datos del usuario/emisor ───
const updateMeSchema = Joi.object({
  name: Joi.string().min(2).max(100).optional(),
  ruc: Joi.string().length(13).optional(),
  razonSocial: Joi.string().max(300).optional(),
  nombreComercial: Joi.string().max(300).allow('').optional(),
  dirMatriz: Joi.string().max(300).optional(),
  establecimiento: Joi.string().length(3).optional(),
  puntoEmision: Joi.string().length(3).optional(),
  direccionEstablecimiento: Joi.string().max(300).allow('').optional(),
  obligadoContabilidad: Joi.boolean().optional(),
});

router.put('/me', protect, async (req, res, next) => {
  try {
    const { error } = updateMeSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Si se cambia el RUC, verificar que no esté en otro usuario
    if (req.body.ruc && req.body.ruc !== req.user.ruc) {
      const existing = await User.findOne({ ruc: req.body.ruc, _id: { $ne: req.user._id } });
      if (existing) return res.status(400).json({ message: 'Ese RUC ya está registrado en otro usuario' });
    }

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { $set: req.body },
      { new: true, runValidators: true }
    ).select('-password');

    res.json(updated);
  } catch (error) {
    next(error);
  }
});
module.exports = router;