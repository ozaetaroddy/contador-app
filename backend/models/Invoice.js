const mongoose = require('mongoose');
const { mapSriMessages } = require('../utils/sri-message');

// ─── Constantes ──────────────────────────────────────
const INVOICE_TYPES = {
  sale: 'sale',
  purchase: 'purchase',
};

const STATUSES = {
  draft: 'draft',           // creada, no enviada al SRI
  sent: 'sent',             // enviada al SRI, esperando respuesta
  authorized: 'authorized', // autorizada por el SRI
  returned: 'returned',     // rechazada por el SRI
  paid: 'paid',             // pagada totalmente
  partial: 'partial',       // pagada parcialmente
  overdue: 'overdue',       // vencida sin pagar
  cancelled: 'cancelled',   // anulada internamente
};

const SRI_STATUS = {
  pending: 'pending',
  sent: 'sent',
  authorized: 'authorized',
  returned: 'returned',
  error: 'error',
  cancelled: 'cancelled',
};

const PAYMENT_METHODS = ['cash', 'transfer', 'card', 'credit', 'check', 'other'];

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
    codigo: String,
    mensaje: String,
    informacionAdicional: String,
    tipo: { type: String, enum: ['error', 'warning', 'info'] },
    identificador: String,
  },
  { _id: false }
);

const buyerSnapshotSchema = new mongoose.Schema(
  {
    name: String,
    tradeName: String,
    taxId: String,
    taxType: String,
    email: String,
    address: String,
    phone: String,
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
    regimen: String,
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema(
  {
    date: { type: Date, required: true, default: Date.now },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, enum: PAYMENT_METHODS, default: 'cash' },
    reference: { type: String, trim: true, maxlength: 100 }, // N° transferencia, cheque, etc.
    notes: { type: String, trim: true, maxlength: 500 },
    registeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    bankMovement: { type: mongoose.Schema.Types.ObjectId, ref: 'BankMovement' },
  },
  { _id: true }
);

// ─── Schema principal ────────────────────────────────
const invoiceSchema = new mongoose.Schema(
  {
    // ─── Empresa ──────────────────────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    type: {
      type: String,
      enum: Object.values(INVOICE_TYPES),
      required: true,
      index: true,
    },
    number: { type: String, required: true, trim: true, maxlength: 20 },
    // Número de factura impreso por el proveedor (compras). La numeración
    // interna (`number`) se sigue generando automáticamente.
    manualInvoiceNumber: { type: String, trim: true, maxlength: 50 },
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
        message: 'La fecha debe estar entre 10 años atrás y un mes adelante',
      },
    },
    dueDate: {
      type: Date,
      validate: {
        validator: function (v) {
          if (!v) return true;
          const d = new Date(v);
          const date = new Date(this.date);
          return d >= date;
        },
        message: 'La fecha de vencimiento no puede ser anterior a la fecha de emisión',
      },
    },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    periodoFiscal: { type: String, trim: true, maxlength: 7 }, // mm/yyyy

    // ─── Contacto ─────────────────────────────────
    contact: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      required: true,
      index: true,
    },
    buyerSnapshot: { type: buyerSnapshotSchema },
    companySnapshot: { type: companySnapshotSchema },

    // ─── Ítems ────────────────────────────────────
    items: {
      type: [itemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'La factura debe tener al menos un ítem',
      },
    },

    // ─── Totales (recalculados en pre-save) ───────
    subtotal: { type: Number, required: true, min: 0 },
    discountTotal: { type: Number, default: 0, min: 0 },
    taxTotal: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },

    // ─── Pago ─────────────────────────────────────
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'cash',
    },
    paymentTerms: {
      type: Number,
      default: 0,
      min: [0, 'Los días de crédito no pueden ser negativos'],
      max: [365, 'Los días de crédito no pueden exceder 365'],
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: [0, 'El monto pagado no puede ser negativo'],
      validate: {
        validator: function (v) {
          return !this.total || v <= this.total + 0.01;
        },
        message: 'El monto pagado no puede exceder el total de la factura',
      },
    },
    paymentHistory: { type: [paymentSchema], default: [] },

    // ─── Retenciones aplicadas ────────────────────
    rentRetention: { type: Number, default: 0, min: 0 },
    ivaRetention: { type: Number, default: 0, min: 0 },
    hasRetention: { type: Boolean, default: false },

    // ─── Datos para ATS (compras / ventas) ────────
    codSustento: { type: String, trim: true, maxlength: 2, default: '01' },
    tipoComprobante: { type: String, trim: true, maxlength: 2, default: '01' },

    // ─── Estado ───────────────────────────────────
    status: {
      type: String,
      enum: Object.values(STATUSES),
      default: 'draft',
      index: true,
    },

    // ─── SRI ──────────────────────────────────────
    claveAcceso: { type: String, trim: true, maxlength: 49, index: true, sparse: true },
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

    // ─── Documentos relacionados ──────────────────
    creditNotes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CreditNote' }],
    debitNotes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'DebitNote' }],
    remissionGuides: [{ type: mongoose.Schema.Types.ObjectId, ref: 'RemissionGuide' }],
    retentionDoc: { type: mongoose.Schema.Types.ObjectId, ref: 'Retention' },

    // ─── Envío ────────────────────────────────────
    deliveryDate: { type: Date },
    shippingAddress: { type: String, trim: true, maxlength: 500 },

    // ─── Notificaciones ───────────────────────────
    emailSentAt: { type: Date },
    rideGeneratedAt: { type: Date },

    // ─── Notas y metadatos ────────────────────────
    notes: { type: String, trim: true, maxlength: 2000 },
    internalNotes: { type: String, trim: true, maxlength: 2000 }, // no visible al cliente
    tags: [{ type: String, trim: true, maxlength: 50 }],

    // ─── Draft tracking ───────────────────────────
    draftEditedAt: { type: Date },
    isDraft: { type: Boolean, default: false },

    // ─── Control de reversión de stock (idempotencia) ─
    stockReversed: { type: Boolean, default: false },
    stockReversedAt: { type: Date },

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
invoiceSchema.index({ company: 1, number: 1 }, { unique: true });
invoiceSchema.index({ company: 1, type: 1, date: -1 });
invoiceSchema.index({ company: 1, status: 1, date: -1 });
invoiceSchema.index({ company: 1, sriStatus: 1, date: -1 });
invoiceSchema.index({ company: 1, contact: 1, date: -1 });
invoiceSchema.index({ company: 1, deletedAt: 1, date: -1 });
invoiceSchema.index({ company: 1, dueDate: 1, status: 1 }); // para cron de vencidas

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar campos y validar coherencia.
 */
