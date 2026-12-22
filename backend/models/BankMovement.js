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
    // true cuando tiene matches pero aún queda un saldo sin conciliar
    partiallyReconciled: { type: Boolean, default: false },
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
    const totalMatched = this.matchedInvoices.reduce(
      (s, m) => s + (Number(m.amount) || 0),
      0
    );
    if (totalMatched > Number(this.amount || 0) + 0.01) {
      return next(
        new Error(
          `La suma de los montos conciliados ($${totalMatched.toFixed(2)}) excede el monto del movimiento ($${Number(this.amount || 0).toFixed(2)})`
        )
      );
    }
    // `reconciled` solo cuando el movimiento quedó conciliado en su totalidad
    this.reconciled = totalMatched >= Number(this.amount || 0) - 0.01 && this.matchedInvoices.length > 0;
    this.partiallyReconciled = totalMatched > 0 && !this.reconciled;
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
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new Error('Monto a conciliar debe ser mayor a cero');
  }
  if (invoice.company && this.company && String(invoice.company) !== String(this.company)) {
    throw new Error('La factura pertenece a otra empresa');
  }
  if (invoice.deletedAt) throw new Error('La factura está eliminada');
  if (['cancelled', 'paid', 'returned'].includes(invoice.status)) {
    throw new Error(`La factura está en estado "${invoice.status}" y no acepta conciliación`);
  }
  if (['cancelled', 'returned'].includes(invoice.sriStatus)) {
    throw new Error(`La factura tiene estado SRI "${invoice.sriStatus}" y no acepta conciliación`);
  }
  if (amt > this.pendingAmount() + 0.01) {
    throw new Error(
      `El monto $${amt} excede lo pendiente del movimiento ($${this.pendingAmount().toFixed(2)})`
    );
  }
  const invPending = Math.max(
    0,
    Number(invoice.total || 0) - Number(invoice.paidAmount || 0)
  );
  if (amt > invPending + 0.01) {
    throw new Error(
      `El monto $${amt} excede lo pendiente de la factura ${invoice.number || ''} ($${invPending.toFixed(2)})`
    );
  }
  this.matchedInvoices.push({
    invoice: invoice._id,
    invoiceNumber: invoice.number,
    amount: amt,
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