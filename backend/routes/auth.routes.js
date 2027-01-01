const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const User = require('../models/User');
const {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_COMPLEXITY_REGEX,
} = require('../utils/password');
const Company = require('../models/Company');
const { safeRegex } = require('../utils/security');
const { isValidImageDataUrl } = require('../utils/image');
const { protect, signToken } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/admin.middleware');
const { sendPasswordResetEmail, sendWelcomeEmail, sendUpgradeRequestEmail } = require('../services/email.service');
const {
  PLAN_KEYS, EMPTY_LIMITS, limitsForPlan, resolvePlan, startOfCurrentMonth,
} = require('../config/plans');
const Invoice = require('../models/Invoice');
const Product = require('../models/Product');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [auth] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

const getClientIp = (req) => {
  const ip = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown';
  return String(ip).replace(/^::ffff:/, '');
};

// Hash fijo para igualar el costo de bcrypt cuando el correo no existe
// (evita enumeración de cuentas por diferencia de tiempos de respuesta).
const DUMMY_PASSWORD_HASH =
  '$2a$12$UK3KNr.VP.MeuNMqpw4MruG5phvRpTPWH3zdsMw80uM/dRn4qrF56';

const PASSWORD_JOI_MESSAGES = {
  'string.min': `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`,
  'string.max': `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres`,
  'string.pattern.base':
    'La contraseña debe incluir al menos una letra mayúscula, una minúscula, un número y un símbolo',
};

const passwordJoi = () =>
  Joi.string()
    .min(PASSWORD_MIN_LENGTH)
    .max(PASSWORD_MAX_LENGTH)
    .pattern(PASSWORD_COMPLEXITY_REGEX)
    .required()
    .messages(PASSWORD_JOI_MESSAGES);

const MAX_SESSION_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 días absolutos por sesión

// ─── Esquemas de validación ─────────────────────────
const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

const registerSchema = Joi.object({
  name: Joi.string().min(2).max(100).required(),
  email: Joi.string().email().required(),
  password: passwordJoi(),
  plan: Joi.string().valid(...PLAN_KEYS).required().messages({
    'any.only': 'Selecciona un plan válido (Pro o Business).',
    'any.required': 'Selecciona el plan que deseas activar.',
  }),
  acceptTerms: Joi.boolean().valid(true).required().messages({
    'any.only': 'Debes aceptar los términos y la política de privacidad para crear tu cuenta.',
    'any.required': 'Debes aceptar los términos y la política de privacidad para crear tu cuenta.',
  }),
});

const TERMS_VERSION = '2026-12';

const createUserSchema = Joi.object({
  name: Joi.string().min(2).max(100).required(),
  email: Joi.string().email().required(),
  password: passwordJoi(),
  // 🔧 FIX 12: incluir viewer
  role: Joi.string().valid('admin', 'accountant', 'viewer').default('accountant'),
  plan: Joi.string().valid(...PLAN_KEYS).optional(),
  phone: Joi.string().allow('').max(30).optional(),
  mobile: Joi.string().allow('').max(30).optional(),
  // ⚠️ Campos deprecated (se ignoran en User, se crean en Company si vienen)
  ruc: Joi.string().length(13).optional(),
  razonSocial: Joi.string().max(300).optional(),
  nombreComercial: Joi.string().max(300).allow('').optional(),
  dirMatriz: Joi.string().max(300).optional(),
  establecimiento: Joi.string().length(3).optional(),
  puntoEmision: Joi.string().length(3).optional(),
  direccionEstablecimiento: Joi.string().max(300).allow('').optional(),
});

