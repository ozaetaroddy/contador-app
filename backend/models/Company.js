const mongoose = require('mongoose');

// ─── Constantes ──────────────────────────────────────
const PROVINCIAS_EC = new Set([
  '01','02','03','04','05','06','07','08','09','10',
  '11','12','13','14','15','16','17','18','19','20',
  '21','22','23','24','30', // 30 = galápagos
]);

const REGIMENES = {
  general: { obligadoContabilidad: true, rimpe: false },
  rimpe_emprendedor: { obligadoContabilidad: false, rimpe: true },
  rimpe_negocio_popular: { obligadoContabilidad: false, rimpe: true },
  rise: { obligadoContabilidad: false, rimpe: true },
};

const PLAN_LIMITS = {
  free: { invoicesPerMonth: 50, companies: 1, users: 1, products: 100 },
  pro: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 },
  business: { invoicesPerMonth: -1, companies: -1, users: -1, products: -1 }, // -1 = ilimitado
};

// ─── Helpers de validación ───────────────────────────
/**
 * Valida un RUC ecuatoriano (13 dígitos, módulo 11).
 * Retorna { valid: boolean, error?: string }
 */
function validateCedulaEC(cedula) {
  if (!cedula || typeof cedula !== 'string') return { valid: false, error: 'Cédula vacía' };
  const clean = cedula.trim();
  if (!/^\d{10}$/.test(clean)) {
    return { valid: false, error: 'La cédula debe tener 10 dígitos numéricos' };
  }
  if (!PROVINCIAS_EC.has(clean.slice(0, 2))) {
    return { valid: false, error: `Provincia "${clean.slice(0, 2)}" inválida` };
  }
  const tercerDigito = parseInt(clean[2], 10);
  if (tercerDigito >= 6) {
    return { valid: false, error: 'Tercer dígito inválido para cédula' };
  }

  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let producto = parseInt(clean[i], 10) * (i % 2 === 0 ? 2 : 1);
    if (producto > 9) producto -= 9;
    suma += producto;
  }
  const residuo = suma % 10;
  const esperado = residuo === 0 ? 0 : 10 - residuo;
  if (parseInt(clean[9], 10) !== esperado) {
    return { valid: false, error: `Dígito verificador inválido (esperado ${esperado})` };
  }
  return { valid: true };
}

function validateRucEC(ruc) {
  if (!ruc || typeof ruc !== 'string') return { valid: false, error: 'RUC vacío' };
  const clean = ruc.trim();
  if (!/^\d{13}$/.test(clean)) return { valid: false, error: 'El RUC debe tener 13 dígitos numéricos' };

  const provincia = clean.slice(0, 2);
  if (!PROVINCIAS_EC.has(provincia)) {
    return { valid: false, error: `Provincia "${provincia}" inválida` };
  }

  const tercerDigito = parseInt(clean[2], 10);
  const establecimiento = clean.slice(10, 13);

  // Tercer dígito: 0-5 persona natural, 6 sociedad, 9 extranjero.
  if (tercerDigito > 5 && tercerDigito !== 6 && tercerDigito !== 9) {
    return { valid: false, error: 'Tercer dígito inválido para RUC' };
  }

  // Persona natural: los primeros 10 dígitos deben ser una cédula válida.
  if (tercerDigito < 6) {
    const cedulaResult = validateCedulaEC(clean.slice(0, 10));
    if (!cedulaResult.valid) return cedulaResult;
    return { valid: true, establecimiento };
  }

  // Sociedad (6) o extranjero (9): módulo 11.
  const coeficientes = [4, 3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    suma += parseInt(clean[i], 10) * coeficientes[i];
  }
  const residuo = suma % 11;
  const esperado = residuo === 0 ? 0 : 11 - residuo;
  if (esperado >= 10) {
    return { valid: false, error: 'RUC con dígito verificador inválido' };
  }
  const digitoValidador = parseInt(clean[9], 10);
  if (digitoValidador !== esperado) {
    return { valid: false, error: `Dígito verificador inválido (esperado ${esperado}, recibido ${digitoValidador})` };
  }

  return { valid: true, establecimiento };
}

// ─── Subdocumentos ───────────────────────────────────
const certificateSchema = new mongoose.Schema({
  p12Encrypted: { type: String, select: false },
  p12PasswordEncrypted: { type: String, select: false },
  uploadedAt: { type: Date },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  subject: { type: String },        // CN del titular
  issuer: { type: String },         // CN de la CA
  serialNumber: { type: String },
  expiresAt: { type: Date },
  startDate: { type: Date },
  fileHash: { type: String },       // SHA-256 del .p12 original (para dedupe)
}, { _id: false });

