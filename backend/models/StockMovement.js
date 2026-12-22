const mongoose = require('mongoose');

// ─── Constantes ──────────────────────────────────────
const MOVEMENT_TYPES = {
  in: 'in',                 // entrada (compra, devolución de cliente, ajuste positivo)
  out: 'out',               // salida (venta, devolución a proveedor, ajuste negativo)
  adjustment: 'adjustment', // ajuste manual (puede ser + o -)
  transfer: 'transfer',     // transferencia entre bodegas
  initial: 'initial',       // stock inicial al crear el producto
};

// Tipos de documento que originan el movimiento
const REFERENCE_KINDS = {
  invoice_sale: 'invoice_sale',                 // factura de venta
  invoice_purchase: 'invoice_purchase',         // factura de compra
  credit_note: 'credit_note',                   // devolución por NC
  debit_note: 'debit_note',                     // ajuste por ND
  remission_guide: 'remission_guide',           // traslado (guía)
  retention: 'retention',                       // retención (no mueve stock)
  stock_adjustment: 'stock_adjustment',         // ajuste manual
  initial: 'initial',                           // stock inicial
  import: 'import',                             // importación CSV
  transfer: 'transfer',                         // transferencia entre bodegas
  return_sale: 'return_sale',                   // devolución de cliente
  return_purchase: 'return_purchase',           // devolución a proveedor
  manual: 'manual',                             // sin documento
};

// ─── Schema principal ────────────────────────────────
const stockMovementSchema = new mongoose.Schema(
  {
    // ─── Empresa (multiempresa) ───────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Producto ─────────────────────────────────
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    productCode: { type: String, trim: true, maxlength: 50 },      // denormalizado
    productName: { type: String, trim: true, maxlength: 200 },     // denormalizado
    productUnit: { type: String, trim: true, maxlength: 20 },      // denormalizado (Unidad, Kg, etc.)
    variationSku: { type: String, trim: true, maxlength: 50 },     // si tiene variantes

    // ─── Tipo de movimiento ───────────────────────
    type: {
      type: String,
      enum: Object.values(MOVEMENT_TYPES),
      required: true,
      index: true,
    },

    // ─── Cantidades ───────────────────────────────
    // quantity SIEMPRE positiva. La dirección la determina `type`.
    quantity: {
      type: Number,
      required: true,
      min: [0.0001, 'La cantidad debe ser mayor a cero'],
    },
    unit: { type: String, trim: true, maxlength: 20 },              // copiado del producto
    before: {
      type: Number,
      required: true,
      min: [0, 'El stock anterior no puede ser negativo'],
    },
    after: {
      type: Number,
      required: true,
      min: [0, 'El stock resultante no puede ser negativo'],
    },
    // 🔧 Delta calculado para facilitar queries/reportes
    delta: { type: Number, required: true }, // +quantity para in/adjustment+, -quantity para out/adjustment-

    // ─── Costos ───────────────────────────────────
    unitCost: { type: Number, default: 0, min: [0, 'El costo unitario no puede ser negativo'] },
    totalCost: { type: Number, default: 0, min: 0 },                // quantity * unitCost
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },

    // ─── Bodega / ubicación ───────────────────────
    warehouse: { type: String, trim: true, maxlength: 50, default: 'MATRIZ' },
    locationBefore: { type: String, trim: true, maxlength: 100 },
    locationAfter: { type: String, trim: true, maxlength: 100 },

    // ─── Transferencia (solo si type === 'transfer') ─
    transferTo: {
      warehouse: { type: String, trim: true, maxlength: 50 },
      location: { type: String, trim: true, maxlength: 100 },
    },

    // ─── Lote / vencimiento (perecederos) ─────────
    lotNumber: { type: String, trim: true, maxlength: 50 },
    expiryDate: { type: Date },

    // ─── Documento de origen ──────────────────────
    reference: {
      kind: {
        type: String,
        enum: Object.values(REFERENCE_KINDS),
        default: 'manual',
        index: true,
      },
      id: { type: mongoose.Schema.Types.ObjectId, index: true },     // ID del documento origen
      label: { type: String, trim: true, maxlength: 100 },            // "001-001-000000001"
      number: { type: String, trim: true, maxlength: 50 },            // alias de label (compatibilidad)
      date: { type: Date },                                            // fecha del documento origen
    },
    // Atajos denormalizados (para reportes rápidos)
    documentType: { type: String, trim: true, maxlength: 30, index: true },
    documentNumber: { type: String, trim: true, maxlength: 50, index: true },
    documentDate: { type: Date },

    // ─── Reversión (anulación con trazabilidad) ───
    // Un movimiento NO se borra; se marca como reversado y se crea uno inverso.
    isReversed: { type: Boolean, default: false, index: true },
    reversedAt: { type: Date },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reverseReason: { type: String, trim: true, maxlength: 500 },
    // Si este movimiento ES la reversión de otro, guarda la referencia
    reverses: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StockMovement',
      default: null,
    },

    // ─── Aprobación (flujo opcional) ──────────────
    requiresApproval: { type: Boolean, default: false },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    approvalStatus: {
      type: String,
      enum: ['not_required', 'pending', 'approved', 'rejected'],
      default: 'not_required',
    },
    rejectedReason: { type: String, trim: true, maxlength: 500 },

    // ─── Notas ────────────────────────────────────
    reason: { type: String, trim: true, maxlength: 300 },
    notes: { type: String, trim: true, maxlength: 1000 },
    attachmentUrl: { type: String, trim: true, maxlength: 500 },

    // ─── Auditoría ────────────────────────────────
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Soft delete (prácticamente nunca) ────────
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
// Kardex de un producto (el más usado)
stockMovementSchema.index({ company: 1, product: 1, createdAt: -1 });
// Movimientos de un documento (factura, guía, etc.)
stockMovementSchema.index({ company: 1, 'reference.kind': 1, 'reference.id': 1 });
// Movimientos por tipo en un período
stockMovementSchema.index({ company: 1, type: 1, createdAt: -1 });
// Movimientos por bodega
stockMovementSchema.index({ company: 1, warehouse: 1, createdAt: -1 });
// Movimientos por fecha (reportes)
stockMovementSchema.index({ company: 1, deletedAt: 1, createdAt: -1 });
// Reversiones
stockMovementSchema.index({ reverses: 1 }, { sparse: true });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar campos y validar coherencia.
 */
