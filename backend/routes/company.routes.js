const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Contact = require('../models/Contact');
const Product = require('../models/Product');
const User = require('../models/User');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const {
  requireCompanyOwner,
  requireCompanyRole,
} = require('../middleware/admin.middleware');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [company.routes] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

const SAFE_PROJECTION =
  '-certificado.p12Encrypted -certificado.p12PasswordEncrypted -__v';

// ─── Schemas Joi (sin cambios) ───────────────────────
// ... (mantén los mismos schemas que ya tenías: addressSchema, createSchema, updateSchema,
//      memberAddSchema, memberUpdateSchema, transferOwnershipSchema) ...

// ═══════════════════════════════════════════════════
// ✅ FIX: ruta PÚBLICA antes de aplicar protect
// ═══════════════════════════════════════════════════
// GET /api/companies/validate-ruc/:ruc
// Pública: se usa para validar el RUC desde el frontend antes de iniciar sesión.
router.get('/validate-ruc/:ruc', (req, res) => {
  const result = Company.validateRuc(req.params.ruc);
  res.json({
    valid: result.valid,
    error: result.error || null,
    ruc: req.params.ruc,
  });
});

// ═══════════════════════════════════════════════════
// 🔧 FIX PRINCIPAL: aplicar protect a partir de aquí
// ═══════════════════════════════════════════════════
// Sin esta línea, `req.user` es undefined en todos los handlers
// que usan `req.user._id` (GET /, POST /, PUT /, etc.).
router.use(protect);

// ═══════════════════════════════════════════════════
// GET / — Listar mis empresas
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const { active, search } = req.query;

    const filter = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
      deletedAt: null,
    };
    if (active !== undefined) filter.active = active === 'true';
    if (search) {
      filter.$or = [
        { razonSocial: { $regex: search, $options: 'i' } },
        { nombreComercial: { $regex: search, $options: 'i' } },
        { ruc: { $regex: search, $options: 'i' } },
      ];
    }

    const companies = await Company.find(filter)
      .select(SAFE_PROJECTION)
      .sort({ createdAt: -1 })
      .lean();

    res.json(companies);
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// POST / — Crear empresa
// ═══════════════════════════════════════════════════
router.post('/', async (req, res, next) => {
  try {
    const { error, value } = createSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const exists = await Company.findOne({ ruc: value.ruc });
    if (exists) {
      return res.status(400).json({
        message: `El RUC ${value.ruc} ya está registrado (${exists.razonSocial})`,
      });
    }

    const company = await Company.create({
      ruc: value.ruc,
      razonSocial: value.razonSocial,
      nombreComercial: value.nombreComercial,
      dirMatriz: value.dirMatriz,
      establecimiento: value.establecimiento,
      puntoEmision: value.puntoEmision,
      direccionEstablecimiento: value.direccionEstablecimiento,
      obligadoContabilidad: value.obligadoContabilidad,
      regimen: value.regimen,
      email: value.email,
      phone: value.phone,
      website: value.website,
      activityCode: value.activityCode,
      activityDescription: value.activityDescription,
      color: value.color,
      ambienteSRI: value.ambienteSRI,
      address: value.address,
      logoUrl: value.logoUrl,
      owner: req.user._id,
      members: [{ user: req.user._id, role: 'owner' }],
      createdBy: req.user._id,
    });

    log('info', `Empresa creada: ${company.ruc} - ${company.razonSocial} por ${req.user.email}`);
    res.status(201).json(company);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'El RUC ya está registrado' });
    }
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener una empresa
// ═══════════════════════════════════════════════════
router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const company = await Company.findOne({
      _id: req.params.id,
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    }).select(SAFE_PROJECTION);

    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });
    res.json(company);
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// GET /:id/stats — Estadísticas de la empresa
// ═══════════════════════════════════════════════════
router.get('/:id/stats', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const company = await Company.findOne({
      _id: req.params.id,
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    }).select('_id ruc razonSocial');
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    const [invoices, contacts, products, companyMembers] = await Promise.all([
      Invoice.countDocuments({ company: company._id, deletedAt: null }),
      Contact.countDocuments({ company: company._id, deletedAt: null }),
      Product.countDocuments({ company: company._id, deletedAt: null }),
      Company.findById(company._id).select('members').lean(),
    ]);

    res.json({
      company: { _id: company._id, ruc: company.ruc, razonSocial: company.razonSocial },
      counts: {
        invoices,
        contacts,
        products,
        members: (companyMembers?.members || []).length,
      },
      canBeDeleted: invoices === 0 && contacts === 0 && products === 0,
    });
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar empresa
// ═══════════════════════════════════════════════════
router.put(
  '/:id',
  requireCompany,
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({
          message: 'El ID de la URL no coincide con la empresa activa (header X-Company-Id)',
        });
      }
      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }
      if (value.ruc && value.ruc !== req.company.ruc) {
        const dup = await Company.findOne({
          ruc: value.ruc,
          _id: { $ne: req.company._id },
        });
        if (dup) {
          return res.status(400).json({
            message: `El RUC ${value.ruc} ya está registrado en otra empresa (${dup.razonSocial})`,
          });
        }
      }
      const allowedFields = [
        'ruc', 'razonSocial', 'nombreComercial', 'dirMatriz',
        'establecimiento', 'puntoEmision', 'direccionEstablecimiento',
        'obligadoContabilidad', 'regimen', 'email', 'phone', 'website',
        'activityCode', 'activityDescription', 'color', 'ambienteSRI',
        'address', 'logoUrl',
      ];
      allowedFields.forEach((field) => {
        if (value[field] !== undefined) req.company[field] = value[field];
      });
      req.company.updatedBy = req.user._id;
      await req.company.save();

      log('info', `Empresa ${shortId(req.company._id)} actualizada por ${req.user.email}`);
      res.json(req.company);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'El RUC ya está registrado' });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Soft delete