const addressSchema = new mongoose.Schema({
  provincia: { type: String, trim: true, maxlength: 2 },
  canton: { type: String, trim: true, maxlength: 100 },
  parroquia: { type: String, trim: true, maxlength: 100 },
  callePrincipal: { type: String, trim: true, maxlength: 200 },
  numero: { type: String, trim: true, maxlength: 20 },
  calleSecundaria: { type: String, trim: true, maxlength: 200 },
  referencia: { type: String, trim: true, maxlength: 300 },
}, { _id: false });

const settingsSchema = new mongoose.Schema({
  defaultTaxRate: { type: Number, default: 15, min: 0, max: 100 },
  defaultRetentionRent: { type: Number, default: 1.75, min: 0, max: 100 },
  defaultRetentionIva: { type: Number, default: 30, min: 0, max: 100 }, // 30/70/100
  sendOverdueEmail: { type: Boolean, default: true },
  overdueEmailDays: { type: Number, default: 3, min: 0, max: 90 },
  invoicePrefix: { type: String, default: '', maxlength: 10 },
}, { _id: false });

// ─── Schema principal ────────────────────────────────
const companySchema = new mongoose.Schema(
  {
    // ─── Datos del emisor (SRI) ───────────────────
    ruc: {
      type: String,
      required: [true, 'El RUC es obligatorio'],
      trim: true,
      validate: {
        validator: (v) => validateRucEC(v).valid,
        message: (props) => validateRucEC(props.value).error || 'RUC inválido',
      },
    },
    razonSocial: { type: String, required: true, trim: true, maxlength: 300 },
    nombreComercial: { type: String, trim: true, maxlength: 300 },
    dirMatriz: { type: String, required: true, trim: true, maxlength: 500 },

    establecimiento: {
      type: String,
      default: '001',
      match: [/^\d{3}$/, 'El establecimiento debe ser 3 dígitos (ej: 001)'],
    },
    puntoEmision: {
      type: String,
      default: '001',
      match: [/^\d{3}$/, 'El punto de emisión debe ser 3 dígitos (ej: 001)'],
    },
    direccionEstablecimiento: { type: String, trim: true, maxlength: 500 },

    // Dirección estructurada (requerida por ATS y reportes SRI)
    address: { type: addressSchema, default: {} },

    // Contacto
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    phone: { type: String, trim: true, maxlength: 30 },
    website: { type: String, trim: true, maxlength: 300 },

    // Actividad económica (CIIU del SRI)
    activityCode: { type: String, trim: true, maxlength: 10 },
    activityDescription: { type: String, trim: true, maxlength: 500 },

    // ─── Régimen tributario ───────────────────────
    regimen: {
      type: String,
      enum: Object.keys(REGIMENES),
      default: 'general',
    },
    obligadoContabilidad: { type: Boolean, default: true },
    contribuyenteEspecial: { type: String, trim: true, maxlength: 20 },
    agenteRetencion: { type: String, trim: true, maxlength: 20 },
    rimpe: { type: Boolean, default: false }, // derivado del régimen

    // ─── Configuración del SRI ────────────────────
    ambienteSRI: { type: String, enum: ['1', '2'], default: '1' }, // 1=pruebas, 2=producción
    certificado: { type: certificateSchema, default: {} },

    // ─── Configuración contable ───────────────────
    fiscalYear: { type: Number, default: () => new Date().getFullYear() },
    timezone: { type: String, default: 'America/Guayaquil' },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    settings: { type: settingsSchema, default: () => ({}) },

    // ─── Relación con usuarios ────────────────────
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    members: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        role: {
          type: String,
          enum: ['owner', 'admin', 'accountant', 'assistant'],
          default: 'accountant',
        },
        addedAt: { type: Date, default: Date.now },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        active: { type: Boolean, default: true },
      },
    ],

    // ─── UI ───────────────────────────────────────
    logoUrl: { type: String, trim: true, maxlength: 500 },
    logoBase64: { type: String, maxlength: 500000 }, // ~370 KB en base64 (para RIDE embebido)
    color: {
      type: String,
      default: '#2563eb',
      match: [/^#[0-9a-fA-F]{6}$/, 'El color debe ser hex (ej: #2563eb)'],
    },

    // ─── Plan comercial ───────────────────────────
    plan: { type: String, enum: Object.keys(PLAN_LIMITS), default: 'free' },
    planLimits: {
      invoicesPerMonth: { type: Number, default: PLAN_LIMITS.free.invoicesPerMonth },
      companies: { type: Number, default: PLAN_LIMITS.free.companies },
      users: { type: Number, default: PLAN_LIMITS.free.users },
      products: { type: Number, default: PLAN_LIMITS.free.products },
    },

    // ─── Estado ───────────────────────────────────
    active: { type: Boolean, default: true, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
companySchema.index({ 'members.user': 1 });
companySchema.index({ owner: 1, deletedAt: 1 });
companySchema.index({ razonSocial: 'text', nombreComercial: 'text' });
companySchema.index({ ruc: 1 }, { unique: true });
companySchema.index({ active: 1, deletedAt: 1 });

// ─── Hooks ───────────────────────────────────────────
// 1. Derivar `rimpe` y `obligadoContabilidad` desde `regimen` si no son coherentes
companySchema.pre('validate', function (next) {
  if (this.isModified('regimen') && REGIMENES[this.regimen]) {
    const cfg = REGIMENES[this.regimen];
    this.rimpe = cfg.rimpe;
    // Solo forzar obligadoContabilidad si el régimen lo determina
    // (no sobrescribimos si el usuario lo cambió explícitamente en general)
    if (cfg.rimpe) this.obligadoContabilidad = false;
  }
  next();
});

// 2. Auto-añadir owner a members si falta + eliminar duplicados + validar roles
companySchema.pre('save', function (next) {
  if (!this.owner) return next();

  const ownerId = this.owner.toString();

  // ¿Está el owner en members?
  const ownerInMembers = (this.members || []).some(
    (m) => m.user && m.user.toString() === ownerId
  );

  if (!ownerInMembers) {
    this.members = this.members || [];
    this.members.unshift({ user: this.owner, role: 'owner' });
  } else {
    // Asegurar que el owner tenga role 'owner'
    this.members = this.members.map((m) =>
      m.user && m.user.toString() === ownerId ? { ...m.toObject?.() ?? m, role: 'owner' } : m
    );
  }

  // Eliminar duplicados (quedarse con el primero)
  const seen = new Set();
  this.members = this.members.filter((m) => {
    const id = m.user?.toString();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  next();
});

// 3. Sincronizar planLimits cuando cambia el plan
companySchema.pre('save', function (next) {
  if (this.isModified('plan') && PLAN_LIMITS[this.plan]) {
    const limits = PLAN_LIMITS[this.plan];
    this.planLimits = {
      invoicesPerMonth: limits.invoicesPerMonth,
      companies: limits.companies,
      users: limits.users,
      products: limits.products,
    };
  }
  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Verifica si el certificado está cargado y vigente.
 */
companySchema.methods.getCertificateStatus = function () {
  const cert = this.certificado || {};
  if (!cert.uploadedAt) {
    return { hasCertificate: false, isExpired: false, daysRemaining: null, isExpiringSoon: false };
  }
  if (!cert.expiresAt) {
    return { hasCertificate: true, isExpired: false, daysRemaining: null, isExpiringSoon: false };
  }
  const days = Math.floor(
    (new Date(cert.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  );
  return {
    hasCertificate: true,
    isExpired: days < 0,
    daysRemaining: days,
    isExpiringSoon: days >= 0 && days < 30,
    subject: cert.subject,
    expiresAt: cert.expiresAt,
  };
};

/**
 * ¿Está la empresa lista para emitir al SRI en modo producción?
 */
companySchema.methods.isReadyForProduction = function () {
  if (this.ambienteSRI !== '2') return { ready: false, reason: 'Empresa en modo pruebas' };
  if (!this.certificado?.p12Encrypted) return { ready: false, reason: 'Sin certificado cargado' };
  const st = this.getCertificateStatus();
  if (st.isExpired) return { ready: false, reason: 'Certificado vencido' };
  if (!this.ruc || !this.razonSocial || !this.dirMatriz) {
    return { ready: false, reason: 'Faltan datos del emisor' };
  }
  return { ready: true };
};

/**
 * Devuelve el rol del usuario dentro de la empresa, o null.
 */
companySchema.methods.getRoleForUser = function (userId) {
  if (!userId) return null;
  const uid = userId.toString();
  if (this.owner?.toString() === uid) return 'owner';
  const members = Array.isArray(this.members) ? this.members : [];
  const member = members.find((m) => m.user?.toString() === uid && m.active !== false);
  return member?.role || null;
};

// ─── Métodos static ──────────────────────────────────
companySchema.statics.validateRuc = validateRucEC;
companySchema.statics.PLAN_LIMITS = PLAN_LIMITS;
companySchema.statics.REGIMENES = REGIMENES;

// ─── toJSON ──────────────────────────────────────────
companySchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    // Nunca exponer campos encriptados del certificado
    if (ret.certificado) {
      delete ret.certificado.p12Encrypted;
      delete ret.certificado.p12PasswordEncrypted;
    }
    return ret;
  },
});

module.exports = mongoose.model('Company', companySchema);