invoiceSchema.pre('validate', function (next) {
  // 1. Derivar periodoFiscal (mm/yyyy)
  if (this.date) {
    const d = new Date(this.date);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    this.periodoFiscal = `${mm}/${d.getFullYear()}`;
  }

  // 1.b Calcular vencimiento desde los días de crédito si no se indicó uno
  if (!this.dueDate && Number(this.paymentTerms) > 0 && this.date) {
    const due = new Date(this.date);
    due.setUTCDate(due.getUTCDate() + Number(this.paymentTerms));
    this.dueDate = due;
  }

  // 2. Validar descuentos por ítem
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

  // 3. Validar que el total no sea negativo
  if (this.total !== undefined && this.total < 0) {
    return next(new Error('El total de la factura no puede ser negativo'));
  }

  next();
});

/**
 * Pre-save: recalcular totales, sincronizar estados y snapshots.
 */
invoiceSchema.pre('save', function (next) {
  // 1. Recalcular totales SIEMPRE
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

  // 2. Sincronizar status con paidAmount y dueDate
  //    Solo 'cancelled' es terminal: una factura devuelta puede reintentarse
  //    y, si luego se autoriza, debe recuperar su estado de cobro real.
  const terminalStatuses = ['cancelled'];
  if (!terminalStatuses.includes(this.status)) {
    if (this.total > 0) {
      if (this.paidAmount >= this.total - 0.01) {
        this.status = 'paid';
      } else if (this.paidAmount > 0) {
        this.status = 'partial';
      } else if (
        this.dueDate &&
        new Date(this.dueDate) < new Date() &&
        this.sriStatus === 'authorized'
      ) {
        this.status = 'overdue';
      } else if (['paid', 'partial', 'overdue'].includes(this.status)) {
        // Al revertir pagos (ej. desconciliación bancaria) recuperar estado real
        this.status =
          this.sriStatus === 'authorized' || this.sriStatus === 'sent'
            ? 'sent'
            : 'draft';
      }
    }
  }

  // 3. Sincronizar sriStatus con fechas
  if (this.isModified('sriStatus')) {
    if (this.sriStatus === 'sent' && !this.sentToSRIAt) {
      this.sentToSRIAt = new Date();
    }
    if (this.sriStatus === 'authorized') {
      if (!this.authorizedAt) this.authorizedAt = new Date();
      // Al autorizar (incluido un reintento de una factura devuelta),
      // derivar el estado de cobro correcto.
      if (this.total > 0 && this.paidAmount >= this.total - 0.01) {
        this.status = 'paid';
      } else if (this.paidAmount > 0) {
        this.status = 'partial';
      } else if (this.dueDate && new Date(this.dueDate) < new Date()) {
        this.status = 'overdue';
      } else if (['draft', 'returned', 'error'].includes(this.status)) {
        this.status = 'sent';
      }
    }
    if (this.sriStatus === 'sent' && ['draft', 'returned', 'error'].includes(this.status)) {
      this.status = 'sent';
    }
    if (this.sriStatus === 'returned') {
      this.status = 'returned';
    }
  }

  // 4. Marcar draft como editado
  if (this.isModified('items') || this.isModified('contact') || this.isModified('date')) {
    if (this.status === 'draft') {
      this.draftEditedAt = new Date();
      this.isDraft = true;
    }
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
invoiceSchema.methods.summary = function () {
  return {
    number: this.number,
    type: this.type,
    date: this.date,
    contact: this.buyerSnapshot?.name || this.contact?.name,
    total: this.total,
    status: this.status,
    sriStatus: this.sriStatus,
  };
};

/**
 * Total pendiente de pago.
 */
invoiceSchema.methods.pendingAmount = function () {
  return Math.max(0, Number(((this.total || 0) - (this.paidAmount || 0)).toFixed(2)));
};

/**
 * ¿Se puede enviar al SRI?
 */
invoiceSchema.methods.canBeSentToSRI = function () {
  if (this.deletedAt) return { canSend: false, reason: 'La factura está eliminada' };
  if (this.sriStatus === 'authorized') return { canSend: false, reason: 'Ya está autorizada' };
  if (this.sriStatus === 'sent') return { canSend: false, reason: 'Ya fue enviada, esperando respuesta' };
  if (this.total <= 0) return { canSend: false, reason: 'La factura tiene total cero' };
  return { canSend: true, reason: null };
};

/**
 * ¿Se puede anular?
 */
invoiceSchema.methods.canBeCancelled = function () {
  if (this.deletedAt) return { canCancel: false, reason: 'Ya está eliminada' };
  if (this.sriStatus === 'authorized') {
    return { canCancel: false, reason: 'Debe emitir una nota de crédito para anularla' };
  }
  if (this.sriStatus === 'sent' || this.sriStatus === 'pending') {
    return {
      canCancel: false,
      reason: 'La factura está siendo enviada o procesada por el SRI. Espera la respuesta antes de cancelarla.',
    };
  }
  return { canCancel: true, reason: null };
};

/**
 * ¿Se puede editar?
 */
invoiceSchema.methods.canBeEdited = function () {
  if (this.deletedAt) return { canEdit: false, reason: 'Ya está eliminada' };
  if (this.sriStatus === 'authorized') {
    return { canEdit: false, reason: 'Solo se puede modificar una factura no autorizada' };
  }
  return { canEdit: true, reason: null };
};

/**
 * Registrar un pago.
 */
invoiceSchema.methods.addPayment = function (
  amount,
  method = 'cash',
  reference = null,
  userId = null,
  options = {}
) {
  const amt = Number(amount);
  const pending = this.pendingAmount();
  if (!Number.isFinite(amt) || amt <= 0) throw new Error('El monto debe ser mayor a cero');
  if (amt > pending + 0.01) {
    throw new Error(`El pago ($${amt}) excede lo pendiente ($${pending})`);
  }
  this.paymentHistory.push({
    date: options.date || new Date(),
    amount: amt,
    method: options.method || method,
    reference: options.reference !== undefined ? options.reference : reference,
    notes: options.notes,
    registeredBy: userId,
    bankMovement: options.bankMovement,
  });
  this.paidAmount = Number((Number(this.paidAmount || 0) + amt).toFixed(2));
  return this;
};

/**
 * Marcar como autorizada por el SRI.
 */
invoiceSchema.methods.markAsAuthorized = function ({ claveAcceso, numeroAutorizacion, xmlFirmado }) {
  this.sriStatus = 'authorized';
  if (['draft', 'returned', 'error'].includes(this.status)) this.status = 'sent';
  this.claveAcceso = claveAcceso;
  this.numeroAutorizacion = numeroAutorizacion;
  if (xmlFirmado) this.xmlFirmado = xmlFirmado;
  this.authorizedAt = new Date();
  this.sriMessages = [];
  return this;
};

/**
 * Marcar como devuelta por el SRI.
 */
invoiceSchema.methods.markAsReturned = function (messages = []) {
  this.sriStatus = 'returned';
  this.status = 'returned';
  this.sriMessages = mapSriMessages(messages);
  return this;
};

// ─── Métodos static ──────────────────────────────────
invoiceSchema.statics.INVOICE_TYPES = INVOICE_TYPES;
invoiceSchema.statics.STATUSES = STATUSES;
invoiceSchema.statics.SRI_STATUS = SRI_STATUS;

/**
 * Suma total de facturas (ventas o compras) de un período.
 */
invoiceSchema.statics.totalForPeriod = async function (companyId, type, from, to) {
  const result = await this.aggregate([
    {
      $match: {
        company: new mongoose.Types.ObjectId(companyId),
        type,
        deletedAt: null,
        date: { $gte: new Date(from), $lte: new Date(to) },
      },
    },
    { $group: { _id: null, total: { $sum: '$total' }, count: { $sum: 1 } } },
  ]);
  return result[0] || { total: 0, count: 0 };
};

/**
 * Listado rápido para InvoiceList (sin XML).
 */
invoiceSchema.statics.listForCompany = function (companyId, { type, status, sriStatus, from, to, contact, page = 1, limit = 20 } = {}) {
  const filter = { company: companyId, deletedAt: null };
  if (type) filter.type = type;
  if (status) filter.status = status;
  if (sriStatus) filter.sriStatus = sriStatus;
  if (contact) filter.contact = contact;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(from);
    if (to) filter.date.$lte = new Date(to);
  }
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
  return this.find(filter)
    .populate('contact', 'name tradeName taxId')
    .sort({ date: -1, createdAt: -1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum);
};

// ─── toJSON ──────────────────────────────────────────
invoiceSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.xmlFirmado;
    return ret;
  },
});

module.exports = mongoose.model('Invoice', invoiceSchema);