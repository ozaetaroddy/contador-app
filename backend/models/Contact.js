const mongoose = require('mongoose');
const { safeRegex } = require('../utils/security');

// ─── Constantes SRI ──────────────────────────────────
const TAX_TYPES = {
  RUC: '04',
  CEDULA: '05',
  PASAPORTE: '06',
  CONSUMIDOR_FINAL: '07',
  EXTERIOR: '08',
  PLACA: '09',
};

const PROVINCIAS_EC = new Set([
  '01','02','03','04','05','06','07','08','09','10',
  '11','12','13','14','15','16','17','18','19','20',
  '21','22','23','24','30',
]);

// ─── Validadores fiscales ────────────────────────────
/**
 * Valida una cédula ecuatoriana (10 dígitos, módulo 10).
 * Retorna { valid, error }
 */
function validateCedulaEC(cedula) {
  if (!cedula || typeof cedula !== 'string') return { valid: false, error: 'Cédula vacía' };
  const clean = cedula.trim();
  if (!/^\d{10}$/.test(clean)) return { valid: false, error: 'La cédula debe tener 10 dígitos numéricos' };

  const provincia = clean.slice(0, 2);
  if (!PROVINCIAS_EC.has(provincia)) return { valid: false, error: `Provincia "${provincia}" inválida` };

  const tercerDigito = parseInt(clean[2], 10);
  if (tercerDigito >= 6) return { valid: false, error: 'Tercer dígito inválido para cédula' };

  // Módulo 10
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let mult = parseInt(clean[i], 10) * (i % 2 === 0 ? 2 : 1);
    if (mult > 9) mult -= 9;
    suma += mult;
  }
  const residuo = suma % 10;
  const digitoValidador = parseInt(clean[9], 10);
  const esperado = residuo === 0 ? 0 : 10 - residuo;

  if (digitoValidador !== esperado) {
    return { valid: false, error: `Dígito verificador inválido (esperado ${esperado})` };
  }
  return { valid: true };
}

/**
 * Valida un RUC ecuatoriano (13 dígitos, módulo 11).
 */
function validateRucEC(ruc) {
  if (!ruc || typeof ruc !== 'string') return { valid: false, error: 'RUC vacío' };
  const clean = ruc.trim();
  if (!/^\d{13}$/.test(clean)) return { valid: false, error: 'El RUC debe tener 13 dígitos numéricos' };

  const provincia = clean.slice(0, 2);
  if (!PROVINCIAS_EC.has(provincia)) return { valid: false, error: `Provincia "${provincia}" inválida` };

  // RUC de persona natural: primeros 10 dígitos son cédula válida + establecimiento
  const tercerDigito = parseInt(clean[2], 10);
  const establecimiento = clean.slice(10, 13);

  if (!/^\d{3}$/.test(establecimiento)) {
    return { valid: false, error: 'Los últimos 3 dígitos (establecimiento) son inválidos' };
  }

  // Persona natural: cédula + 001
  if (tercerDigito < 6) {
    if (establecimiento !== '001') {
      return { valid: false, error: 'RUC de persona natural debe terminar en 001' };
    }
    return validateCedulaEC(clean.slice(0, 10));
  }

  // Sociedad privada / entidad pública: módulo 11
  if (tercerDigito === 9) {
    const coeficientes = [4, 3, 2, 7, 6, 5, 4, 3, 2];
    let suma = 0;
    for (let i = 0; i < 9; i++) {
      suma += parseInt(clean[i], 10) * coeficientes[i];
    }
    const residuo = suma % 11;
    const digitoValidador = parseInt(clean[9], 10);
    let esperado = residuo === 0 ? 0 : 11 - residuo;
    if (esperado === 11) esperado = 0;
    if (digitoValidador !== esperado) {
      return { valid: false, error: `Dígito verificador inválido (esperado ${esperado})` };
    }
    return { valid: true };
  }

  // Otros casos (tercer dígito 6): válido por estructura
  return { valid: true };
}

/**
 * Valida el par (taxId, taxType) y devuelve el taxId normalizado.
 */
