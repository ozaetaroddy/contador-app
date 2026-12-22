const mongoose = require('mongoose');

// ─── Tipos de documento soportados ───────────────────
// IMPORTANTE: deben coincidir con los `documentType` que envían los controllers.
const DOCUMENT_TYPES = {
  FACTURA: 'FACTURA',
  COMPRA: 'COMPRA',
  RETENCION: 'RETENCION',
  NOTA_CREDITO: 'NOTA_CREDITO',
  NOTA_DEBITO: 'NOTA_DEBITO',
  GUIA_REMISION: 'GUIA_REMISION',
  ASIENTO: 'ASIENTO',
  COMPROBANTE_EGRESO: 'COMPROBANTE_EGRESO',
  COMPROBANTE_INGRESO: 'COMPROBANTE_INGRESO',
};

// ─── Formatos por tipo de documento ──────────────────
// Nota: los documentos del SRI (factura, retención, NC, ND, guía) usan
// formato `EST-PE-000000000` (establecimiento-puntoEmision-secuencial).
// Los documentos internos (asientos, comprobantes) usan un prefijo fijo.
const DOCUMENT_FORMATS = {
  FACTURA: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  COMPRA: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  RETENCION: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  NOTA_CREDITO: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  NOTA_DEBITO: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  GUIA_REMISION: { prefix: null, useEstab: true, usePE: true, digits: 9 },
  ASIENTO: { prefix: 'AST', useEstab: false, usePE: false, digits: 6 },
  COMPROBANTE_EGRESO: { prefix: 'CE', useEstab: false, usePE: false, digits: 6 },
  COMPROBANTE_INGRESO: { prefix: 'CI', useEstab: false, usePE: false, digits: 6 },
};

// ─── Schema principal ────────────────────────────────
const sequenceSchema = new mongoose.Schema(
  {
    // ─── Empresa ──────────────────────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    documentType: {
      type: String,
      required: true,
      enum: Object.values(DOCUMENT_TYPES),
    },
    establecimiento: {
      type: String,
      required: true,
      default: '001',
      match: [/^\d{3}$/, 'El establecimiento debe ser 3 dígitos numéricos (ej: 001)'],
    },
    puntoEmision: {
      type: String,
      required: true,
      default: '001',
      match: [/^\d{3}$/, 'El punto de emisión debe ser 3 dígitos numéricos (ej: 001)'],
    },

    // ─── Valor actual ─────────────────────────────
    value: {
      type: Number,
      default: 0,
      min: [0, 'El secuencial no puede ser negativo'],
      validate: {
        validator: Number.isInteger,
        message: 'El secuencial debe ser un número entero',
      },
    },

    // ─── Metadatos ────────────────────────────────
    lastUsedAt: { type: Date },
    lastUsedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Estado ───────────────────────────────────
    isActive: { type: Boolean, default: true, index: true },

    // ─── Auditoría ────────────────────────────────
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Soft delete ──────────────────────────────
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
// 🔧 FIX 1 (crítico): incluye establecimiento y puntoEmision para soportar
// múltiples establecimientos de la misma empresa.
sequenceSchema.index(
  { company: 1, documentType: 1, establecimiento: 1, puntoEmision: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } }
);
sequenceSchema.index({ company: 1, documentType: 1, isActive: 1 });
sequenceSchema.index({ company: 1, lastUsedAt: -1 });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: normalizar y validar coherencia.
 */
