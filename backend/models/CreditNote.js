const mongoose = require('mongoose');

// ─── Constantes SRI ──────────────────────────────────
const REASONS = {
  devolucion: 'Devolución de mercadería',
  descuento: 'Descuento posterior',
  anulacion: 'Anulación total',
  correccion: 'Corrección de datos',
  otros: 'Otros motivos',
};

const SRI_STATUS = {
  pending: 'pending',       // creada, no enviada al SRI
  sent: 'sent',             // enviada, esperando respuesta
  authorized: 'authorized', // autorizada por el SRI
  returned: 'returned',     // devuelta con errores
  error: 'error',           // error técnico (sin conexión, excepción, etc.)
  cancelled: 'cancelled',   // anulada internamente (soft delete)
};

// ─── Subdocumentos ───────────────────────────────────
const itemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productCode: { type: String, trim: true, maxlength: 50 },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    unit: { type: String, default: 'Unidad', trim: true, maxlength: 20 },
    quantity: {
      type: Number,
      required: true,
      min: [0.0001, 'La cantidad debe ser mayor a cero'],
    },
    unitPrice: {
      type: Number,
      required: true,
      min: [0, 'El precio unitario no puede ser negativo'],
    },
    discount: {
      type: Number,
      default: 0,
      min: [0, 'El descuento no puede ser negativo'],
    },
    taxRate: {
      type: Number,
      default: 15,
      min: [0, 'La tarifa de IVA no puede ser negativa'],
      max: [100, 'La tarifa de IVA no puede exceder 100%'],
    },
  },
  { _id: false }
);

const sriMessageSchema = new mongoose.Schema(
  {
    codigo: { type: String },
    mensaje: { type: String },
    informacionAdicional: { type: String },
    tipo: { type: String, enum: ['error', 'warning', 'info'] },
    identificador: { type: String },
  },
  { _id: false }
);

const buyerSnapshotSchema = new mongoose.Schema(
  {
    name: { type: String },
    tradeName: { type: String },
    taxId: { type: String },
    taxType: { type: String },
    email: { type: String },
    address: { type: String },
  },
  { _id: false }
);

const invoiceSnapshotSchema = new mongoose.Schema(
  {
    number: { type: String, required: true },
    date: { type: Date, required: true },
    total: { type: Number },
    subtotal: { type: Number },
    taxTotal: { type: Number },
  },
  { _id: false }
);

// ─── Schema principal ────────────────────────────────
const creditNoteSchema = new mongoose.Schema(
  {
    // ─── Empresa (multiempresa) ───────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación del comprobante ───────────
    number: { type: String, required: true, trim: true, maxlength: 20 },
    sequence: { type: Number, min: 1 }, // secuencial numérico (9 dígitos)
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
        message: 'La fecha de la nota debe estar entre 10 años atrás y un mes adelante',
      },
    },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    periodoFiscal: { type: String, trim: true, maxlength: 7 }, // mm/yyyy

    // ─── Factura que modifica ─────────────────────
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true, index: true },
    invoiceNumber: { type: String, required: true, trim: true },
    invoiceDate: { type: Date, required: true },
    invoiceType: {
      type: String,
      enum: ['sale'],
      default: 'sale',
      validate: {
        validator: (v) => v === 'sale',
        message: 'Solo se pueden crear notas de crédito sobre facturas de venta',
      },
    },
    invoiceSnapshot: { type: invoiceSnapshotSchema },

    // ─── Comprador ────────────────────────────────
    contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true, index: true },
    buyerSnapshot: { type: buyerSnapshotSchema }, // copia del comprador al momento de crear la nota

    // ─── Motivo ───────────────────────────────────
    reason: {
      type: String,
      enum: Object.keys(REASONS),
      required: true,
    },
    reasonDetail: { type: String, trim: true, maxlength: 500 },
    motivoSRI: { type: String, trim: true, maxlength: 300 }, // texto final enviado al SRI

    // ─── Ítems acreditados ────────────────────────
    items: {
      type: [itemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'La nota debe tener al menos un ítem',
      },
    },

    // ─── Totales (recalculados en pre-save) ───────
    subtotal: { type: Number, required: true, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    taxTotal: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },

    // ─── Restauración de stock ────────────────────
    restoreStockRequested: { type: Boolean, default: false },
    stockRestored: { type: Boolean, default: false },
    stockRestoredAt: { type: Date },

    // ─── Estado SRI ───────────────────────────────
    claveAcceso: { type: String, trim: true, maxlength: 49, select: true },
    numeroAutorizacion: { type: String, trim: true, maxlength: 49 },
    xmlFirmado: { type: String, select: false }, // ⚠️ select:false → no se carga por defecto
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

    // ─── Documento relacionado (RIDE) ─────────────
    rideGeneratedAt: { type: Date },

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
creditNoteSchema.index({ company: 1, number: 1 }, { unique: true });
creditNoteSchema.index({ company: 1, date: -1 });
creditNoteSchema.index({ company: 1, sriStatus: 1, date: -1 });
creditNoteSchema.index({ company: 1, invoice: 1 });
creditNoteSchema.index({ company: 1, contact: 1, date: -1 });
creditNoteSchema.index({ company: 1, deletedAt: 1, date: -1 });
creditNoteSchema.index({ claveAcceso: 1 }, { sparse: true });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar campos y validar coherencia.
 */