stockMovementSchema.pre('validate', function (next) {
  // 1. Validar que la cantidad sea un número positivo
  if (this.quantity !== undefined && this.quantity <= 0) {
    return next(new Error('La cantidad debe ser mayor a cero'));
  }

  // 2. Calcular delta según el tipo
  const qty = Number(this.quantity) || 0;
  if (this.type === 'in' || this.type === 'initial') {
    this.delta = qty;
  } else if (this.type === 'out') {
    this.delta = -qty;
  } else if (this.type === 'adjustment') {
    // En ajuste, `after` debe indicar la dirección
    this.delta = Number(this.after) - Number(this.before);
  } else if (this.type === 'transfer') {
    // En una transferencia el stock TOTAL del producto no cambia:
    // sale de una bodega y entra a otra. delta = 0, before = after.
    this.delta = 0;
    if (!this.transferTo?.warehouse) {
      return next(new Error('La transferencia requiere una bodega de destino'));
    }
  }

  // 3. Validar coherencia before + delta = after (excepto adjustment)
  const b = Number(this.before);
  const a = Number(this.after);
  if (this.type === 'in' || this.type === 'out' || this.type === 'initial') {
    if (Math.abs((b + this.delta) - a) > 0.0001) {
      return next(
        new Error(
          `Incoherencia: before (${b}) + delta (${this.delta}) ≠ after (${a})`
        )
      );
    }
  }
  if (this.type === 'transfer') {
    if (Math.abs(a - b) > 0.0001) {
      return next(
        new Error(`Incoherencia en transferencia: el stock total antes (${b}) y después (${a}) debe ser igual`)
      );
    }
  }
  if (this.type === 'adjustment') {
    // En ajuste solo validamos que el delta cuadre
    if (Math.abs((a - b) - this.delta) > 0.0001) {
      return next(
        new Error(`Incoherencia: after - before ≠ delta en el ajuste`)
      );
    }
  }

  // 4. Validar que no quede stock negativo
  if (a < 0) {
    return next(new Error(`El stock resultante (${a}) no puede ser negativo`));
  }

  // 5. Validar coherencia de transferencia
  if (this.type === 'transfer' && !this.transferTo?.warehouse) {
    return next(new Error('La transferencia requiere una bodega de destino'));
  }
  if (this.type !== 'transfer' && this.transferTo?.warehouse) {
    return next(new Error('El campo transferTo solo aplica a movimientos de tipo "transfer"'));
  }

  // 6. Calcular totalCost
  this.totalCost = Number((qty * (Number(this.unitCost) || 0)).toFixed(2));

  // 7. Sincronizar reference.number ↔ reference.label
  if (this.reference?.label && !this.reference.number) {
    this.reference.number = this.reference.label;
  }
  if (this.reference?.number && !this.reference.label) {
    this.reference.label = this.reference.number;
  }

  next();
});

/**
 * Pre-save: sincronizar campos derivados.
 */
