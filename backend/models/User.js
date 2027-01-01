const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  validatePasswordStrength,
} = require('../utils/password');
const { PLAN_KEYS, EMPTY_LIMITS, limitsForPlan, resolvePlan } = require('../config/plans');

// ─── Constantes ──────────────────────────────────────
const BCRYPT_ROUNDS = 12;                 // 10 → 12 (mejor seguridad en 2026)
const MAX_FAILED_ATTEMPTS = 5;            // bloqueo tras 5 intentos fallidos
const LOCK_DURATION_MS = 15 * 60 * 1000;  // 15 minutos de bloqueo
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hora de validez

// Roles globales del sistema (independientes de los roles por empresa)
const GLOBAL_ROLES = {
  admin: 'admin',           // control total del sistema (crear usuarios, configurar empresa)
  accountant: 'accountant', // acceso completo a la contabilidad de sus empresas
  viewer: 'viewer',         // solo lectura (auditoría, clientes externos)
};

// Regex de email estándar (suficiente para validación, no exhaustiva)
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ─── Subdocumentos ───────────────────────────────────
const preferencesSchema = new mongoose.Schema(
  {
    language: { type: String, default: 'es', maxlength: 5 },        // es, en, pt
    theme: { type: String, default: 'light', enum: ['light', 'dark', 'auto'] },
    timezone: { type: String, default: 'America/Guayaquil' },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    dateFormat: { type: String, default: 'dd/mm/yyyy', maxlength: 20 },
    defaultCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company' }, // empresa activa por defecto
  },
  { _id: false }
);

const notificationsSchema = new mongoose.Schema(
  {
    email: { type: Boolean, default: true },
    invoiceOverdue: { type: Boolean, default: true },
    invoicePaid: { type: Boolean, default: true },
    lowStock: { type: Boolean, default: true },
    sriRejected: { type: Boolean, default: true },
    weeklySummary: { type: Boolean, default: false },
    monthlyReport: { type: Boolean, default: false },
  },
  { _id: false }
);

