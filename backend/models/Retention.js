const mongoose = require('mongoose');

// ─── Constantes SRI ──────────────────────────────────
// Códigos oficiales de "Sustento del comprobante" (tabla 4 del SRI)
const TIPO_SUSTENTO = {
  '01': 'Factura',
  '02': 'Nota de venta',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Comprobante de retención',
  '08': 'Comprobante de venta RISE',
  '09': 'Recibo de caja',
  '10': 'Ticket',
  '11': 'Recibo de ingresos',
  '12': 'Documento del exterior',
  '13': 'Comprobante de pago del exterior',
};

// Códigos oficiales de "Retención de Renta" (tabla 6 del SRI)
const CODIGOS_RENTA = new Set([
  '303', '304', '305', '306', '307', '308', '309', '310', '311', '312',
  '313', '314', '315', '316', '317', '318', '319', '320', '321', '322',
  '323', '324', '325', '326', '327', '328', '329', '330', '331', '332',
  '333', '334', '335', '336', '337', '338', '339', '340', '341', '342',
]);

// Códigos de retención de IVA
const CODIGOS_IVA = new Set(['1', '2', '3']);

const PORCENTAJES_IVA = new Set([30, 70, 100]);

const SRI_STATUS = {
  pending: 'pending',
  sent: 'sent',
  authorized: 'authorized',
  returned: 'returned',
  error: 'error',
  cancelled: 'cancelled',
};

