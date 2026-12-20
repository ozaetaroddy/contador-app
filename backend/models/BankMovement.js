const mongoose = require('mongoose');

const bankMovementSchema = new mongoose.Schema(
  {
    // ─── Empresa (multiempresa) ───────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Datos del movimiento ─────────────────────
    date: { type: Date, required: true },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    reference: { type: String, trim: true, maxlength: 100 },
    notes: { type: String, trim: true, maxlength: 1000 },

    // Monto SIEMPRE positivo. La dirección la marca `type`.
    amount: {
      type: Number,
      required: true,
      min: [0.01, 'El monto debe ser mayor a cero'],
    },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },

    // credit = entrada de dinero | debit = salida de dinero
    type: { type: String, enum: ['credit', 'debit'], required: true, index: true },

    // Saldo del banco después de este movimiento (si viene en el extracto)
    balance: { type: Number },

    // Categoría libre (comisión, transferencia, cheque, etc.)
    category: { type: String, trim: true, maxlength: 100 },

    // ─── Conciliación ─────────────────────────────
    reconciled: { type: Boolean, default: false, index: true },
    reconciledAt: { type: Date },
    reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Puede conciliarse contra múltiples facturas o contra ninguna
    matchedInvoices: [
      {
        invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
        invoiceNumber: { type: String }, // denormalizado
        amount: { type: Number, required: true, min: 0 }, // porción aplicada
        matchedAt: { type: Date, default: Date.now },
      },
    ],
    // Atajo denormalizado del primer match (para listados rápidos)
    // Se mantiene sincronizado en pre-save.
    matchedInvoiceNumber: { type: String },

    // Sugerencia automática (si el sistema propone un match)
    suggestedInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    suggestionScore: { type: Number, min: 0, max: 100 },

    // ─── Origen del dato ──────────────────────────
    source: {
      type: String,
      enum: ['csv', 'ofx', 'manual', 'api'],
      default: 'manual',
      index: true,
    },
    importBatch: { type: String, trim: true }, // UUID del lote de importación
    sourceFile: { type: String, trim: true, maxlength: 200 }, // nombre del archivo original
    importedAt: { type: Date },
    importedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Soft delete (auditoría) ──────────────────
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
// Listado típico: movimientos de una empresa, ordenados por fecha, filtrados por estado
bankMovementSchema.index({ company: 1, date: -1 });
bankMovementSchema.index({ company: 1, reconciled: 1, date: -1 });
bankMovementSchema.index({ company: 1, deletedAt: 1, date: -1 });
bankMovementSchema.index({ company: 1, importBatch: 1 });
bankMovementSchema.index({ company: 1, 'matchedInvoices.invoice': 1 });

// ─── Hooks ───────────────────────────────────────────
// 1. Normalizar amount (positivo) y sincronizar type desde el signo,
//    si el usuario pasó un amount negativo.
bankMovementSchema.pre('validate', function (next) {
  if (typeof this.amount === 'number') {
    if (this.amount < 0) {
      // El usuario mandó amount negativo → es un débito
      this.type = 'debit';
      this.amount = Math.abs(this.amount);
    } else if (!this.type) {
      this.type = 'credit';
    }
  }
  next();
});

// 2. Sincronizar `matchedInvoiceNumber` con el primer matchedInvoices y
//    marcar `reconciled` si hay al menos un match.
bankMovementSchema.pre('save', function (next) {
  if (Array.isArray(this.matchedInvoices)) {
    this.matchedInvoiceNumber = this.matchedInvoices[0]?.invoiceNumber || undefined;
    this.reconciled = this.matchedInvoices.length > 0;
    if (this.reconciled && !this.reconciledAt) {
      this.reconciledAt = new Date();
    }
    if (!this.reconciled) {
      this.reconciledAt = undefined;
    }
  }
  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Monto firmado: positivo para crédito, negativo para débito.
 * Útil para sumar saldos.
 */
bankMovementSchema.methods.signedAmount = function () {
  return this.type === 'credit' ? this.amount : -this.amount;
};

/**
 * Total ya conciliado contra facturas.
 */
bankMovementSchema.methods.matchedTotal = function () {
  return (this.matchedInvoices || []).reduce((s, m) => s + (m.amount || 0), 0);
};

/**
 * Diferencia pendiente de conciliar (para conciliaciones parciales).
 */
bankMovementSchema.methods.pendingAmount = function () {
  return Math.max(0, this.amount - this.matchedTotal());
};

/**
 * Añadir un match a una factura y recalcular estado.
 */
bankMovementSchema.methods.addMatch = function (invoice, amount, userId) {
  if (!invoice || !invoice._id) throw new Error('Factura inválida');
  if (!amount || amount <= 0) throw new Error('Monto a conciliar debe ser mayor a cero');
  if (amount > this.pendingAmount() + 0.01) {
    throw new Error(
      `El monto $${amount} excede lo pendiente ($${this.pendingAmount().toFixed(2)})`
    );
  }
  this.matchedInvoices.push({
    invoice: invoice._id,
    invoiceNumber: invoice.number,
    amount,
    matchedAt: new Date(),
  });
  if (userId) this.reconciledBy = userId;
  return this;
};

// ─── ToJSON: ocultar campos internos ─────────────────
bankMovementSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('BankMovement', bankMovementSchema);