const updateMeSchema = Joi.object({
  // Datos personales (van al User)
  name: Joi.string().min(2).max(100).optional(),
  phone: Joi.string().allow('').max(30).optional(),
  mobile: Joi.string().allow('').max(30).optional(),
  avatarUrl: Joi.string().allow('').max(500).optional(),
  avatarBase64: Joi.string()
    .allow('')
    .max(500000)
    .custom((value, helpers) => {
      if (value === '') return value;
      if (!isValidImageDataUrl(value, { allowedTypes: ['png', 'jpeg', 'webp'] })) {
        return helpers.error('any.invalid');
      }
      return value;
    })
    .messages({
      'any.invalid': 'La foto de perfil debe ser una imagen PNG, JPG o WEBP válida (máx. 350 KB).',
    })
    .optional(),

  // Datos de empresa (van a Company activa, requieren header X-Company-Id)
  ruc: Joi.string().length(13).optional(),
  razonSocial: Joi.string().max(300).optional(),
  nombreComercial: Joi.string().max(300).allow('').optional(),
  dirMatriz: Joi.string().max(300).optional(),
  establecimiento: Joi.string().length(3).optional(),
  puntoEmision: Joi.string().length(3).optional(),
  direccionEstablecimiento: Joi.string().max(300).allow('').optional(),
  obligadoContabilidad: Joi.boolean().optional(),
}).min(1);

const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required(),
  newPassword: passwordJoi(),
});

const forgotPasswordSchema = Joi.object({
  email: Joi.string().email().required(),
});

const resetPasswordSchema = Joi.object({
  password: passwordJoi(),
});

const updateUserSchema = Joi.object({
  name: Joi.string().min(2).max(100).optional(),
  role: Joi.string().valid('admin', 'accountant', 'viewer').optional(),
  plan: Joi.string().valid(...PLAN_KEYS).allow(null).optional(),
  active: Joi.boolean().optional(),
  phone: Joi.string().allow('').max(30).optional(),
  mobile: Joi.string().allow('').max(30).optional(),
}).min(1);

const updatePreferencesSchema = Joi.object({
  language: Joi.string().valid('es', 'en', 'pt').optional(),
  theme: Joi.string().valid('light', 'dark', 'auto').optional(),
  timezone: Joi.string().optional(),
  currency: Joi.string().length(3).optional(),
  dateFormat: Joi.string().optional(),
  defaultCompanyId: Joi.string().allow('', null).optional(),
}).min(1);

const updateNotificationsSchema = Joi.object({
  email: Joi.boolean().optional(),
  invoiceOverdue: Joi.boolean().optional(),
  invoicePaid: Joi.boolean().optional(),
  lowStock: Joi.boolean().optional(),
  sriRejected: Joi.boolean().optional(),
  weeklySummary: Joi.boolean().optional(),
  monthlyReport: Joi.boolean().optional(),
}).min(1);

const upgradeRequestSchema = Joi.object({
  plan: Joi.string().valid(...PLAN_KEYS).required().messages({
    'any.only': 'Solo puedes solicitar los planes Pro o Business.',
    'any.required': 'Selecciona el plan que deseas.',
  }),
  note: Joi.string().allow('').max(500).optional(),
});

// Notifica a los administradores globales sobre una solicitud de plan.
// Best-effort: un fallo de correo nunca bloquea el registro ni la solicitud.
const notifyUpgradeRequest = async (user, plan, note = '') => {
  try {
    const admins = await User.find({
      role: 'admin',
      active: true,
      deletedAt: null,
    }).select('email').lean();
    const recipients = admins.map((a) => a.email).filter(Boolean);
    const override = process.env.UPGRADE_NOTIFY_EMAIL;
    const targets = override ? [override] : recipients;
    await Promise.all(
      targets.map((to) => sendUpgradeRequestEmail(user, plan, note, to))
    );
  } catch (mailErr) {
    log('warn', `No se pudo notificar solicitud de plan: ${mailErr.message}`);
  }
};

// ─── Serializer de usuario (para respuestas) ────────
const serializeUser = (user) => {
  const plan = resolvePlan(user.plan, user.role);
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    plan,
    planActive: Boolean(plan),
    planLimits: limitsForPlan(plan),
    upgradeRequestedPlan: user.upgradeRequestedPlan || null,
    upgradeRequestedAt: user.upgradeRequestedAt || null,
    upgradeRequestNote: user.upgradeRequestNote || '',
    phone: user.phone,
    mobile: user.mobile,
    avatarUrl: user.avatarUrl,
    avatarBase64: user.avatarBase64 || '',
    emailVerified: user.emailVerified,
    active: user.active,
    preferences: user.preferences,
    notifications: user.notifications,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
};