// ─── Subdocumentos ───────────────────────────────────
const rentRetentionSchema = new mongoose.Schema(
  {
    codigo: {
      type: String,
      required: true,
      trim: true,
      maxlength: 3,
      validate: {
        validator: (v) => CODIGOS_RENTA.has(v),
        message: (props) => `Código de renta "${props.value}" no es válido para el SRI`,
      },
    },
    baseImponible: { type: Number, required: true, min: 0 },
    porcentaje: { type: Number, required: true, min: 0, max: 100 },
    valor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const ivaRetentionSchema = new mongoose.Schema(
  {
    codigo: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1,
      validate: {
        validator: (v) => CODIGOS_IVA.has(v),
        message: (props) => `Código de IVA "${props.value}" no es válido (usa 1, 2 o 3)`,
      },
    },
    baseImponible: { type: Number, required: true, min: 0 },
    porcentaje: {
      type: Number,
      required: true,
      validate: {
        validator: (v) => PORCENTAJES_IVA.has(Number(v)),
        message: 'El porcentaje de IVA debe ser 30, 70 o 100',
      },
    },
    valor: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const sustentoDocSchema = new mongoose.Schema(
  {
    codigo: {
      type: String,
      required: true,
      enum: Object.keys(TIPO_SUSTENTO),
      default: '01',
    },
    numero: { type: String, required: true, trim: true, maxlength: 20 }, // 001-001-000000001
    fechaEmision: { type: Date, required: true },
    numeroAutorizacion: { type: String, trim: true, maxlength: 49 },
    importeTotal: { type: Number, default: 0, min: 0 }, // total del sustento
  },
  { _id: false }
);

const sriMessageSchema = new mongoose.Schema(
  {
    codigo: String,
    mensaje: String,
    informacionAdicional: String,
    tipo: { type: String, enum: ['error', 'warning', 'info'] },
    identificador: String,
  },
  { _id: false }
);

const supplierSnapshotSchema = new mongoose.Schema(
  {
    name: String,
    tradeName: String,
    taxId: String,
    taxType: String,
    email: String,
    address: String,
    isRimpe: Boolean,
    rimpeType: String,
  },
  { _id: false }
);

const companySnapshotSchema = new mongoose.Schema(
  {
    ruc: String,
    razonSocial: String,
    nombreComercial: String,
    dirMatriz: String,
    establecimiento: String,
    puntoEmision: String,
    obligadoContabilidad: Boolean,
    agenteRetencion: String, // N° resolución de agente de retención
    regimen: String,
  },
  { _id: false }
);

// ─── Schema principal ────────────────────────────────
const retentionSchema = new mongoose.Schema(
  {
    // ─── Empresa ──────────────────────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    number: {
      type: String,
      required: true,
      trim: true,
      maxlength: 20,
      match: [/^\d{3}-\d{3}-\d{9}$/, 'El número debe tener formato 001-001-000000001'],
    },
    sequence: { type: Number, min: 1 },
    date: {
      type: Date,
      required: true,
      validate: {
        validator: (v) => {
          const d = new Date(v);
          const now = new Date();
          const tenYearsAgo = new Date(now.getFullYear() - 10, 0, 1);
          const oneMonthAhead = new Date(now.getFullYear(), now.getMonth() + 1, 1);
          return d >= tenYearsAgo && d <= oneMonthAhead;
        },
        message: 'La fecha debe estar entre 10 años atrás y un mes adelante',
      },
    },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    periodoFiscal: { type: String, trim: true, maxlength: 7 }, // mm/yyyy

    // ─── Sujeto retenido (proveedor) ──────────────
    contact: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      required: true,
      index: true,
    },
    supplierSnapshot: { type: supplierSnapshotSchema },
    companySnapshot: { type: companySnapshotSchema },

    // ─── Documento que se retiene (sustento) ──────
    // Referencia a la factura original (si está en el sistema)
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', index: true, sparse: true },
    // Datos del sustento (incluso si la factura no está en el sistema)
    sustento: { type: sustentoDocSchema, required: true },

    // ─── Retenciones ──────────────────────────────
    rentRetentions: { type: [rentRetentionSchema], default: [] },
    ivaRetentions: { type: [ivaRetentionSchema], default: [] },

    // ─── Totales (recalculados en pre-save) ───────
    totalRent: { type: Number, default: 0, min: 0 },
    totalIva: { type: Number, default: 0, min: 0 },
    totalRetenido: { type: Number, required: true, min: 0 },
    totalSustento: { type: Number, default: 0, min: 0 }, // total del documento original

    // ─── Retención aplicada ───────────────────────
    hasRentRetention: { type: Boolean, default: false },
    hasIvaRetention: { type: Boolean, default: false },

    // ─── Estado SRI ───────────────────────────────
    claveAcceso: { type: String, trim: true, maxlength: 49 },
    numeroAutorizacion: { type: String, trim: true, maxlength: 49 },
    xmlFirmado: { type: String, select: false }, // ⚠️ select:false
    sriStatus: {
      type: String,
      enum: Object.values(SRI_STATUS),
      default: 'pending',
      index: true,
    },
    sriMessages: { type: [sriMessageSchema], default: [] },
    sentToSRIAt: { type: Date },
    authorizedAt: { type: Date },
    sriLastCheckedAt: { type: Date },

    // ─── Notificaciones ───────────────────────────
    emailSentAt: { type: Date },
    rideGeneratedAt: { type: Date },

    // ─── Notas ────────────────────────────────────
    notes: { type: String, trim: true, maxlength: 2000 },
    internalNotes: { type: String, trim: true, maxlength: 2000 },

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
retentionSchema.index({ company: 1, number: 1 }, { unique: true });
retentionSchema.index({ company: 1, date: -1 });
retentionSchema.index({ company: 1, sriStatus: 1, date: -1 });
retentionSchema.index({ company: 1, contact: 1, date: -1 });
retentionSchema.index({ company: 1, deletedAt: 1, date: -1 });
retentionSchema.index({ company: 1, 'sustento.numero': 1 });
retentionSchema.index({ claveAcceso: 1 }, { sparse: true });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar campos y validar coherencia.
 */
retentionSchema.pre('validate', function (next) {
  // 1. Derivar periodoFiscal
  if (this.date) {
    const d = new Date(this.date);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    this.periodoFiscal = `${mm}/${d.getFullYear()}`;
  }

  // 2. Validar que el sustento tenga fecha coherente con la retención
  if (this.sustento?.fechaEmision && this.date) {
    const sustentoDate = new Date(this.sustento.fechaEmision);
    const retDate = new Date(this.date);
    if (sustentoDate > retDate) {
      return next(
        new Error('La fecha del sustento no puede ser posterior a la fecha de la retención')
      );
    }
  }

  // 3. Validar cada línea de renta: base × porcentaje = valor
  if (Array.isArray(this.rentRetentions)) {
    for (let i = 0; i < this.rentRetentions.length; i++) {
      const r = this.rentRetentions[i];
      const expected = Number(((r.baseImponible * r.porcentaje) / 100).toFixed(2));
      if (Math.abs(expected - Number(r.valor)) > 0.02) {
        return next(
          new Error(
            `Retención de renta #${i + 1}: el valor ($${r.valor}) no coincide con base × porcentaje ($${expected})`
          )
        );
      }
    }
  }

  // 4. Validar cada línea de IVA
  if (Array.isArray(this.ivaRetentions)) {
    for (let i = 0; i < this.ivaRetentions.length; i++) {
      const r = this.ivaRetentions[i];
      const expected = Number(((r.baseImponible * r.porcentaje) / 100).toFixed(2));
      if (Math.abs(expected - Number(r.valor)) > 0.02) {
        return next(
          new Error(
            `Retención de IVA #${i + 1}: el valor ($${r.valor}) no coincide con base × porcentaje ($${expected})`
          )
        );
      }
    }
  }

  next();
});

/**
 * Pre-save: recalcular totales y derivar flags.
 */
retentionSchema.pre('save', function (next) {
  // 1. Recalcular totales
  const totalRent = (this.rentRetentions || []).reduce(
    (s, r) => s + (Number(r.valor) || 0),
    0
  );
  const totalIva = (this.ivaRetentions || []).reduce(
    (s, r) => s + (Number(r.valor) || 0),
    0
  );

  this.totalRent = Number(totalRent.toFixed(2));
  this.totalIva = Number(totalIva.toFixed(2));
  this.totalRetenido = Number((totalRent + totalIva).toFixed(2));

  // 2. Derivar flags
  this.hasRentRetention = (this.rentRetentions || []).length > 0;
  this.hasIvaRetention = (this.ivaRetentions || []).length > 0;

  // 3. Sincronizar totalSustento (copiado del sustento)
  if (this.sustento?.importeTotal) {
    this.totalSustento = Number(this.sustento.importeTotal);
  }

  // 4. Sincronizar sriStatus con fechas
  if (this.isModified('sriStatus')) {
    if (this.sriStatus === 'sent' && !this.sentToSRIAt) {
      this.sentToSRIAt = new Date();
    }
    if (this.sriStatus === 'authorized' && !this.authorizedAt) {
      this.authorizedAt = new Date();
    }
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
retentionSchema.methods.summary = function () {
  return {
    number: this.number,
    date: this.date,
    supplier: this.supplierSnapshot?.name,
    sustento: this.sustento?.numero,
    totalRent: this.totalRent,
    totalIva: this.totalIva,
    totalRetenido: this.totalRetenido,
    sriStatus: this.sriStatus,
  };
};

retentionSchema.methods.canBeSentToSRI = function ({ allowStaleSent = false } = {}) {
  if (this.deletedAt) return { canSend: false, reason: 'La retención está eliminada' };
  if (this.sriStatus === 'authorized') return { canSend: false, reason: 'Ya está autorizada' };
  if (this.sriStatus === 'sent' && !allowStaleSent) {
    return { canSend: false, reason: 'Ya fue enviada, esperando respuesta' };
  }
  if (!this.sustento?.numero) {
    return { canSend: false, reason: 'La retención no tiene documento sustento' };
  }
  if (!this.hasRentRetention && !this.hasIvaRetention) {
    return { canSend: false, reason: 'La retención no tiene impuestos configurados' };
  }
  if (this.totalRetenido <= 0) {
    return { canSend: false, reason: 'El total retenido debe ser mayor a cero' };
  }
  return { canSend: true, reason: null };
};

retentionSchema.methods.canBeDeleted = function () {
  if (this.sriStatus === 'authorized') {
    return { canDelete: false, reason: 'No se puede eliminar una retención autorizada' };
  }
  if (this.deletedAt) {
    return { canDelete: false, reason: 'La retención ya está eliminada' };
  }
  return { canDelete: true, reason: null };
};

retentionSchema.methods.markAsAuthorized = function ({ claveAcceso, numeroAutorizacion, xmlFirmado }) {
  this.sriStatus = 'authorized';
  this.claveAcceso = claveAcceso;
  this.numeroAutorizacion = numeroAutorizacion;
  if (xmlFirmado) this.xmlFirmado = xmlFirmado;
  this.authorizedAt = new Date();
  this.sriMessages = [];
  return this;
};

retentionSchema.methods.markAsReturned = function (messages = []) {
  this.sriStatus = 'returned';
  this.sriMessages = messages.map((m) => ({
    codigo: m.codigo || m.code || null,
    mensaje: m.mensaje || m.message || String(m),
    informacionAdicional: m.informacionAdicional || m.info || null,
    tipo: m.tipo || 'error',
    identificador: m.identificador || null,
  }));
  return this;
};

// ─── Métodos static ──────────────────────────────────
retentionSchema.statics.TIPO_SUSTENTO = TIPO_SUSTENTO;
retentionSchema.statics.CODIGOS_RENTA = CODIGOS_RENTA;
retentionSchema.statics.CODIGOS_IVA = CODIGOS_IVA;
retentionSchema.statics.SRI_STATUS = SRI_STATUS;

retentionSchema.statics.listForCompany = function (companyId, { from, to, contact, sriStatus, page = 1, limit = 20 } = {}) {
  const filter = { company: companyId, deletedAt: null };
  if (contact) filter.contact = contact;
  if (sriStatus) filter.sriStatus = sriStatus;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(from);
    if (to) filter.date.$lte = new Date(to);
  }
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
  return this.find(filter)
    .populate('contact', 'name tradeName taxId')
    .populate('invoice', 'number total date')
    .sort({ date: -1, createdAt: -1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum);
};

/**
 * Suma de retenciones por código en un período (para form 103).
 */
retentionSchema.statics.summaryByCode = async function (companyId, from, to) {
  return this.aggregate([
    {
      $match: {
        company: new mongoose.Types.ObjectId(companyId),
        sriStatus: { $ne: 'cancelled' },
        deletedAt: null,
        date: { $gte: new Date(from), $lte: new Date(to) },
      },
    },
    {
      $facet: {
        rent: [
          { $unwind: '$rentRetentions' },
          {
            $group: {
              _id: '$rentRetentions.codigo',
              total: { $sum: '$rentRetentions.valor' },
              base: { $sum: '$rentRetentions.baseImponible' },
              count: { $sum: 1 },
            },
          },
        ],
        iva: [
          { $unwind: '$ivaRetentions' },
          {
            $group: {
              _id: '$ivaRetentions.codigo',
              total: { $sum: '$ivaRetentions.valor' },
              base: { $sum: '$ivaRetentions.baseImponible' },
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ]);
};

// ─── toJSON ──────────────────────────────────────────
retentionSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.xmlFirmado;
    return ret;
  },
});

module.exports = mongoose.model('Retention', retentionSchema);