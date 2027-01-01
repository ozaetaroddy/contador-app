const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Contact = require('../models/Contact');
const Product = require('../models/Product');
const User = require('../models/User');
const { safeRegex } = require('../utils/security');
const { isValidImageDataUrl } = require('../utils/image');
const { limitsForPlan, resolvePlan, isUnlimited } = require('../config/plans');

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

const COMPANY_ROLE_LABELS = {
  owner: 'Propietario',
  admin: 'Administrador',
  accountant: 'Contador',
  assistant: 'Asistente',
};

const roleLabel = (role) => COMPANY_ROLE_LABELS[role] || role;

const SAFE_PROJECTION =
  '-certificado.p12Encrypted -certificado.p12PasswordEncrypted -__v';

// ─── Schemas Joi ─────────────────────────────────────
const rucSchema = Joi.string()
  .trim()
  .pattern(/^\d{13}$/)
  .custom((value, helpers) => {
    if (!Company.validateRuc(value).valid) return helpers.error('any.invalid');
    return value;
  }, 'validación de RUC ecuatoriano')
  .messages({
    'string.pattern.base': 'El RUC debe tener 13 dígitos numéricos',
    'any.invalid': 'El RUC ecuatoriano no es válido',
  });

const addressSchema = Joi.object({
  provincia: Joi.string().allow('').max(2),
  canton: Joi.string().allow('').max(100),
  parroquia: Joi.string().allow('').max(100),
  callePrincipal: Joi.string().allow('').max(200),
  numero: Joi.string().allow('').max(20),
  calleSecundaria: Joi.string().allow('').max(200),
  referencia: Joi.string().allow('').max(300),
});

const settingsSchema = Joi.object({
  defaultTaxRate: Joi.number().min(0).max(100),
  defaultRetentionRent: Joi.number().min(0).max(100),
  defaultRetentionIva: Joi.number().min(0).max(100),
  sendOverdueEmail: Joi.boolean(),
  overdueEmailDays: Joi.number().integer().min(0).max(90),
  invoicePrefix: Joi.string().allow('').max(10),
});

const companyFields = {
  ruc: rucSchema,
  razonSocial: Joi.string().trim().min(1).max(300),
  nombreComercial: Joi.string().allow('').trim().max(300),
  dirMatriz: Joi.string().trim().min(1).max(500),
  establecimiento: Joi.string().pattern(/^\d{3}$/).messages({
    'string.pattern.base': 'El establecimiento debe ser 3 dígitos (ej: 001)',
  }),
  puntoEmision: Joi.string().pattern(/^\d{3}$/).messages({
    'string.pattern.base': 'El punto de emisión debe ser 3 dígitos (ej: 001)',
  }),
  direccionEstablecimiento: Joi.string().allow('').max(500),
  obligadoContabilidad: Joi.boolean(),
  regimen: Joi.string().valid(...Object.keys(Company.REGIMENES)),
  email: Joi.string().allow('').trim().lowercase().email({ tlds: { allow: false } }).max(200),
  phone: Joi.string().allow('').trim().max(30),
  website: Joi.string().allow('').trim().max(300),
  activityCode: Joi.string().allow('').trim().max(10),
  activityDescription: Joi.string().allow('').trim().max(500),
  color: Joi.string().pattern(/^#[0-9a-fA-F]{6}$/).messages({
    'string.pattern.base': 'El color debe ser hexadecimal (ej: #2563eb)',
  }),
  ambienteSRI: Joi.string().valid('1', '2'),
  address: addressSchema,
  logoUrl: Joi.string().allow('').trim().max(500),
  logoBase64: Joi.string()
    .allow('')
    .max(500000)
    .custom((value, helpers) => {
      if (value === '') return value;
      if (!isValidImageDataUrl(value, { allowedTypes: ['png', 'jpeg'] })) {
        return helpers.error('any.invalid');
      }
      return value;
    })
    .messages({
      'any.invalid': 'El logotipo debe ser una imagen PNG o JPG válida (máx. 350 KB).',
    }),
  contribuyenteEspecial: Joi.string().allow('').trim().max(20),
  agenteRetencion: Joi.string().allow('').trim().max(20),
  settings: settingsSchema,
};

const createSchema = Joi.object({
  ...companyFields,
  ruc: companyFields.ruc.required(),
  razonSocial: companyFields.razonSocial.required(),
  dirMatriz: companyFields.dirMatriz.required(),
  establecimiento: companyFields.establecimiento.default('001'),
  puntoEmision: companyFields.puntoEmision.default('001'),
  regimen: companyFields.regimen.default('general'),
  ambienteSRI: companyFields.ambienteSRI.default('1'),
});