// ═══════════════════════════════════════════════════
// POST /api/auth/register — registro público de contadores
// ═══════════════════════════════════════════════════
router.post('/register', async (req, res, next) => {
  try {
    const { error, value } = registerSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const email = value.email.toLowerCase().trim();
    if (await User.emailExists(email)) {
      return res.status(400).json({
        message: 'Ya existe una cuenta con este correo electrónico.',
        code: 'EMAIL_IN_USE',
      });
    }

    // El rol nunca se acepta desde el cliente: todo registro nace como contador.
    // El plan elegido queda como solicitud pendiente: la activación es manual y
    // la cuenta no puede operar hasta que un administrador active un plan.
    const requestedPlan = value.plan;
    const user = await User.create({
      name: value.name.trim(),
      email,
      password: value.password,
      role: 'accountant',
      plan: null,
      planLimits: limitsForPlan(null),
      upgradeRequestedPlan: requestedPlan,
      upgradeRequestedAt: new Date(),
      upgradeRequestNote: 'Solicitud creada desde el registro público.',
      termsAcceptedAt: new Date(),
      termsVersion: TERMS_VERSION,
    });

    await user.registerSuccessfulLogin(getClientIp(req));
    const token = signToken(user._id);
    log('info', `Registro público: ${user.email} solicita plan=${requestedPlan}`);

    // Correo de bienvenida best-effort: no bloquea ni hace fallar el registro.
    try {
      await sendWelcomeEmail(user);
    } catch (mailErr) {
      log('warn', `No se pudo enviar bienvenida a ${user.email}: ${mailErr.message}`);
    }

    // Aviso a administradores sobre la nueva solicitud de plan (best-effort).
    await notifyUpgradeRequest(user, requestedPlan, user.upgradeRequestNote);

    res.status(201).json({
      message: `Cuenta creada. Tu solicitud para el plan ${requestedPlan === 'business' ? 'Business' : 'Pro'} quedó registrada; un administrador se comunicará contigo para coordinar el pago y activarla.`,
      token,
      user: serializeUser(user),
      companies: [],
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        message: 'Ya existe una cuenta con este correo electrónico.',
        code: 'EMAIL_IN_USE',
      });
    }
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// GET /api/auth/me/plan — plan, límites y uso del contador
// ═══════════════════════════════════════════════════
router.get('/me/plan', protect, async (req, res, next) => {
  try {
    const user = req.user;
    const plan = resolvePlan(user.plan, user.role);
    const limits = limitsForPlan(plan);
    const ownedCompanies = await Company.find({
      owner: user._id,
      deletedAt: null,
    }).select('_id').lean();
    const ownedIds = ownedCompanies.map((c) => c._id);

    const start = startOfCurrentMonth();
    const countInvoices = (companyIds) => (companyIds.length
      ? Invoice.countDocuments({
        company: { $in: companyIds },
        type: 'sale',
        deletedAt: null,
        createdAt: { $gte: start },
      })
      : Promise.resolve(0));

    // Uso de la empresa activa (si el cliente envía X-Company-Id y es miembro)
    let activeCompanyUsage = null;
    const rawCompanyId = req.headers['x-company-id'];
    if (rawCompanyId && mongoose.Types.ObjectId.isValid(rawCompanyId)) {
      const company = await Company.findOne({
        _id: rawCompanyId,
        deletedAt: null,
        $or: [
          { owner: user._id },
          { members: { $elemMatch: { user: user._id, active: { $ne: false } } } },
        ],
      }).select('_id').lean();
      if (company) {
        const [products, fullCompany, activeInvoices] = await Promise.all([
          Product.countDocuments({ company: company._id, deletedAt: null }),
          Company.findById(company._id).select('members').lean(),
          countInvoices([company._id]),
        ]);
        const memberIds = new Set((fullCompany?.members || []).map((m) => String(m.user)));
        activeCompanyUsage = {
          companyId: company._id,
          products,
          productsTotal: products,
          invoicesThisMonth: activeInvoices,
          users: memberIds.size || 1,
        };
      }
    }

    // El límite de facturas es por empresa. Si hay empresa activa devolvemos su
    // consumo; si no, el total de las empresas propias (útil en el selector de
    // empresa cuando la cuenta solo tiene una).
    const invoicesThisMonth = activeCompanyUsage
      ? activeCompanyUsage.invoicesThisMonth
      : await countInvoices(ownedIds);

    res.json({
      plan,
      planActive: Boolean(plan),
      planName: plan,
      limits,
      usage: {
        companies: ownedIds.length,
        invoicesThisMonth,
        activeCompany: activeCompanyUsage,
      },
      upgradeRequestedPlan: user.upgradeRequestedPlan || null,
      upgradeRequestedAt: user.upgradeRequestedAt || null,
      upgradeRequestNote: user.upgradeRequestNote || '',
      periodStart: start,
      plans: PLAN_KEYS.reduce((acc, key) => {
        acc[key] = limitsForPlan(key);
        return acc;
      }, {}),
      currentPlanLimits: limitsForPlan(plan),
      emptyLimits: EMPTY_LIMITS,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/me/upgrade-request — solicitar activación o cambio de plan
// La activación es manual: un admin global cambia el plan desde Usuarios.
// ═══════════════════════════════════════════════════
router.post('/me/upgrade-request', protect, async (req, res, next) => {
  try {
    const { error, value } = upgradeRequestSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }
    const currentPlan = resolvePlan(req.user.plan, req.user.role);
    if (currentPlan === value.plan || currentPlan === 'business') {
      return res.status(400).json({
        message: currentPlan === 'business'
          ? 'Ya tienes el plan Business, el más completo.'
          : 'Ya tienes ese plan activo.',
        code: 'PLAN_ALREADY_ACTIVE',
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    user.upgradeRequestedPlan = value.plan;
    user.upgradeRequestedAt = new Date();
    user.upgradeRequestNote = (value.note || '').trim();
    await user.save();

    // Aviso por correo a los administradores globales (best-effort).
    await notifyUpgradeRequest(user, value.plan, user.upgradeRequestNote);

    log('info', `Solicitud de plan ${value.plan} de ${user.email}`);
    res.json({
      message: 'Solicitud enviada. Un administrador activará tu nuevo plan y se comunicará contigo.',
      user: serializeUser(user),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/login — público
// ═══════════════════════════════════════════════════
router.post('/login', async (req, res, next) => {
  try {
    const { error } = loginSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const { email, password } = req.body;
    const ip = getClientIp(req);

    // 🔧 FIX 5: usar findByEmailWithPassword que trae password + failedLoginAttempts
    const user = await User.findByEmailWithPassword(email);

    // No revelar si el email existe o no
    if (!user) {
      // Comparación simulada para reducir diferencias de tiempo (enumeración)
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH).catch(() => false);
      log('warn', `Login fallido (email inexistente): ${email} ip=${ip}`);
      return res.status(401).json({ message: 'Credenciales inválidas' });
    }

    // 🔧 FIX 2: verificar bloqueo/desactivación
    const lockCheck = user.canLogin();
    if (!lockCheck.canLogin) {
      log('warn', `Login bloqueado: ${email} motivo="${lockCheck.reason}" ip=${ip}`);
      return res.status(403).json({ message: lockCheck.reason });
    }

    // Verificar contraseña
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      // 🔧 FIX 3: registrar intento fallido
      const attempt = await user.registerFailedLogin();
      log(
        'warn',
        `Login fallido (password incorrecta): ${email} intentos=${attempt.failedAttempts} ip=${ip}`
      );
      return res.status(401).json({ message: 'Credenciales inválidas' });
    }

    // 🔧 FIX 4: registrar login exitoso
    await user.registerSuccessfulLogin(ip);

    // 🔧 FIX 6: usar signToken centralizado
    const token = signToken(user._id);

    // Empresas a las que tiene acceso (para que el frontend pueda elegir)
    const companies = await Company.find({
      $or: [
        { owner: user._id },
        { members: { $elemMatch: { user: user._id, active: { $ne: false } } } },
      ],
      active: true,
      deletedAt: null,
    })
      .select('_id ruc razonSocial nombreComercial color ambienteSRI')
      .lean();

    log('info', `Login exitoso: ${email} role=${user.role} empresas=${companies.length} ip=${ip}`);

    res.json({
      token,
      user: serializeUser(user),
      companies,
    });
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/refresh — renovar token
// ═══════════════════════════════════════════════════
router.post('/refresh', protect, async (req, res) => {
  const decoded = req.tokenDecoded || {};
  const rawStart = Number(decoded.sessionStart ?? decoded.iat);
  const nowSeconds = Math.floor(Date.now() / 1000);

  if (
    !Number.isFinite(rawStart) ||
    rawStart <= 0 ||
    rawStart > nowSeconds + 60 ||
    nowSeconds - rawStart > MAX_SESSION_AGE_SECONDS
  ) {
    log('warn', `Refresh rechazado por antigüedad máxima de sesión: user=${shortId(req.user._id)}`);
    return res.status(401).json({
      message: 'Tu sesión alcanzó la duración máxima permitida. Inicia sesión nuevamente.',
      code: 'SESSION_EXPIRED',
    });
  }

  const token = signToken(req.user._id, { sessionStart: rawStart });
  log('info', `Token renovado para user=${shortId(req.user._id)}`);
  res.json({ token });
});

// ═══════════════════════════════════════════════════
// GET /api/auth/me — protegido
// ═══════════════════════════════════════════════════
router.get('/me', protect, async (req, res) => {
  // 🔧 FIX 17: devolver solo campos útiles (no los deprecated)
  res.json(serializeUser(req.user));
});

// ═══════════════════════════════════════════════════
// PUT /api/auth/me — actualizar perfil + empresa activa
// ═══════════════════════════════════════════════════
router.put('/me', protect, async (req, res, next) => {
  try {
    const { error, value } = updateMeSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    // ─── Separar campos personales de campos de empresa ───
    const personalFields = ['name', 'phone', 'mobile', 'avatarUrl', 'avatarBase64'];
    const companyFields = [
      'ruc', 'razonSocial', 'nombreComercial', 'dirMatriz',
      'establecimiento', 'puntoEmision', 'direccionEstablecimiento',
      'obligadoContabilidad',
    ];

    const personalUpdates = {};
    const companyUpdates = {};

    Object.entries(value).forEach(([key, val]) => {
      if (personalFields.includes(key)) personalUpdates[key] = val;
      else if (companyFields.includes(key)) companyUpdates[key] = val;
    });

    // ─── Actualizar datos personales en User ───
    if (Object.keys(personalUpdates).length > 0) {
      personalUpdates.updatedBy = req.user._id;
      await User.findByIdAndUpdate(req.user._id, { $set: personalUpdates }, { runValidators: true });
    }

    // ─── Actualizar datos de empresa si vienen ───
    let updatedCompany = null;
    if (Object.keys(companyUpdates).length > 0) {
      const companyId = req.headers['x-company-id'] || req.query.companyId || req.body.companyId;
      if (!companyId || !mongoose.Types.ObjectId.isValid(companyId)) {
        return res.status(400).json({
          message:
            'Los datos de empresa requieren el header X-Company-Id con la empresa activa.',
        });
      }

      // Verificar acceso
      const company = await Company.findOne({
        _id: companyId,
        deletedAt: null,
        $or: [
          { owner: req.user._id },
          { members: { $elemMatch: { user: req.user._id, active: { $ne: false } } } },
        ],
      });
      if (!company) {
        return res.status(403).json({ message: 'No tienes acceso a esa empresa' });
      }

      const role = company.getRoleForUser
        ? company.getRoleForUser(req.user._id)
        : String(company.owner) === String(req.user._id)
          ? 'owner'
          : (company.members || []).find(
              (m) => String(m.user) === String(req.user._id) && m.active !== false
            )?.role || null;
      if (role !== 'owner' && role !== 'admin') {
        return res.status(403).json({
          message: 'Solo el propietario o un administrador de la empresa puede modificar sus datos fiscales.',
          code: 'FORBIDDEN_COMPANY_ROLE',
        });
      }

      // Validación de RUC duplicado (si cambia)
      if (companyUpdates.ruc && companyUpdates.ruc !== company.ruc) {
        const dup = await Company.findOne({
          _id: { $ne: company._id },
          ruc: companyUpdates.ruc,
        });
        if (dup) {
          return res.status(400).json({
            message: `El RUC ${companyUpdates.ruc} ya está registrado en otra empresa`,
          });
        }
      }

      Object.assign(company, companyUpdates);
      company.updatedBy = req.user._id;
      await company.save();
      updatedCompany = company;

      log(
        'info',
        `Empresa ${shortId(company._id)} actualizada por ${req.user.email}: ${Object.keys(companyUpdates).join(',')}`
      );
    }

    // ─── Cargar usuario actualizado ───
    const freshUser = await User.findById(req.user._id);

    res.json({
      user: serializeUser(freshUser),
      company: updatedCompany,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Ya existe una empresa con ese RUC' });
    }
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// PATCH /api/auth/me/password — cambiar contraseña
// ═══════════════════════════════════════════════════
router.patch('/me/password', protect, async (req, res, next) => {
  try {
    const { error, value } = changePasswordSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    const isMatch = await user.comparePassword(value.currentPassword);
    if (!isMatch) {
      return res.status(400).json({ message: 'La contraseña actual es incorrecta' });
    }

    if (value.currentPassword === value.newPassword) {
      return res.status(400).json({ message: 'La nueva contraseña debe ser diferente a la actual' });
    }

    user.changePassword(value.newPassword);
    user.updatedBy = req.user._id;
    await user.save();

    // Generar nuevo token (los anteriores quedan inválidos por passwordChangedAt)
    const newToken = signToken(user._id);

    log('info', `Contraseña cambiada para ${user.email}`);
    res.json({
      message: 'Contraseña actualizada correctamente',
      token: newToken,
    });
  } catch (error) {
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// PATCH /api/auth/me/preferences — preferencias
// ═══════════════════════════════════════════════════
router.patch('/me/preferences', protect, async (req, res, next) => {
  try {
    const { error, value } = updatePreferencesSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    if (value.defaultCompanyId === '') value.defaultCompanyId = null;

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { preferences: { ...req.user.preferences?.toObject?.() || req.user.preferences, ...value } } },
      { new: true, runValidators: true }
    );

    res.json({ preferences: user.preferences });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PATCH /api/auth/me/notifications — preferencias de notificaciones
// ═══════════════════════════════════════════════════
router.patch('/me/notifications', protect, async (req, res, next) => {
  try {
    const { error, value } = updateNotificationsSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { notifications: { ...req.user.notifications?.toObject?.() || req.user.notifications, ...value } } },
      { new: true, runValidators: true }
    );

    res.json({ notifications: user.notifications });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /api/auth/me/notifications — in-app notifications
// ═══════════════════════════════════════════════════
router.get('/me/notifications', protect, async (req, res, next) => {
  try {
    const { unreadOnly } = req.query;
    const user = await User.findById(req.user._id).select('inAppNotifications');
    let notifications = user.inAppNotifications || [];
    if (unreadOnly === 'true') notifications = notifications.filter((n) => !n.read);
    notifications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({
      data: notifications.slice(0, 50),
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PATCH /api/auth/me/notifications/:id/read
// ═══════════════════════════════════════════════════
router.patch('/me/notifications/:id/read', protect, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('inAppNotifications');
    const notif = user.inAppNotifications.id(req.params.id);
    if (!notif) return res.status(404).json({ message: 'Notificación no encontrada' });
    notif.read = true;
    notif.readAt = new Date();
    await user.save();
    res.json({ message: 'Notificación marcada como leída' });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/forgot-password — público
// ═══════════════════════════════════════════════════
router.post('/forgot-password', async (req, res, next) => {
  try {
    const { error, value } = forgotPasswordSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const user = await User.findOne({
      email: value.email.toLowerCase().trim(),
      deletedAt: null,
      active: { $ne: false },
    });

    // Siempre responder 200 para no revelar si el email existe
    if (!user) {
      return res.json({
        message: 'Si el correo existe, recibirás instrucciones para restablecer tu contraseña.',
      });
    }

    const rawToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    const resetUrl = `${frontendUrl}/reset-password/${rawToken}`;

    let emailResult = null;
    try {
      emailResult = await sendPasswordResetEmail(user, rawToken, resetUrl);
    } catch (mailErr) {
      log('error', `Error enviando email de reset a ${user.email}: ${mailErr.message}`);
    }

    if (emailResult && emailResult.success === false) {
      log(
        'warn',
        `Email de reset no enviado a ${user.email}: ${emailResult.reason || emailResult.error || 'desconocido'}`
      );
    } else {
      log('info', `Reset password solicitado para ${user.email}`);
    }

    // Únicamente si se habilita explícitamente en entornos no productivos
    const exposeDevToken =
      process.env.EXPOSE_DEV_RESET_TOKEN === 'true' &&
      process.env.NODE_ENV !== 'production';

    res.json({
      message: 'Si el correo existe, recibirás instrucciones para restablecer tu contraseña.',
      ...(exposeDevToken ? { devToken: rawToken } : {}),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/reset-password/:token — público
// ═══════════════════════════════════════════════════
router.post('/reset-password/:token', async (req, res, next) => {
  try {
    const { error, value } = resetPasswordSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const hashedToken = crypto
      .createHash('sha256')
      .update(req.params.token)
      .digest('hex');

    const user = await User.findByResetToken(hashedToken);
    if (!user) {
      return res.status(400).json({
        message: 'El enlace es inválido o ha expirado. Solicita uno nuevo.',
      });
    }

    user.changePassword(value.password);
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();

    log('info', `Contraseña restablecida para ${user.email}`);
    res.json({ message: 'Contraseña restablecida correctamente. Ya puedes iniciar sesión.' });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /api/auth/users — solo admin (crear usuario)
// ═══════════════════════════════════════════════════
router.post('/users', protect, requireAdmin, async (req, res, next) => {
  try {
    const { error, value } = createUserSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    // 🔧 FIX 16: usar helper
    if (await User.emailExists(value.email)) {
      return res.status(400).json({ message: 'El email ya está registrado' });
    }

    // Separar datos personales de empresa
    const {
      ruc, razonSocial, nombreComercial, dirMatriz,
      establecimiento, puntoEmision, direccionEstablecimiento,
      ...userData
    } = value;

    const plan = userData.plan || (userData.role === 'admin' ? 'business' : 'pro');
    const user = await User.create({
      ...userData,
      plan,
      planLimits: limitsForPlan(plan),
      emailVerified: true, // creado por admin = verificado
      createdBy: req.user._id,
    });

    // Si vienen datos de empresa, crear la Company
    let company = null;
    if (ruc && razonSocial && dirMatriz) {
      try {
        company = await Company.create({
          ruc,
          razonSocial,
          nombreComercial: nombreComercial || razonSocial,
          dirMatriz,
          establecimiento: establecimiento || '001',
          puntoEmision: puntoEmision || '001',
          direccionEstablecimiento: direccionEstablecimiento || dirMatriz,
          obligadoContabilidad: true,
          owner: user._id,
          members: [{ user: user._id, role: 'owner' }],
          createdBy: req.user._id,
        });
      } catch (companyErr) {
        // Si falla la creación de la empresa, eliminar el usuario para no dejarlo huérfano
        await user.deleteOne();
        throw companyErr;
      }
    }

    log('info', `Usuario creado por admin: ${user.email} role=${user.role}`);
    res.status(201).json({
      user: serializeUser(user),
      company,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'El email o RUC ya está registrado' });
    }
    next(error);
  }
});

// ═══════════════════════════════════════════════════
// GET /api/auth/users — solo admin (con paginación)
// ═══════════════════════════════════════════════════
router.get('/users', protect, requireAdmin, async (req, res, next) => {
  try {
    const { search, role, active, page = 1, limit = 50 } = req.query;
    const filter = { deletedAt: null };
    if (role) filter.role = role;
    if (active !== undefined) filter.active = active === 'true';
    if (search) {
      const regex = safeRegex(search);
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const [users, total] = await Promise.all([
      User.find(filter)
        .select('-password -passwordChangedAt -passwordResetToken -passwordResetExpires -twoFactorSecret -twoFactorBackupCodes -failedLoginAttempts')
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      User.countDocuments(filter),
    ]);

    res.json({
      data: users,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PATCH /api/auth/users/:id — solo admin (actualizar usuario)
// ═══════════════════════════════════════════════════
router.patch('/users/:id', protect, requireAdmin, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const { error, value } = updateUserSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const user = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    // No permitir que el admin se desactive a sí mismo
    if (user._id.toString() === req.user._id.toString() && value.active === false) {
      return res.status(400).json({ message: 'No puedes desactivar tu propia cuenta' });
    }

    // No permitir quitar el último admin
    if (value.role && value.role !== 'admin' && user.role === 'admin') {
      const adminCount = await User.countDocuments({ role: 'admin', active: true, deletedAt: null });
      if (adminCount <= 1) {
        return res.status(400).json({
          message: 'No puedes quitar el rol de admin al último administrador del sistema',
        });
      }
    }

    const previousPlan = user.plan || null;
    const nextPlan = value.plan === undefined ? previousPlan : (value.plan || null);
    const planChanged = nextPlan !== previousPlan;

    Object.assign(user, value);
    if (value.plan !== undefined) user.plan = nextPlan;
    user.updatedBy = req.user._id;
    if (planChanged) {
      // Al activar o cambiar un plan se limpia la solicitud pendiente.
      user.upgradeRequestedPlan = null;
      user.upgradeRequestedAt = null;
      user.upgradeRequestNote = '';
    }
    await user.save();

    // Si el admin cambió el plan, sincronizar las empresas de las que es dueño.
    if (planChanged) {
      await Company.updateMany(
        { owner: user._id, deletedAt: null },
        { $set: { plan: nextPlan, planLimits: limitsForPlan(nextPlan) } }
      );
    }

    log('info', `Usuario actualizado por admin: ${user.email} → ${Object.keys(value).join(',')}${planChanged ? ` plan=${value.plan}` : ''}`);
    res.json(serializeUser(user));
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// DELETE /api/auth/users/:id — solo admin (soft delete)
// ═══════════════════════════════════════════════════
router.delete('/users/:id', protect, requireAdmin, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'No puedes eliminarte a ti mismo' });
    }

    const user = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    // No permitir eliminar el último admin
    if (user.role === 'admin') {
      const adminCount = await User.countDocuments({
        role: 'admin',
        active: true,
        deletedAt: null,
      });
      if (adminCount <= 1) {
        return res.status(400).json({
          message: 'No puedes eliminar el último administrador del sistema',
        });
      }
    }

    // 🔧 FIX 9: soft delete + desactivar
    user.active = false;
    user.deletedAt = new Date();
    user.deletedBy = req.user._id;
    user.updatedBy = req.user._id;
    await user.save();

    log('info', `Usuario eliminado (soft) por admin: ${user.email}`);
    res.json({ message: 'Usuario eliminado' });
  } catch (error) { next(error); }
});

module.exports = router;