// ═══════════════════════════════════════════════════
router.delete(
  '/:id',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({ message: 'El ID de la URL no coincide con la empresa activa' });
      }
      const [invoices, contacts, products] = await Promise.all([
        Invoice.countDocuments({ company: req.company._id }),
        Contact.countDocuments({ company: req.company._id }),
        Product.countDocuments({ company: req.company._id }),
      ]);
      if (invoices > 0 || contacts > 0 || products > 0) {
        return res.status(400).json({
          message: `La empresa tiene datos asociados (${invoices} facturas, ${contacts} contactos, ${products} productos). Elimínalos o desactiva la empresa.`,
          counts: { invoices, contacts, products },
        });
      }
      req.company.active = false;
      req.company.deletedAt = new Date();
      req.company.deletedBy = req.user._id;
      await req.company.save();
      log('warn', `Empresa ${shortId(req.company._id)} eliminada (soft) por ${req.user.email}`);
      res.json({ message: 'Empresa eliminada correctamente', companyId: req.company._id });
    } catch (error) {
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// GET /:id/members — Listar miembros
// ═══════════════════════════════════════════════════
router.get('/:id/members', requireCompany, async (req, res, next) => {
  try {
    if (req.params.id !== req.companyId) {
      return res.status(400).json({ message: 'El ID no coincide con la empresa activa' });
    }
    const company = await Company.findById(req.company._id)
      .select('owner members')
      .populate('owner', 'name email avatarUrl')
      .populate('members.user', 'name email avatarUrl active lastLoginAt')
      .lean();
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    const memberMap = new Map();
    if (company.owner) {
      memberMap.set(company.owner._id.toString(), {
        user: company.owner,
        role: 'owner',
        isOwner: true,
      });
    }
    (company.members || []).forEach((m) => {
      if (!m.user) return;
      const userId = m.user._id?.toString() || m.user.toString();
      if (!memberMap.has(userId)) {
        memberMap.set(userId, {
          user: m.user,
          role: m.role,
          isOwner: false,
          addedAt: m.addedAt,
          active: m.active !== false,
        });
      }
    });
    res.json({ members: Array.from(memberMap.values()) });
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// POST /:id/members — Añadir miembro
// ═══════════════════════════════════════════════════
router.post(
  '/:id/members',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({ message: 'El ID no coincide con la empresa activa' });
      }
      const { error, value } = memberAddSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }
      const user = await User.findOne({ email: value.email.toLowerCase(), deletedAt: null });
      if (!user) {
        return res.status(404).json({
          message: `No existe un usuario con email ${value.email}. El admin debe crearlo primero.`,
        });
      }
      if (user.active === false) {
        return res.status(400).json({ message: 'El usuario está desactivado' });
      }
      const isOwner = req.company.owner.toString() === user._id.toString();
      if (isOwner) {
        return res.status(400).json({ message: 'El usuario ya es el dueño de esta empresa' });
      }
      const existing = req.company.members.find(
        (m) => m.user.toString() === user._id.toString()
      );
      if (existing) {
        return res.status(400).json({
          message: `El usuario ya es miembro con rol "${existing.role}". Usa PATCH para cambiar su rol.`,
        });
      }
      req.company.members.push({
        user: user._id,
        role: value.role,
        addedAt: new Date(),
        addedBy: req.user._id,
        active: true,
      });
      await req.company.save();
      log('info', `Miembro añadido a ${shortId(req.company._id)}: ${user.email} (${value.role})`);
      res.status(201).json({
        message: `${user.name} añadido como ${value.role}`,
        member: {
          user: {
            _id: user._id,
            name: user.name,
            email: user.email,
            avatarUrl: user.avatarUrl,
          },
          role: value.role,
          addedAt: new Date(),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/members/:userId
// ═══════════════════════════════════════════════════
router.patch(
  '/:id/members/:userId',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({ message: 'El ID no coincide con la empresa activa' });
      }
      if (!mongoose.Types.ObjectId.isValid(req.params.userId)) {
        return res.status(400).json({ message: 'userId inválido' });
      }
      const { error, value } = memberUpdateSchema.validate(req.body);
      if (error) return res.status(400).json({ message: error.details[0].message });

      const member = req.company.members.find(
        (m) => m.user.toString() === req.params.userId
      );
      if (!member) {
        return res.status(404).json({ message: 'El usuario no es miembro de esta empresa' });
      }
      if (member.user.toString() === req.company.owner.toString()) {
        return res.status(400).json({
          message: 'No puedes cambiar el rol del dueño. Transfiere la propiedad primero.',
        });
      }
      member.role = value.role;
      req.company.updatedBy = req.user._id;
      await req.company.save();
      res.json({ message: `Rol actualizado a ${value.role}`, role: value.role });
    } catch (error) {
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id/members/:userId
// ═══════════════════════════════════════════════════
router.delete(
  '/:id/members/:userId',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({ message: 'El ID no coincide con la empresa activa' });
      }
      if (!mongoose.Types.ObjectId.isValid(req.params.userId)) {
        return res.status(400).json({ message: 'userId inválido' });
      }
      if (req.params.userId === req.company.owner.toString()) {
        return res.status(400).json({ message: 'No puedes quitar al dueño de la empresa' });
      }
      const before = req.company.members.length;
      req.company.members = req.company.members.filter(
        (m) => m.user.toString() !== req.params.userId
      );
      if (req.company.members.length === before) {
        return res.status(404).json({ message: 'El usuario no era miembro de esta empresa' });
      }
      req.company.updatedBy = req.user._id;
      await req.company.save();
      res.json({ message: 'Miembro eliminado de la empresa' });
    } catch (error) {
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/transfer-ownership
// ═══════════════════════════════════════════════════
router.post(
  '/:id/transfer-ownership',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({ message: 'El ID no coincide con la empresa activa' });
      }
      const { error, value } = transferOwnershipSchema.validate(req.body);
      if (error) return res.status(400).json({ message: error.details[0].message });

      if (!mongoose.Types.ObjectId.isValid(value.newOwnerUserId)) {
        return res.status(400).json({ message: 'newOwnerUserId inválido' });
      }
      if (value.newOwnerUserId === req.user._id.toString()) {
        return res.status(400).json({ message: 'Ya eres el dueño de esta empresa' });
      }
      const newOwnerMember = req.company.members.find(
        (m) => m.user.toString() === value.newOwnerUserId
      );
      if (!newOwnerMember) {
        return res.status(400).json({
          message: 'El nuevo dueño debe ser miembro de la empresa. Añádelo primero.',
        });
      }
      const oldOwnerId = req.company.owner;
      req.company.owner = newOwnerMember.user;
      newOwnerMember.role = 'owner';
      const oldOwnerMember = req.company.members.find(
        (m) => m.user.toString() === oldOwnerId.toString()
      );
      if (oldOwnerMember) oldOwnerMember.role = 'admin';
      req.company.updatedBy = req.user._id;
      await req.company.save();
      res.json({
        message: 'Propiedad transferida correctamente',
        newOwnerId: value.newOwnerUserId,
        yourNewRole: 'admin',
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;