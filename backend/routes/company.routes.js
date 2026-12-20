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
  console[level === 'error' ? 'error' : 'log'](`${prefix} [company] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Proyección segura (nunca devuelve el certificado) ─
const SAFE_PROJECTION = '-certificado.p12Encrypted -certificado.p12PasswordEncrypted -__v';

// ─── Schemas Joi ─────────────────────────────────────
const addressSchema = Joi.object({
  provincia: Joi.string().length(2).pattern(/^\d+$/).optional(),
  canton: Joi.string().max(100).optional(),
  parroquia: Joi.string().max(100).optional(),
  callePrincipal: Joi.string().max(200).optional(),
  numero: Joi.string().max(20).optional(),
  calleSecundaria: Joi.string().max(200).optional(),
  referencia: Joi.string().max(300).optional(),
});

const createSchema = Joi.object({
  ruc: Joi.string().length(13).pattern(/^\d+$/).required().messages({
    'string.length': 'El RUC debe tener exactamente 13 dígitos',
    'string.pattern.base': 'El RUC debe ser solo números',
  }),
  razonSocial: Joi.string().min(2).max(300).required(),
  nombreComercial: Joi.string().max(300).allow('').optional(),
  dirMatriz: Joi.string().min(5).max(500).required(),
  establecimiento: Joi.string().length(3).pattern(/^\d+$/).default('001'),
  puntoEmision: Joi.string().length(3).pattern(/^\d+$/).default('001'),
  direccionEstablecimiento: Joi.string().max(500).allow('').optional(),
  obligadoContabilidad: Joi.boolean().default(true),
  regimen: Joi.string()
    .valid('general', 'rimpe_emprendedor', 'rimpe_negocio_popular', 'rise')
    .optional(),
  email: Joi.string().email().allow('').max(200).optional(),
  phone: Joi.string().allow('').max(30).optional(),
  website: Joi.string().allow('').max(300).optional(),
  activityCode: Joi.string().allow('').max(10).optional(),
  activityDescription: Joi.string().allow('').max(500).optional(),
  color: Joi.string().pattern(/^#[0-9a-fA-F]{6}$/).optional().messages({
    'string.pattern.base': 'El color debe ser hexadecimal (ej: #2563eb)',
  }),
  ambienteSRI: Joi.string().valid('1', '2').optional(),
  address: addressSchema.optional(),
  logoUrl: Joi.string().allow('').max(500).optional(),
});

// 🔧 FIX 4: updateSchema permite actualización parcial
const updateSchema = createSchema
  .fork(['ruc', 'razonSocial', 'dirMatriz'], (s) => s.optional())
  .min(1);

const memberAddSchema = Joi.object({
  email: Joi.string().email().required(),
  role: Joi.string().valid('admin', 'accountant', 'assistant').default('accountant'),
});

const memberUpdateSchema = Joi.object({
  role: Joi.string().valid('admin', 'accountant', 'assistant').required(),
});

const transferOwnershipSchema = Joi.object({
  newOwnerUserId: Joi.string().required(),
});

// ═══════════════════════════════════════════════════
// GET /validate-ruc/:ruc — público para el frontend
// ═══════════════════════════════════════════════════
// 🔧 FIX 11: endpoint público para validar RUC antes de crear
router.get('/validate-ruc/:ruc', (req, res) => {
  const result = Company.validateRuc(req.params.ruc);
  res.json({
    valid: result.valid,
    error: result.error || null,
    ruc: req.params.ruc,
  });
});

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
  } catch (error) { next(error); }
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

    // Verificar RUC duplicado
    const exists = await Company.findOne({ ruc: value.ruc });
    if (exists) {
      return res.status(400).json({
        message: `El RUC ${value.ruc} ya está registrado (${exists.razonSocial})`,
      });
    }

    // 🔧 FIX 12: whitelist explícita (no spread del body)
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
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/stats — Estadísticas de la empresa
// ═══════════════════════════════════════════════════
// 🔧 FIX 6: muestra dependencias antes de eliminar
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

    const [invoices, contacts, products, members] = await Promise.all([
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
        members: (members?.members || []).length,
      },
      canBeDeleted: invoices === 0 && contacts === 0 && products === 0,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar empresa (requiere header X-Company-Id)
// ═══════════════════════════════════════════════════
router.put(
  '/:id',
  requireCompany,
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      // 🔧 FIX 2: validar que el ID coincida con la empresa activa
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

      // Validar RUC duplicado si cambia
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

      // 🔧 FIX 3: whitelist (nunca permite cambiar owner, members, plan, certificado, active)
      const allowedFields = [
        'ruc', 'razonSocial', 'nombreComercial', 'dirMatriz',
        'establecimiento', 'puntoEmision', 'direccionEstablecimiento',
        'obligadoContabilidad', 'regimen', 'email', 'phone', 'website',
        'activityCode', 'activityDescription', 'color', 'ambienteSRI',
        'address', 'logoUrl',
      ];

      allowedFields.forEach((field) => {
        if (value[field] !== undefined) {
          req.company[field] = value[field];
        }
      });
      req.company.updatedBy = req.user._id;
      await req.company.save();

      log(
        'info',
        `Empresa ${shortId(req.company._id)} actualizada por ${req.user.email}: ${Object.keys(value).join(',')}`
      );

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
// DELETE /:id — Soft delete (solo owner)
// ═══════════════════════════════════════════════════
router.delete(
  '/:id',
  requireCompany,
  requireCompanyOwner,
  async (req, res, next) => {
    try {
      if (req.params.id !== req.companyId) {
        return res.status(400).json({
          message: 'El ID de la URL no coincide con la empresa activa',
        });
      }

      // 🔧 FIX 6: validar dependencias (evita corrupción de datos contables)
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

      // 🔧 FIX 5: soft delete (nunca hard delete)
      req.company.active = false;
      req.company.deletedAt = new Date();
      req.company.deletedBy = req.user._id;
      await req.company.save();

      log('warn', `Empresa ${shortId(req.company._id)} eliminada (soft) por ${req.user.email}`);
      res.json({
        message: 'Empresa eliminada correctamente',
        companyId: req.company._id,
      });
    } catch (error) { next(error); }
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

    // Cargar members con populate de user
    const company = await Company.findById(req.company._id)
      .select('owner members')
      .populate('owner', 'name email avatarUrl')
      .populate('members.user', 'name email avatarUrl active lastLoginAt')
      .lean();

    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    // Combinar owner + members (sin duplicar al owner)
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
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /:id/members — Añadir miembro (solo owner)
// ═══════════════════════════════════════════════════
// 🔧 FIX 9: gestión de miembros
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

      // Buscar usuario por email
      const user = await User.findOne({ email: value.email.toLowerCase(), deletedAt: null });
      if (!user) {
        return res.status(404).json({
          message: `No existe un usuario con email ${value.email}. El admin debe crearlo primero.`,
        });
      }
      if (user.active === false) {
        return res.status(400).json({ message: 'El usuario está desactivado' });
      }

      // Verificar que no sea ya miembro (ni owner)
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

      log(
        'info',
        `Miembro añadido a ${shortId(req.company._id)}: ${user.email} (${value.role}) por ${req.user.email}`
      );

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
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/members/:userId — Cambiar rol (solo owner)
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
      if (error) {
        return res.status(400).json({ message: error.details[0].message });
      }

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

      log(
        'info',
        `Rol cambiado en ${shortId(req.company._id)}: usuario ${shortId(req.params.userId)} → ${value.role}`
      );

      res.json({ message: `Rol actualizado a ${value.role}`, role: value.role });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id/members/:userId — Quitar miembro (solo owner)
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
        return res.status(400).json({
          message: 'No puedes quitar al dueño de la empresa',
        });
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

      log('info', `Miembro ${shortId(req.params.userId)} removido de ${shortId(req.company._id)}`);
      res.json({ message: 'Miembro eliminado de la empresa' });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/transfer-ownership — Transferir propiedad (solo owner)
// ═══════════════════════════════════════════════════
// 🔧 FIX 10: transferencia de propiedad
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

      // Cambiar owner
      const oldOwnerId = req.company.owner;
      req.company.owner = newOwnerMember.user;

      // El nuevo owner ya no necesita estar en members con rol distinto
      newOwnerMember.role = 'owner';

      // El antiguo owner pasa a admin
      const oldOwnerMember = req.company.members.find(
        (m) => m.user.toString() === oldOwnerId.toString()
      );
      if (oldOwnerMember) {
        oldOwnerMember.role = 'admin';
      }

      req.company.updatedBy = req.user._id;
      await req.company.save();

      log(
        'info',
        `Propiedad transferida de ${shortId(oldOwnerId)} → ${shortId(value.newOwnerUserId)} en ${shortId(req.company._id)}`
      );

      res.json({
        message: 'Propiedad transferida correctamente',
        newOwnerId: value.newOwnerUserId,
        yourNewRole: 'admin',
      });
    } catch (error) { next(error); }
  }
);

module.exports = router;