const updateSchema = Joi.object(companyFields).min(1);

const memberAddSchema = Joi.object({
  email: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).required(),
  role: Joi.string().valid('admin', 'accountant', 'assistant').default('accountant'),
});

const memberUpdateSchema = Joi.object({
  role: Joi.string().valid('admin', 'accountant', 'assistant'),
  active: Joi.boolean(),
}).or('role', 'active');

const transferOwnershipSchema = Joi.object({
  newOwnerUserId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required().messages({
    'string.pattern.base': 'newOwnerUserId inválido',
    'any.required': 'newOwnerUserId es obligatorio',
  }),
});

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

    const ownershipFilter = {
      $or: [
        { owner: req.user._id },
        {
          members: {
            $elemMatch: { user: req.user._id, active: { $ne: false } },
          },
        },
      ],
    };
    const filter = { deletedAt: null, $and: [ownershipFilter] };
    if (active !== undefined) filter.active = active === 'true';
    if (search) {
      const regex = safeRegex(search);
      filter.$and.push({
        $or: [{ razonSocial: regex }, { nombreComercial: regex }, { ruc: regex }],
      });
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

    const plan = resolvePlan(req.user.plan, req.user.role);
    if (!plan) {
      return res.status(403).json({
        message: 'Tu cuenta no tiene un plan activo. Solicita la activación de un plan Pro o Business para crear empresas.',
        code: 'PLAN_REQUIRED',
      });
    }
    const userLimits = limitsForPlan(plan);
    const ownedCount = await Company.countDocuments({
      owner: req.user._id,
      deletedAt: null,
    });
    if (!isUnlimited(userLimits.companies) && ownedCount >= userLimits.companies) {
      return res.status(403).json({
        message: `Tu plan actual permite administrar hasta ${userLimits.companies} empresa(s). Mejora tu plan para crear más empresas.`,
        code: 'PLAN_LIMIT_COMPANIES',
        limit: userLimits.companies,
        usage: ownedCount,
        plan,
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
      logoBase64: value.logoBase64 || '',
      contribuyenteEspecial: value.contribuyenteEspecial,
      agenteRetencion: value.agenteRetencion,
      settings: value.settings,
      plan,
      planLimits: limitsForPlan(plan),
      owner: req.user._id,
      members: [{ user: req.user._id, role: 'owner', active: true }],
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
      deletedAt: null,
      $or: [
        { owner: req.user._id },
        {
          members: {
            $elemMatch: { user: req.user._id, active: { $ne: false } },
          },
        },
      ],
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
      deletedAt: null,
      $or: [
        { owner: req.user._id },
        {
          members: {
            $elemMatch: { user: req.user._id, active: { $ne: false } },
          },
        },
      ],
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
        'address', 'logoUrl', 'logoBase64', 'contribuyenteEspecial', 'agenteRetencion',
        'settings',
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
      .populate('owner', 'name email avatarUrl avatarBase64')
      .populate('members.user', 'name email avatarUrl avatarBase64 active lastLoginAt')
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
          message: `El usuario ya es miembro con rol "${roleLabel(existing.role)}". Usa PATCH para cambiar su rol.`,
        });
      }

      const userLimit = req.company.planLimits?.users ?? limitsForPlan(req.company.plan).users;
      const memberCount = req.company.members.length || 1;
      if (userLimit === 0) {
        return res.status(403).json({
          message: 'El plan de esta empresa no está activo. Activa un plan Pro o Business para añadir miembros.',
          code: 'PLAN_REQUIRED',
        });
      }
      if (!isUnlimited(userLimit) && memberCount >= userLimit) {
        return res.status(403).json({
          message: `El plan de esta empresa permite hasta ${userLimit} usuario(s). Mejora el plan para añadir más miembros.`,
          code: 'PLAN_LIMIT_USERS',
          limit: userLimit,
          usage: memberCount,
          plan: req.company.plan,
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
        message: `${user.name} añadido como ${roleLabel(value.role)}`,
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
      if (value.role !== undefined) member.role = value.role;
      if (value.active !== undefined) member.active = value.active;
      req.company.updatedBy = req.user._id;
      await req.company.save();
      res.json({
        message: 'Miembro actualizado correctamente',
        role: member.role,
        active: member.active !== false,
      });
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
      if (newOwnerMember.active === false) {
        return res.status(400).json({
          message: 'No se puede transferir la propiedad a un miembro desactivado.',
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