function validateTaxIdentification(taxType, taxId) {
  const id = (taxId || '').trim();

  // Consumidor final no lleva identificación
  if (taxType === TAX_TYPES.CONSUMIDOR_FINAL) {
    return { valid: true, normalized: '9999999999999' };
  }

  // RUC
  if (taxType === TAX_TYPES.RUC) {
    if (!id) return { valid: false, error: 'El RUC es obligatorio para este tipo de identificación' };
    return validateRucEC(id);
  }

  // Cédula
  if (taxType === TAX_TYPES.CEDULA) {
    if (!id) return { valid: false, error: 'La cédula es obligatoria para este tipo de identificación' };
    return validateCedulaEC(id);
  }

  // Pasaporte, exterior, placa: solo validar longitud
  if ([TAX_TYPES.PASAPORTE, TAX_TYPES.EXTERIOR, TAX_TYPES.PLACA].includes(taxType)) {
    if (!id) return { valid: false, error: 'La identificación es obligatoria para este tipo' };
    if (id.length < 3 || id.length > 20) {
      return { valid: false, error: 'La identificación debe tener entre 3 y 20 caracteres' };
    }
    return { valid: true };
  }

  return { valid: true };
}

// ─── Subdocumentos ───────────────────────────────────
const addressSchema = new mongoose.Schema({
  provincia: { type: String, trim: true, maxlength: 2 },
  canton: { type: String, trim: true, maxlength: 100 },
  parroquia: { type: String, trim: true, maxlength: 100 },
  callePrincipal: { type: String, trim: true, maxlength: 200 },
  numero: { type: String, trim: true, maxlength: 20 },
  calleSecundaria: { type: String, trim: true, maxlength: 200 },
  referencia: { type: String, trim: true, maxlength: 300 },
}, { _id: false });

const statsSchema = new mongoose.Schema({
  totalSales: { type: Number, default: 0 },
  totalPurchases: { type: Number, default: 0 },
  invoiceCount: { type: Number, default: 0 },
  lastInvoiceDate: { type: Date },
  lastPaymentDate: { type: Date },
}, { _id: false });