stockMovementSchema.pre('save', function (next) {
  // 1. Sincronizar documentType/documentNumber/documentDate desde reference
  if (this.reference?.kind) this.documentType = this.reference.kind;
  if (this.reference?.label) this.documentNumber = this.reference.label;
  if (this.reference?.date) this.documentDate = this.reference.date;

  // 2. Si se marca como reversado, poblar reversedAt
  if (this.isModified('isReversed') && this.isReversed && !this.reversedAt) {
    this.reversedAt = new Date();
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Resumen legible.
 */
stockMovementSchema.methods.summary = function () {
  return {
    product: this.productName,
    type: this.type,
    quantity: this.quantity,
    delta: this.delta,
    before: this.before,
    after: this.after,
    warehouse: this.warehouse,
    reason: this.reason,
    reference: this.reference?.label,
    date: this.createdAt,
  };
};

/**
 * ¿Se puede reversar?
 */
stockMovementSchema.methods.canBeReversed = function () {
  if (this.deletedAt) return { canReverse: false, reason: 'El movimiento está eliminado' };
  if (this.isReversed) return { canReverse: false, reason: 'El movimiento ya fue reversado' };
  if (this.reverses) return { canReverse: false, reason: 'No se puede reversar una reversión' };
  if (this.reference?.kind === 'invoice_sale' || this.reference?.kind === 'invoice_purchase') {
    return {
      canReverse: false,
      reason: 'Para anular este movimiento, anula la factura de origen (genera NC o elimina la factura)',
    };
  }
  return { canReverse: true, reason: null };
};

// ─── Métodos static ──────────────────────────────────
stockMovementSchema.statics.MOVEMENT_TYPES = MOVEMENT_TYPES;
stockMovementSchema.statics.REFERENCE_KINDS = REFERENCE_KINDS;

/**
 * 🔧 Registra una entrada de stock de forma atómica y auditable.
 * Retorna el movimiento creado.
 */
stockMovementSchema.statics.recordIn = async function ({
  company,
  product,
  quantity,
  before,
  unitCost = 0,
  reason,
  reference,
  warehouse = 'MATRIZ',
  lotNumber,
  expiryDate,
  userId,
  notes,
}) {
  return this.create({
    company: company._id || company,
    product: product._id || product,
    productCode: product.code,
    productName: product.name,
    productUnit: product.unit,
    unit: product.unit,
    type: 'in',
    quantity: Number(quantity),
    before: Number(before),
    after: Number(before) + Number(quantity),
    delta: Number(quantity),
    unitCost: Number(unitCost) || 0,
    totalCost: Number((quantity * (unitCost || 0)).toFixed(2)),
    reason,
    reference,
    warehouse,
    lotNumber,
    expiryDate,
    createdBy: userId,
    notes,
  });
};

/**
 * 🔧 Registra una salida de stock de forma atómica y auditable.
 * Valida que no quede stock negativo.
 */
stockMovementSchema.statics.recordOut = async function ({
  company,
  product,
  quantity,
  before,
  unitCost = 0,
  reason,
  reference,
  warehouse = 'MATRIZ',
  lotNumber,
  expiryDate,
  userId,
  notes,
}) {
  const qty = Number(quantity);
  const b = Number(before);
  if (qty > b + 0.0001) {
    throw new Error(
      `Stock insuficiente para "${product.name}": disponible ${b}, solicitado ${qty}`
    );
  }
  return this.create({
    company: company._id || company,
    product: product._id || product,
    productCode: product.code,
    productName: product.name,
    productUnit: product.unit,
    unit: product.unit,
    type: 'out',
    quantity: qty,
    before: b,
    after: b - qty,
    delta: -qty,
    unitCost: Number(unitCost) || 0,
    totalCost: Number((qty * (unitCost || 0)).toFixed(2)),
    reason,
    reference,
    warehouse,
    lotNumber,
    expiryDate,
    createdBy: userId,
    notes,
  });
};

/**
 * 🔧 Registra un ajuste manual (positivo o negativo).
 */
stockMovementSchema.statics.recordAdjustment = async function ({
  company,
  product,
  quantity,
  before,
  unitCost = 0,
  reason,
  warehouse = 'MATRIZ',
  userId,
  notes,
}) {
  const qty = Number(quantity);
  const b = Number(before);
  if (qty === 0) throw new Error('El ajuste debe ser distinto de cero');
  const after = b + qty;
  if (after < 0) {
    throw new Error(`El ajuste dejaría stock negativo (${after})`);
  }
  return this.create({
    company: company._id || company,
    product: product._id || product,
    productCode: product.code,
    productName: product.name,
    productUnit: product.unit,
    unit: product.unit,
    type: 'adjustment',
    quantity: Math.abs(qty),
    before: b,
    after,
    delta: qty,
    unitCost: Number(unitCost) || 0,
    totalCost: Number((Math.abs(qty) * (unitCost || 0)).toFixed(2)),
    reason,
    reference: { kind: 'stock_adjustment' },
    warehouse,
    createdBy: userId,
    notes,
  });
};

/**
 * 🔧 Historial de un producto (kardex) paginado.
 */
stockMovementSchema.statics.historyForProduct = function (companyId, productId, { from, to, limit = 100, page = 1 } = {}) {
  const filter = { company: companyId, product: productId, deletedAt: null };
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to) filter.createdAt.$lte = new Date(to);
  }
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(500, Math.max(1, parseInt(limit) || 100));
  return this.find(filter)
    .sort({ createdAt: -1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum);
};

/**
 * 🔧 Movimientos asociados a un documento origen (factura, guía, etc.).
 */
stockMovementSchema.statics.movementsForDocument = function (companyId, kind, documentId) {
  return this.find({
    company: companyId,
    'reference.kind': kind,
    'reference.id': documentId,
    deletedAt: null,
  }).sort({ createdAt: 1 });
};

/**
 * 🔧 Reversar un movimiento: crea el inverso y marca el original.
 */
stockMovementSchema.statics.reverse = async function (movementId, { userId, reason } = {}) {
  const original = await this.findById(movementId);
  if (!original) throw new Error('Movimiento no encontrado');

  const check = original.canBeReversed();
  if (!check.canReverse) throw new Error(check.reason);

  // Carga diferida para evitar dependencia circular modelo ↔ servicio
  const stockService = require('../services/stock.service');

  let result = null;
  let inverseMovement = null;

  if (original.type === 'transfer') {
    if (!original.transferTo?.warehouse) {
      throw new Error('La transferencia no tiene bodega de destino');
    }
    const tr = await stockService.transferStock({
      companyId: original.company,
      productId: original.product,
      fromWarehouse: original.transferTo.warehouse,
      toWarehouse: original.warehouse,
      quantity: original.quantity,
      reason: reason || `Reversión de movimiento ${original._id}`,
      userId,
      reference: {
        kind: 'manual',
        label: `REV-${original.reference?.label || original._id}`,
      },
    });
    inverseMovement = tr.movement;
  } else {
    const inverseDelta = -Number(original.delta);
    if (!inverseDelta) throw new Error('El movimiento no tiene delta que reversar');
    const inverseType =
      original.type === 'adjustment'
        ? 'adjustment'
        : inverseDelta > 0
          ? 'in'
          : 'out';
    result = await stockService.moveStock({
      companyId: original.company,
      productId: original.product,
      delta: inverseDelta,
      type: inverseType,
      reason: reason || `Reversión de movimiento ${original._id}`,
      reference: {
        kind: 'manual',
        label: `REV-${original.reference?.label || original._id}`,
      },
      warehouse: original.warehouse,
      userId,
      unitCost: original.unitCost,
    });
    inverseMovement = result.movement;
  }

  // Marcar el inverso y el original de forma atómica/condicional
  const marked = await this.updateOne(
    { _id: original._id, isReversed: false, deletedAt: null },
    {
      $set: {
        isReversed: true,
        reversedAt: new Date(),
        reversedBy: userId,
        reverseReason: reason || 'Reversión de movimiento',
      },
    }
  );
  if (!marked.modifiedCount) {
    // Otro proceso ya lo reversó: revertir el movimiento inverso recién creado
    if (inverseMovement) {
      await this.deleteOne({ _id: inverseMovement._id }).catch(() => {});
      if (result) {
        await stockService
          .moveStock({
            companyId: original.company,
            productId: original.product,
            delta: -Number(result.delta),
            type: Number(result.delta) > 0 ? 'out' : 'in',
            reason: `Rollback reversión ${original._id}`,
            warehouse: original.warehouse,
            userId,
          })
          .catch(() => {});
      } else if (inverseMovement) {
        await stockService
          .transferStock({
            companyId: original.company,
            productId: original.product,
            fromWarehouse: original.warehouse,
            toWarehouse: original.transferTo.warehouse,
            quantity: original.quantity,
            reason: `Rollback reversión ${original._id}`,
            userId,
          })
          .catch(() => {});
      }
    }
    throw new Error('El movimiento ya fue reversado');
  }

  if (inverseMovement) {
    inverseMovement.reverses = original._id;
    inverseMovement.reference = {
      ...(inverseMovement.reference?.toObject?.() || inverseMovement.reference || {}),
      kind: 'manual',
      label: `REV-${original.reference?.label || original._id}`,
    };
    await inverseMovement.save();
  }

  original.isReversed = true;
  return { original, inverse: inverseMovement };
};

// ─── toJSON ──────────────────────────────────────────
stockMovementSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.deletedAt;
    delete ret.deletedBy;
    return ret;
  },
});

module.exports = mongoose.model('StockMovement', stockMovementSchema);