const notificationRefSchema = new mongoose.Schema(
  {
    type: { type: String, required: true }, // 'invoice_overdue', 'sri_rejected', etc.
    title: { type: String, required: true },
    message: { type: String },
    link: { type: String },                 // ruta en el frontend
    read: { type: Boolean, default: false },
    readAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

// ─── Schema principal ────────────────────────────────
const userSchema = new mongoose.Schema(
  {
    // ─── Identidad ────────────────────────────────
    name: {
      type: String,
      required: [true, 'El nombre es obligatorio'],
      trim: true,
      maxlength: [100, 'El nombre no puede exceder 100 caracteres'],
    },
    email: {
      type: String,
      required: [true, 'El email es obligatorio'],
      lowercase: true,
      trim: true,
      maxlength: 200,
      validate: {
        validator: (v) => EMAIL_REGEX.test(v),
        message: 'Email inválido',
      },
    },
    phone: { type: String, trim: true, maxlength: 30 },
    mobile: { type: String, trim: true, maxlength: 30 },
    avatarUrl: { type: String, trim: true, maxlength: 500 },
    avatarBase64: { type: String, maxlength: 500000 }, // ~370 KB

    // ─── Autenticación ────────────────────────────
    password: {
      type: String,
      required: [true, 'La contraseña es obligatoria'],
      minlength: [PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`],
      maxlength: [PASSWORD_MAX_LENGTH, `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres`],
      validate: {
        validator: (value) => validatePasswordStrength(value) === null,
        message:
          'La contraseña debe incluir al menos una letra mayúscula, una minúscula, un número y un símbolo',
      },
      select: false,
    },
    passwordChangedAt: { type: Date, select: false }, // para invalidar JWT
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },

    // ─── Verificación de email ────────────────────
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date },
    emailVerificationToken: { type: String, select: false },
    emailVerificationExpires: { type: Date, select: false },

    // ─── Seguridad ────────────────────────────────
    failedLoginAttempts: { type: Number, default: 0, select: false },
    lockedUntil: { type: Date, select: false },
    lastLoginAt: { type: Date },
    lastLoginIp: { type: String, maxlength: 50 },
    lastActivityAt: { type: Date },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false },
    twoFactorBackupCodes: { type: [String], default: [], select: false },

    // ─── Rol global del sistema ───────────────────
    role: {
      type: String,
      enum: Object.values(GLOBAL_ROLES),
      default: 'accountant',
      index: true,
    },

    // ─── Plan comercial del contador ──────────────
    // null = cuenta pendiente de activación (sin plan comercial activo).
    plan: {
      type: String,
      enum: [...PLAN_KEYS, null],
      default: null,
      index: true,
    },
    planLimits: {
      invoicesPerMonth: { type: Number, default: EMPTY_LIMITS.invoicesPerMonth },
      companies: { type: Number, default: EMPTY_LIMITS.companies },
      users: { type: Number, default: EMPTY_LIMITS.users },
      products: { type: Number, default: EMPTY_LIMITS.products },
    },
    termsAcceptedAt: { type: Date },
    termsVersion: { type: String, maxlength: 20 },
    // Solicitud de plan (registro público o cambio de plan; activación manual)
    upgradeRequestedPlan: { type: String, enum: [...PLAN_KEYS, null], default: null },
    upgradeRequestedAt: { type: Date, default: null },
    upgradeRequestNote: { type: String, maxlength: 500, default: '' },

    // ─── Preferencias ─────────────────────────────
    preferences: { type: preferencesSchema, default: () => ({}) },
    notifications: { type: notificationsSchema, default: () => ({}) },
    inAppNotifications: { type: [notificationRefSchema], default: [] },

    // ─── Estado ───────────────────────────────────
    active: { type: Boolean, default: true, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Auditoría ────────────────────────────────
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── DEPRECATED: campos movidos a Company ─────
    // ⚠️ Estos campos existían cuando el sistema no era multiempresa.
    //    Ahora viven en `Company`. Se mantienen para compatibilidad
    //    temporal con `server.js` seed y no deberían usarse en código nuevo.
    //    Eliminar después de migrar `seedInitialAdmin` y `auth.routes.js`.
    ruc: { type: String, trim: true },
    razonSocial: { type: String, trim: true },
    nombreComercial: { type: String, trim: true },
    dirMatriz: { type: String, trim: true },
    establecimiento: { type: String },
    puntoEmision: { type: String },
    direccionEstablecimiento: { type: String, trim: true },
    obligadoContabilidad: { type: Boolean },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1, active: 1 });
userSchema.index({ active: 1, deletedAt: 1 });
userSchema.index({ lastLoginAt: -1 });
// ⚠️ El índice `ruc` es obsoleto (migrar a Company). Se mantiene por compatibilidad.
userSchema.index({ ruc: 1 }, { unique: true, sparse: true });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-save: hashear contraseña y actualizar passwordChangedAt.
 */
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  try {
    const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);
    // Marca el momento real del cambio. La validación de tokens usa una
    // tolerancia de 1s para permitir el token emitido inmediatamente después.
    this.passwordChangedAt = new Date();
    return;
  } catch (error) {
    throw error;
  }
});

/**
 * Pre-save: sanitizar email.
 */
userSchema.pre('save', function () {
  if (this.email) this.email = this.email.toLowerCase().trim();
  return;
});

/**
 * Pre-save: sincronizar límites cuando cambia el plan.
 */
userSchema.pre('save', function () {
  if (this.isModified('plan') || !this.planLimits) {
    this.planLimits = limitsForPlan(this.plan);
  }
  return;
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Compara una contraseña candidata contra el hash almacenado.
 * Funciona aunque el campo `password` no haya sido cargado (devuelve false).
 */
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password || !candidatePassword) return false;
  try {
    return await bcrypt.compare(candidatePassword, this.password);
  } catch {
    return false;
  }
};

/**
 * Cambia la contraseña y marca `passwordChangedAt`.
 * El `save()` posterior hashea el nuevo valor.
 */
userSchema.methods.changePassword = function (newPassword) {
  const passwordError = validatePasswordStrength(newPassword);
  if (passwordError) {
    throw new Error(passwordError);
  }
  this.password = newPassword;
  this.failedLoginAttempts = 0;
  this.lockedUntil = undefined;
  return this;
};

/**
 * ¿La cuenta está bloqueada por intentos fallidos?
 */
userSchema.methods.isLocked = function () {
  if (!this.lockedUntil) return false;
  return this.lockedUntil > new Date();
};

/**
 * ¿La cuenta está activa y no bloqueada?
 */
userSchema.methods.canLogin = function () {
  if (this.active === false) return { canLogin: false, reason: 'La cuenta está desactivada' };
  if (this.deletedAt) return { canLogin: false, reason: 'La cuenta fue eliminada' };
  if (this.isLocked()) {
    return {
      canLogin: false,
      reason: `La cuenta está bloqueada hasta ${this.lockedUntil.toLocaleString('es-EC')}`,
    };
  }
  return { canLogin: true, reason: null };
};

/**
 * Registra un intento de login fallido. Bloquea tras N intentos.
 */
userSchema.methods.registerFailedLogin = async function () {
  this.failedLoginAttempts = (this.failedLoginAttempts || 0) + 1;
  if (this.failedLoginAttempts >= MAX_FAILED_ATTEMPTS) {
    this.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
  }
  await this.save({ validateBeforeSave: false });
  return {
    failedAttempts: this.failedLoginAttempts,
    lockedUntil: this.lockedUntil,
  };
};

/**
 * Registra un login exitoso. Reinicia intentos fallidos.
 */
userSchema.methods.registerSuccessfulLogin = async function (ip) {
  this.failedLoginAttempts = 0;
  this.lockedUntil = undefined;
  this.lastLoginAt = new Date();
  this.lastActivityAt = new Date();
  if (ip) this.lastLoginIp = ip;
  await this.save({ validateBeforeSave: false });
};

/**
 * ¿El usuario tiene alguno de los roles indicados?
 */
userSchema.methods.hasRole = function (...roles) {
  return roles.includes(this.role);
};

/**
 * Genera token de reset de contraseña (válido 1 hora).
 */
userSchema.methods.createPasswordResetToken = function () {
  const crypto = require('crypto');
  const rawToken = crypto.randomBytes(32).toString('hex');
  this.passwordResetToken = crypto
    .createHash('sha256')
    .update(rawToken)
    .digest('hex');
  this.passwordResetExpires = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
  return rawToken; // el cliente recibe este, no el hash
};

/**
 * Genera token de verificación de email (válido 24h).
 */
userSchema.methods.createEmailVerificationToken = function () {
  const crypto = require('crypto');
  const rawToken = crypto.randomBytes(32).toString('hex');
  this.emailVerificationToken = crypto
    .createHash('sha256')
    .update(rawToken)
    .digest('hex');
  this.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return rawToken;
};

/**
 * Resumen público (para listados, sin datos sensibles).
 */
userSchema.methods.publicInfo = function () {
  return {
    _id: this._id,
    name: this.name,
    email: this.email,
    role: this.role,
    plan: resolvePlan(this.plan, this.role),
    planLimits: limitsForPlan(resolvePlan(this.plan, this.role)),
    upgradeRequestedPlan: this.upgradeRequestedPlan || null,
    upgradeRequestedAt: this.upgradeRequestedAt || null,
    active: this.active,
    emailVerified: this.emailVerified,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
    avatarUrl: this.avatarUrl,
  };
};

// ─── Métodos static ──────────────────────────────────
userSchema.statics.GLOBAL_ROLES = GLOBAL_ROLES;

/**
 * Busca un usuario por email incluyendo el password.
 * Uso típico en login.
 */
userSchema.statics.findByEmailWithPassword = function (email) {
  return this.findOne({
    email: email.toLowerCase().trim(),
    deletedAt: null,
  }).select(
    '+password +passwordChangedAt +failedLoginAttempts +lockedUntil'
  );
};

/**
 * ¿El email ya está registrado?
 */
userSchema.statics.emailExists = async function (email) {
  const found = await this.exists({ email: email.toLowerCase().trim() });
  return !!found;
};

/**
 * Búsqueda por token de reset (hash SHA-256).
 */
userSchema.statics.findByResetToken = function (hashedToken) {
  return this.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpires: { $gt: new Date() },
    deletedAt: null,
    active: { $ne: false },
  }).select('+passwordResetToken +passwordResetExpires');
};

/**
 * Búsqueda por token de verificación de email.
 */
userSchema.statics.findByEmailVerificationToken = function (hashedToken) {
  return this.findOne({
    emailVerificationToken: hashedToken,
    emailVerificationExpires: { $gt: new Date() },
  }).select('+emailVerificationToken +emailVerificationExpires');
};

// ─── toJSON ──────────────────────────────────────────
userSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.password;
    delete ret.passwordChangedAt;
    delete ret.passwordResetToken;
    delete ret.passwordResetExpires;
    delete ret.emailVerificationToken;
    delete ret.emailVerificationExpires;
    delete ret.twoFactorSecret;
    delete ret.twoFactorBackupCodes;
    delete ret.failedLoginAttempts;
    delete ret.lockedUntil;
    return ret;
  },
});

module.exports = mongoose.model('User', userSchema);