creditNoteSchema.pre('validate', function (next) {
  // 1. Derivar periodoFiscal (mm/yyyy)
  if (this.date) {
    const d = new Date(this.date);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    this.periodoFiscal = `${mm}/${d.getFullYear()}`;
  }

  // 2. Derivar motivoSRI desde reason + reasonDetail
  if (this.reason) {
    this.motivoSRI = REASONS[this.reason] || 'Otros motivos';
    if (this.reason === 'otros' && this.reasonDetail) {
      this.motivoSRI = this.reasonDetail;
    }
  }

  // 3. Validar descuentos por ítem
  if (Array.isArray(this.items)) {
    for (const item of this.items) {
      const lineTotal = (item.quantity || 0) * (item.unitPrice || 0);
      if ((item.discount || 0) > lineTotal + 0.01) {
        return next(
          new Error(
            `El descuento ($${item.discount}) en "${item.description}" excede el valor de la línea ($${lineTotal.toFixed(2)})`
          )
        );
      }
    }
  }

  // 4. Recalcular totales antes de validar (los campos son required y el
  //    pre('save') se ejecuta después de la validación en Mongoose).
  if (Array.isArray(this.items) && this.items.length > 0) {
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;
    for (const item of this.items) {
      const line = (item.quantity || 0) * (item.unitPrice || 0);
      const disc = item.discount || 0;
      const base = line - disc;
      subtotal += line;
      discountTotal += disc;
      taxTotal += base * ((item.taxRate || 0) / 100);
    }
    this.subtotal = Number(subtotal.toFixed(2));
    this.discountTotal = Number(discountTotal.toFixed(2));
    this.taxTotal = Number(taxTotal.toFixed(2));
    this.total = Number((this.subtotal - this.discountTotal + this.taxTotal).toFixed(2));
  }

  // 5. Validar que el total no sea negativo
  if (this.total !== undefined && this.total < 0) {
    return next(new Error('El total de la nota no puede ser negativo'));
  }

  next();
});

/**
 * Pre-save: recalcular totales y sincronizar campos derivados.
 */