// ─── Schema principal ────────────────────────────────
const contactSchema = new mongoose.Schema(
  {
    // ─── Empresa (multiempresa) ───────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identidad ────────────────────────────────
    name: { type: String, required: true, trim: true, maxlength: 200 }, // razón social
    tradeName: { type: String, trim: true, maxlength: 200 },            // nombre comercial
    type: {
      type: String,
      enum: ['client', 'supplier', 'both'],
      required: true,
      index: true,
    },

    // ─── Identificación fiscal ────────────────────
    taxType: {
      type: String,
      enum: Object.values(TAX_TYPES),
      default: TAX_TYPES.CEDULA,
    },
    taxId: {
      type: String,
      trim: true,
      maxlength: 20,
      validate: {
        validator: function (v) {
          const r = validateTaxIdentification(this.taxType, v);
          return r.valid;
        },
        message: function (props) {
          const r = validateTaxIdentification(this.taxType, props.value);
          return r.error || 'Identificación fiscal inválida';
        },
      },
    },

    // ─── Contacto ─────────────────────────────────
    email: {
      type: String,
      lowercase: true,
      trim: true,
      maxlength: 200,
      validate: {
        validator: (v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        message: 'Email inválido',
      },
    },
    phone: { type: String, trim: true, maxlength: 30 },
    mobile: { type: String, trim: true, maxlength: 30 },
    website: { type: String, trim: true, maxlength: 300 },
    contactPerson: { type: String, trim: true, maxlength: 200 }, // persona de contacto

    // ─── Dirección ────────────────────────────────
    address: { type: String, trim: true, maxlength: 500 }, // legacy: dirección en texto
    structuredAddress: { type: addressSchema, default: {} },
    country: { type: String, default: 'ECU', uppercase: true, maxlength: 3 },

    // ─── Configuración fiscal ─────────────────────
    isRimpe: { type: Boolean, default: false },
    rimpeType: {
      type: String,
      enum: ['emprendedor', 'negocio_popular', 'ninguno'],
      default: 'ninguno',
    },
    isSpecialTaxpayer: { type: Boolean, default: false }, // contribuyente especial
    isRetentionAgent: { type: Boolean, default: false }, // agente de retención

    // ─── Retenciones por defecto ──────────────────
    retentionRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    retentionIvaRate: {
      type: Number,
      default: 30, // 30, 70, 100 (porcentaje de IVA a retener)
      enum: [0, 30, 70, 100],
    },
    retentionCodeRent: {
      type: String, // código SRI de renta: 303, 304, 312, etc.
      trim: true,
      maxlength: 3,
    },

    // ─── Condiciones comerciales ──────────────────
    defaultPaymentMethod: {
      type: String,
      enum: ['cash', 'transfer', 'card', 'credit', 'check', 'other'],
      default: 'cash',
    },
    creditLimit: { type: Number, default: 0, min: 0 },
    creditDays: { type: Number, default: 0, min: 0, max: 365 },
    priceList: { type: String, trim: true, maxlength: 50 }, // A, B, Mayorista, etc.

    // ─── Organización ─────────────────────────────
    category: { type: String, trim: true, maxlength: 100, default: 'General' },
    tags: [{ type: String, trim: true, maxlength: 50 }],

    // ─── Stats denormalizados ─────────────────────
    stats: { type: statsSchema, default: () => ({}) },

    // ─── Notas ────────────────────────────────────
    notes: { type: String, trim: true, maxlength: 2000 },

    // ─── Estado y auditoría ───────────────────────
    active: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
contactSchema.index({ company: 1, taxId: 1 }, {
  unique: true,
  partialFilterExpression: { taxId: { $exists: true, $ne: '', $type: 'string' } },
});
contactSchema.index({ company: 1, name: 1 });
contactSchema.index({ company: 1, type: 1, active: 1 });
contactSchema.index({ company: 1, category: 1 });
contactSchema.index({ company: 1, active: 1, deletedAt: 1 });
contactSchema.index(
  { name: 'text', tradeName: 'text', taxId: 'text' },
  { weights: { name: 10, tradeName: 5, taxId: 3 }, name: 'contact_text_search' }
);

// ─── Hooks ───────────────────────────────────────────
// 1. Normalizar y derivar campos antes de validar
contactSchema.pre('validate', function (next) {
  // Consumidor final: siempre con taxId estándar
  if (this.taxType === TAX_TYPES.CONSUMIDOR_FINAL) {
    this.taxId = '9999999999999';
  }

  // Si es RIMPE, la retención de renta es 0% (los RIMPE no retienen renta)
  if (this.isRimpe && this.retentionRate === undefined) {
    this.retentionRate = 0;
  }

  // Derivar `isRimpe` desde `rimpeType`
  if (this.rimpeType && this.rimpeType !== 'ninguno') {
    this.isRimpe = true;
  }

  next();
});

// 2. Sanitizar email y teléfonos
contactSchema.pre('save', function (next) {
  if (this.email) this.email = this.email.toLowerCase().trim();
  if (this.phone) this.phone = this.phone.replace(/[^\d+\-\s()]/g, '').trim();
  if (this.mobile) this.mobile = this.mobile.replace(/[^\d+\-\s()]/g, '').trim();
  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Devuelve el nombre preferido para mostrar (tradeName si existe, si no name).
 */
contactSchema.methods.displayName = function () {
  return this.tradeName || this.name;
};

/**
 * Verifica si puede comprar a crédito por el monto.
 */
contactSchema.methods.canBuyOnCredit = function (amount) {
  if (this.creditLimit <= 0) return { allowed: false, reason: 'Cliente sin línea de crédito' };
  if (this.creditDays <= 0) return { allowed: false, reason: 'Cliente sin plazo de crédito' };
  const pending = 0; // se calcularía cruzando con facturas no pagadas
  if (pending + amount > this.creditLimit) {
    return {
      allowed: false,
      reason: `Excede el límite de crédito ($${this.creditLimit})`,
      available: Math.max(0, this.creditLimit - pending),
    };
  }
  return { allowed: true, available: this.creditLimit - pending };
};

/**
 * Añade una etiqueta si no existe.
 */
contactSchema.methods.addTag = function (tag) {
  if (!tag) return;
  const t = tag.trim();
  if (t && !this.tags.includes(t)) this.tags.push(t);
};

// ─── Métodos static ──────────────────────────────────
contactSchema.statics.TAX_TYPES = TAX_TYPES;
contactSchema.statics.validateRuc = validateRucEC;
contactSchema.statics.validateCedula = validateCedulaEC;
contactSchema.statics.validateTaxIdentification = validateTaxIdentification;

/**
 * Busca contactos de una empresa con filtros avanzados.
 */
contactSchema.statics.search = function (companyId, { search, type, category, active, limit = 50, page = 1 } = {}) {
  const filter = { company: companyId, deletedAt: null };
  if (type) filter.type = { $in: [type, 'both'] };
  if (category) filter.category = category;
  if (active !== undefined) filter.active = active;

  if (search) {
    const regex = safeRegex(search);
    filter.$or = [
      { name: regex },
      { tradeName: regex },
      { taxId: regex },
      { email: regex },
      { contactPerson: regex },
    ];
  }

  return this.find(filter)
    .sort({ name: 1 })
    .skip((page - 1) * limit)
    .limit(limit);
};

// ─── toJSON ──────────────────────────────────────────
contactSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Contact', contactSchema);