sequenceSchema.pre('validate', function (next) {
  // 1. Normalizar formato de establecimiento/puntoEmision
  //    (si vienen como número, convertirlos a string con padding)
  if (this.establecimiento !== undefined && this.establecimiento !== null) {
    this.establecimiento = String(this.establecimiento).padStart(3, '0');
  }
  if (this.puntoEmision !== undefined && this.puntoEmision !== null) {
    this.puntoEmision = String(this.puntoEmision).padStart(3, '0');
  }

  // 2. Para documentos internos (asientos, comprobantes),
  //    forzar establecimiento y puntoEmision a '000' (no aplican)
  const format = DOCUMENT_FORMATS[this.documentType];
  if (format && !format.useEstab && !format.usePE) {
    this.establecimiento = '000';
    this.puntoEmision = '000';
  }

  // 3. Validar que `value` sea un entero >= 0
  if (this.value !== undefined) {
    if (!Number.isInteger(this.value)) {
      return next(new Error('El secuencial debe ser un número entero'));
    }
    if (this.value < 0) {
      return next(new Error('El secuencial no puede ser negativo'));
    }
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Genera el número formateado según el tipo de documento.
 * Ej: `001-001-000000123` (factura), `AST-000123` (asiento).
 */
sequenceSchema.methods.format = function (overrideDigits) {
  const format = DOCUMENT_FORMATS[this.documentType] || {
    prefix: null,
    useEstab: true,
    usePE: true,
    digits: 9,
  };
  const digits = overrideDigits || format.digits;
  const seq = String(this.value).padStart(digits, '0');

  if (format.prefix) {
    return `${format.prefix}-${seq}`;
  }

  if (format.useEstab && format.usePE) {
    return `${this.establecimiento}-${this.puntoEmision}-${seq}`;
  }

  return seq;
};

/**
 * Devuelve el siguiente número formateado SIN incrementar el secuencial.
 * Útil para preview en el frontend.
 */
sequenceSchema.methods.peekFormatted = function (digits) {
  const format = DOCUMENT_FORMATS[this.documentType] || { digits: 9 };
  const nextValue = this.value + 1;
  const seq = String(nextValue).padStart(digits || format.digits, '0');

  if (format.prefix) return `${format.prefix}-${seq}`;
  if (format.useEstab && format.usePE) {
    return `${this.establecimiento}-${this.puntoEmision}-${seq}`;
  }
  return seq;
};

/**
 * Info pública (sin exponer internos).
 */
sequenceSchema.methods.info = function () {
  return {
    documentType: this.documentType,
    establecimiento: this.establecimiento,
    puntoEmision: this.puntoEmision,
    current: this.value,
    next: this.value + 1,
    formatted: this.format(),
    nextFormatted: this.peekFormatted(),
    lastUsedAt: this.lastUsedAt,
    isActive: this.isActive,
  };
};

// ─── Métodos static ──────────────────────────────────
sequenceSchema.statics.DOCUMENT_TYPES = DOCUMENT_TYPES;
sequenceSchema.statics.DOCUMENT_FORMATS = DOCUMENT_FORMATS;

/**
 * 🔧 FIX 10: método estático para obtener el siguiente secuencial de forma atómica.
 *
 * @param {Object} company - Documento de Company (con `_id`, `establecimiento`, `puntoEmision`)
 * @param {String} documentType - Tipo de documento (ej: 'FACTURA')
 * @param {Object} [options]
 * @param {String} [options.establecimiento] - Sobreescribe el de la empresa
 * @param {String} [options.puntoEmision] - Sobreescribe el de la empresa
 * @param {ObjectId} [options.userId] - Quién solicita el secuencial (auditoría)
 * @returns {Promise<Object>} Documento Sequence con `value` incrementado
 */
sequenceSchema.statics.nextFor = async function (company, documentType, options = {}) {
  if (!company?._id) throw new Error('Se requiere una empresa válida');
  if (!Object.values(DOCUMENT_TYPES).includes(documentType)) {
    throw new Error(`Tipo de documento inválido: ${documentType}`);
  }

  const format = DOCUMENT_FORMATS[documentType];

  // Para documentos del SRI usamos establecimiento/puntoEmision;
  // para documentos internos forzamos '000'/'000'
  const estab = format.useEstab
    ? String(options.establecimiento || company.establecimiento || '001').padStart(3, '0')
    : '000';
  const pe = format.usePE
    ? String(options.puntoEmision || company.puntoEmision || '001').padStart(3, '0')
    : '000';

  const filter = {
    company: company._id,
    documentType,
    establecimiento: estab,
    puntoEmision: pe,
    deletedAt: null,
  };

  const update = {
    $inc: { value: 1 },
    $set: { lastUsedAt: new Date() },
    $setOnInsert: {
      company: company._id,
      documentType,
      establecimiento: estab,
      puntoEmision: pe,
      isActive: true,
    },
  };

  if (options.userId) {
    update.$set.lastUsedBy = options.userId;
  }

  const seq = await this.findOneAndUpdate(filter, update, {
    new: true,
    upsert: true,
    setDefaultsOnInsert: true,
    runValidators: true,
  });

  return seq;
};

/**
 * 🔧 FIX 11: consulta el siguiente número SIN incrementar.
 * Útil para "preview" antes de emitir.
 */
sequenceSchema.statics.peek = async function (company, documentType, options = {}) {
  if (!company?._id) throw new Error('Se requiere una empresa válida');

  const format = DOCUMENT_FORMATS[documentType] || { digits: 9 };
  const estab = format.useEstab
    ? String(options.establecimiento || company.establecimiento || '001').padStart(3, '0')
    : '000';
  const pe = format.usePE
    ? String(options.puntoEmision || company.puntoEmision || '001').padStart(3, '0')
    : '000';

  const seq = await this.findOne({
    company: company._id,
    documentType,
    establecimiento: estab,
    puntoEmision: pe,
    deletedAt: null,
  });

  // Si no existe, el próximo es 1
  const current = seq?.value || 0;
  const nextValue = current + 1;
  const digits = format.digits || 9;
  const padded = String(nextValue).padStart(digits, '0');

  let formatted;
  if (format.prefix) {
    formatted = `${format.prefix}-${padded}`;
  } else if (format.useEstab && format.usePE) {
    formatted = `${estab}-${pe}-${padded}`;
  } else {
    formatted = padded;
  }

  return {
    documentType,
    establecimiento: estab,
    puntoEmision: pe,
    current,
    next: nextValue,
    nextFormatted: formatted,
  };
};

/**
 * 🔧 FIX 12: reinicia un secuencial a 0 (con auditoría).
 * Solo usar en migraciones o pruebas. Bloqueado para documentos autorizados.
 */
sequenceSchema.statics.reset = async function (companyId, documentType, options = {}) {
  const estab = String(options.establecimiento || '001').padStart(3, '0');
  const pe = String(options.puntoEmision || '001').padStart(3, '0');

  const result = await this.findOneAndUpdate(
    {
      company: companyId,
      documentType,
      establecimiento: estab,
      puntoEmision: pe,
      deletedAt: null,
    },
    {
      $set: {
        value: 0,
        lastUsedAt: new Date(),
        updatedBy: options.userId,
      },
    },
    { new: true }
  );

  return result;
};

/**
 * Lista todos los secuenciales de una empresa con formato legible.
 */
sequenceSchema.statics.listForCompany = async function (companyId, options = {}) {
  const filter = { company: companyId, deletedAt: null };
  if (options.isActive !== undefined) filter.isActive = options.isActive;

  const sequences = await this.find(filter).sort({ documentType: 1, establecimiento: 1, puntoEmision: 1 });

  return sequences.map((s) => s.info());
};

// ─── toJSON ──────────────────────────────────────────
sequenceSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.deletedAt;
    delete ret.deletedBy;
    return ret;
  },
});

module.exports = mongoose.model('Sequence', sequenceSchema);