creditNoteSchema.pre('save', function (next) {
  // 1. Recalcular totales SIEMPRE (evita inconsistencias por bugs en el controlador)
  if (Array.isArray(this.items) && this.items.length > 0) {
    let subtotal = 0;
    let discountTotal = 0;
    let taxTotal = 0;

    for (const item of this.items) {
      const line = (item.quantity || 0) * (item.unitPrice || 0);
      const disc = item.discount || 0;
      const base = line - disc;
      subtotal += line;
      discountTotal += disc;
      taxTotal += base * ((item.taxRate || 0) / 100);
    }

    this.subtotal = Number(subtotal.toFixed(2));
    this.discountTotal = Number(discountTotal.toFixed(2));
    this.taxTotal = Number(taxTotal.toFixed(2));
    this.total = Number((this.subtotal - this.discountTotal + this.taxTotal).toFixed(2));
  }

  // 2. Sincronizar sriStatus con campos relacionados
  if (this.isModified('sriStatus')) {
    if (this.sriStatus === 'sent' && !this.sentToSRIAt) {
      this.sentToSRIAt = new Date();
    }
    if (this.sriStatus === 'authorized' && !this.authorizedAt) {
      this.authorizedAt = new Date();
    }
  }

  // 3. Si el usuario marca como eliminada, poblar deletedAt
  if (this.isModified('deletedAt') && this.deletedAt === null && this.deletedBy) {
    this.deletedAt = new Date();
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Devuelve un resumen legible para logs/UI.
 */
creditNoteSchema.methods.summary = function () {
  return {
    number: this.number,
    date: this.date,
    invoiceNumber: this.invoiceNumber,
    contact: this.buyerSnapshot?.name || this.contact?.name,
    total: this.total,
    sriStatus: this.sriStatus,
  };
};

/**
 * ¿Se puede enviar al SRI?
 */
creditNoteSchema.methods.canBeSentToSRI = function () {
  if (this.deletedAt) return { canSend: false, reason: 'La nota está eliminada' };
  if (this.sriStatus === 'authorized') return { canSend: false, reason: 'La nota ya está autorizada' };
  if (this.sriStatus === 'sent') return { canSend: false, reason: 'La nota ya fue enviada, esperando respuesta' };
  if (!this.claveAcceso && this.sriStatus === 'returned') {
    return { canSend: true, reason: null }; // reintentar
  }
  if (this.total <= 0) return { canSend: false, reason: 'La nota tiene total cero o negativo' };
  return { canSend: true, reason: null };
};

/**
 * ¿Se puede eliminar (soft delete)?
 */
creditNoteSchema.methods.canBeDeleted = function () {
  if (this.sriStatus === 'authorized') {
    return { canDelete: false, reason: 'No se puede eliminar una nota autorizada por el SRI' };
  }
  if (this.sriStatus === 'sent') {
    return {
      canDelete: false,
      reason: 'No se puede eliminar una nota enviada al SRI. Espera la respuesta.',
    };
  }
  if (this.deletedAt) {
    return { canDelete: false, reason: 'La nota ya está eliminada' };
  }
  return { canDelete: true, reason: null };
};

/**
 * Marca la nota como autorizada por el SRI.
 */
creditNoteSchema.methods.markAsAuthorized = function ({ claveAcceso, numeroAutorizacion, xmlFirmado }) {
  this.sriStatus = 'authorized';
  this.claveAcceso = claveAcceso;
  this.numeroAutorizacion = numeroAutorizacion;
  if (xmlFirmado) this.xmlFirmado = xmlFirmado;
  this.authorizedAt = new Date();
  this.sriMessages = [];
  return this;
};

/**
 * Marca la nota como devuelta con errores.
 */
creditNoteSchema.methods.markAsReturned = function (messages = []) {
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
creditNoteSchema.statics.REASONS = REASONS;
creditNoteSchema.statics.SRI_STATUS = SRI_STATUS;

/**
 * Suma el total ya acreditado de una factura (excluyendo notas eliminadas).
 */
creditNoteSchema.statics.totalCreditedForInvoice = async function (invoiceId, companyId) {
  const result = await this.aggregate([
    { $match: { invoice: new mongoose.Types.ObjectId(invoiceId), company: new mongoose.Types.ObjectId(companyId), deletedAt: null } },
    { $group: { _id: null, total: { $sum: '$total' } } },
  ]);
  return result[0]?.total || 0;
};

// ─── toJSON ──────────────────────────────────────────
creditNoteSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    // Nunca enviar el XML en respuestas JSON (se sirve por endpoint dedicado)
    delete ret.xmlFirmado;
    return ret;
  },
});

module.exports = mongoose.model('CreditNote', creditNoteSchema);