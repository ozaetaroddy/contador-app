const mongoose = require('mongoose');
const { safeRegex } = require('../utils/security');

// ─── Constantes ──────────────────────────────────────
const PRODUCT_TYPES = {
  product: 'product',
  service: 'service',
  kit: 'kit', // producto compuesto (combo)
};

// Unidades estándar de Ecuador
const UNITS = [
  'Unidad', 'Caja', 'Paquete', 'Docena', 'Par',
  'Kilogramo', 'Gramo', 'Libra', 'Tonelada',
  'Litro', 'Mililitro', 'Galón',
  'Metro', 'Centímetro', 'Pulgada', 'Metro cuadrado',
  'Hora', 'Día', 'Servicio', 'Global',
];

// ─── Subdocumentos ───────────────────────────────────
const priceHistorySchema = new mongoose.Schema(
  {
    price: { type: Number, required: true, min: 0 },
    unitCost: { type: Number, default: 0, min: 0 },
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reason: { type: String, trim: true, maxlength: 200 },
  },
  { _id: false }
);

const variantSchema = new mongoose.Schema(
  {
    sku: { type: String, trim: true, maxlength: 50 },              // "CAM-RED-M"
    attributes: { type: Map, of: String },                          // { color: 'Rojo', talla: 'M' }
    price: { type: Number, min: 0 },                                // si es diferente al base
    unitCost: { type: Number, min: 0 },
    stock: { type: Number, default: 0 },                            // stock propio
    barcode: { type: String, trim: true, maxlength: 50 },
    imageUrl: { type: String, trim: true, maxlength: 500 },
    active: { type: Boolean, default: true },
  },
  { _id: true }
);

const lotSchema = new mongoose.Schema(
  {
    lotNumber: { type: String, trim: true, required: true, maxlength: 50 },
    expiryDate: { type: Date, required: true },
    manufacturedAt: { type: Date },
    quantity: { type: Number, required: true, min: 0 },
    remaining: { type: Number, default: 0, min: 0 },                // cantidad disponible
    unitCost: { type: Number, default: 0, min: 0 },
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact' },
    receivedAt: { type: Date, default: Date.now },
    notes: { type: String, trim: true, maxlength: 300 },
  },
  { _id: true }
);

const warehouseStockSchema = new mongoose.Schema(
  {
    warehouse: { type: String, required: true, trim: true, maxlength: 50 }, // "MATRIZ", "SUCURSAL-1"
    stock: { type: Number, default: 0 },
    location: { type: String, trim: true, maxlength: 100 },                  // "Pasillo A, Estante 3"
  },
  { _id: false }
);

const kitComponentSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 0.0001 },
  },
  { _id: false }
);

const supplierInfoSchema = new mongoose.Schema(
  {
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact' },
    supplierCode: { type: String, trim: true, maxlength: 50 }, // código del proveedor
    leadTimeDays: { type: Number, default: 0, min: 0, max: 365 },
    lastPurchasePrice: { type: Number, min: 0 },
    lastPurchaseDate: { type: Date },
    preferred: { type: Boolean, default: false },
  },
  { _id: false }
);

// ─── Schema principal ────────────────────────────────
const productSchema = new mongoose.Schema(
  {
    // ─── Empresa (multiempresa) ───────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    code: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
      match: [/^[A-Za-z0-9_.-]+$/, 'El código solo admite letras, números, guiones, puntos y guión bajo'],
    },
    barcode: { type: String, trim: true, maxlength: 50 },
    ean: { type: String, trim: true, maxlength: 20 },  // European Article Number
    upc: { type: String, trim: true, maxlength: 20 },  // Universal Product Code
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 1000 },
    brand: { type: String, trim: true, maxlength: 100 },
    manufacturer: { type: String, trim: true, maxlength: 100 },
    model: { type: String, trim: true, maxlength: 100 }, // modelo/referencia

    // ─── Clasificación ────────────────────────────
    type: {
      type: String,
      enum: Object.values(PRODUCT_TYPES),
      default: 'product',
      index: true,
    },
    category: { type: String, trim: true, maxlength: 100, default: 'General', index: true },
    subcategory: { type: String, trim: true, maxlength: 100 },
    tags: [{ type: String, trim: true, maxlength: 50 }],
    unit: {
      type: String,
      default: 'Unidad',
      enum: UNITS,
    },

    // ─── Precios ──────────────────────────────────
    price: { type: Number, default: 0, min: [0, 'El precio no puede ser negativo'] },
    unitCost: { type: Number, default: 0, min: [0, 'El costo no puede ser negativo'] },
    avgCost: { type: Number, default: 0, min: [0, 'El costo promedio no puede ser negativo'] },
    lastCost: { type: Number, default: 0, min: 0 }, // último costo de compra
    taxRate: {
      type: Number,
      default: 15,
      min: [0, 'La tarifa de IVA no puede ser negativa'],
      max: [100, 'La tarifa de IVA no puede exceder 100%'],
    },
    discount: { type: Number, default: 0, min: 0, max: 100 }, // % descuento por defecto
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    priceHistory: { type: [priceHistorySchema], default: [] },

    // ─── Inventario ───────────────────────────────
    trackStock: { type: Boolean, default: true },
    stock: { type: Number, default: 0 },
    reservedStock: { type: Number, default: 0, min: 0 }, // reservado para pedidos pendientes
    minStock: { type: Number, default: 0, min: [0, 'El stock mínimo no puede ser negativo'] },
    maxStock: { type: Number, default: 0, min: [0, 'El stock máximo no puede ser negativo'] },
    reorderPoint: { type: Number, default: 0, min: 0 }, // punto de reorden (puede diferir de minStock)
    reorderQuantity: { type: Number, default: 0, min: 0 }, // cantidad sugerida a pedir

    location: { type: String, trim: true, maxlength: 100 }, // "Pasillo A, Estante 3"
    warehouseStocks: { type: [warehouseStockSchema], default: [] },

    // ─── Lotes y vencimiento ──────────────────────
    requiresLot: { type: Boolean, default: false },       // requiere número de lote
    requiresExpiry: { type: Boolean, default: false },    // requiere fecha de vencimiento
    lots: { type: [lotSchema], default: [] },

    // ─── Variantes ────────────────────────────────
    hasVariants: { type: Boolean, default: false },
    variants: { type: [variantSchema], default: [] },

    // ─── Kit (producto compuesto) ─────────────────
    kitComponents: { type: [kitComponentSchema], default: [] },

    // ─── Proveedores ──────────────────────────────
    suppliers: { type: [supplierInfoSchema], default: [] },

    // ─── Estadísticas denormalizadas ──────────────
    stats: {
      totalSold: { type: Number, default: 0, min: 0 },
      totalPurchased: { type: Number, default: 0, min: 0 },
      lastSoldAt: { type: Date },
      lastPurchasedAt: { type: Date },
      soldCount: { type: Number, default: 0, min: 0 },
      purchasedCount: { type: Number, default: 0, min: 0 },
    },

    // ─── Multimedia ───────────────────────────────
    imageUrl: { type: String, trim: true, maxlength: 500 },
    imageBase64: { type: String, maxlength: 1000000 }, // ~750 KB (para catálogo interno)
    galleryUrls: [{ type: String, trim: true, maxlength: 500 }],

    // ─── Físico (para envíos) ─────────────────────
    weight: { type: Number, min: 0 },        // en kg
    weightUnit: { type: String, default: 'kg', enum: ['kg', 'g', 'lb', 'oz'] },
    dimensions: {
      length: { type: Number, min: 0 },      // en cm
      width: { type: Number, min: 0 },
      height: { type: Number, min: 0 },
      unit: { type: String, default: 'cm', enum: ['cm', 'm', 'in'] },
    },

    // ─── Garantía ─────────────────────────────────
    warranty: {
      months: { type: Number, default: 0, min: 0 },
      description: { type: String, trim: true, maxlength: 500 },
    },

    // ─── Notas ────────────────────────────────────
    notes: { type: String, trim: true, maxlength: 2000 },

    // ─── Estado ───────────────────────────────────
    active: { type: Boolean, default: true, index: true },
    isFeatured: { type: Boolean, default: false },
    publishedInCatalog: { type: Boolean, default: false }, // visible en cotizaciones al cliente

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
productSchema.index({ company: 1, code: 1 }, { unique: true });
productSchema.index({ company: 1, barcode: 1 }, { sparse: true });
productSchema.index({ company: 1, name: 1 });
productSchema.index({ company: 1, category: 1, name: 1 });
productSchema.index({ company: 1, active: 1, deletedAt: 1 });
productSchema.index({ company: 1, type: 1, active: 1 });
productSchema.index({ company: 1, 'variants.sku': 1 }, { sparse: true });
productSchema.index({ company: 1, 'lots.expiryDate': 1 }, { sparse: true });
productSchema.index(
  { name: 'text', description: 'text', brand: 'text', code: 'text', tags: 'text' },
  {
    weights: { name: 10, code: 8, tags: 5, brand: 3, description: 1 },
    name: 'product_text_search',
  }
);

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar y validar coherencia.
 */
productSchema.pre('validate', function (next) {
  // 1. Servicios no controlan stock
  if (this.type === 'service' && this.trackStock) {
    this.trackStock = false;
  }

  // 2. Coherencia de stock
  if (this.trackStock) {
    if (this.minStock > 0 && this.maxStock > 0 && this.minStock > this.maxStock) {
      return next(new Error('El stock mínimo no puede ser mayor que el stock máximo'));
    }
  } else {
    // Si no trackea stock, el stock es siempre 0
    this.stock = 0;
    this.minStock = 0;
    this.maxStock = 0;
    this.reorderPoint = 0;
  }

  // 3. Kits requieren componentes
  if (this.type === 'kit' && (!Array.isArray(this.kitComponents) || this.kitComponents.length === 0)) {
    return next(new Error('Un kit debe tener al menos un componente'));
  }

  // 4. Advertencia de precio vs costo (no bloquea, pero loguea)
  if (this.price > 0 && this.unitCost > 0 && this.price < this.unitCost) {
    console.warn(
      `⚠️ [Product] ${this.code} - ${this.name}: precio ($${this.price}) menor al costo ($${this.unitCost})`
    );
  }

  next();
});

/**
 * Pre-save: recalcular campos derivados.
 */
productSchema.pre('save', function (next) {
  // 1. Si cambia price o unitCost, guardar en historial
  if (this.isModified('price') || this.isModified('unitCost')) {
    // Solo agregar si hay cambio real (no en la creación inicial con valores 0)
    if (!this.isNew || this.price > 0 || this.unitCost > 0) {
      this.priceHistory.push({
        price: this.price || 0,
        unitCost: this.unitCost || 0,
        changedAt: new Date(),
        changedBy: this.updatedBy || this.createdBy,
      });
      // Mantener solo los últimos 50 cambios
      if (this.priceHistory.length > 50) {
        this.priceHistory = this.priceHistory.slice(-50);
      }
    }
  }

  // 2. Sincronizar unitCost con lastCost
  if (this.isModified('unitCost') && this.unitCost > 0) {
    this.lastCost = this.unitCost;
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Stock disponible real (total - reservado).
 */
productSchema.methods.availableStock = function () {
  return Math.max(0, (this.stock || 0) - (this.reservedStock || 0));
};

/**
 * ¿Está en nivel bajo?
 */
productSchema.methods.isLowStock = function () {
  if (!this.trackStock) return false;
  return this.stock <= this.minStock;
};

/**
 * ¿Necesita reorden?
 */
productSchema.methods.needsReorder = function () {
  if (!this.trackStock) return false;
  const point = this.reorderPoint > 0 ? this.reorderPoint : this.minStock;
  return this.stock <= point;
};

/**
 * Cantidad sugerida a pedir.
 */
productSchema.methods.suggestedReorderQuantity = function () {
  if (!this.needsReorder()) return 0;
  if (this.reorderQuantity > 0) return this.reorderQuantity;
  // Si no hay reorderQuantity, sugerir hasta maxStock o 2x minStock
  if (this.maxStock > 0) return Math.max(0, this.maxStock - this.stock);
  return Math.max(1, (this.minStock || 1) * 2);
};

/**
 * Margen de ganancia (%).
 */
productSchema.methods.profitMargin = function () {
  if (!this.unitCost || this.unitCost === 0) return null;
  return Number((((this.price - this.unitCost) / this.unitCost) * 100).toFixed(2));
};

/**
 * Lotes vencidos.
 */
productSchema.methods.expiredLots = function () {
  const now = new Date();
  return (this.lots || []).filter((l) => l.expiryDate < now && l.remaining > 0);
};

/**
 * Lotes próximos a vencer (en N días).
 */
productSchema.methods.expiringLots = function (daysAhead = 30) {
  const now = new Date();
  const limit = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  return (this.lots || []).filter(
    (l) => l.expiryDate >= now && l.expiryDate <= limit && l.remaining > 0
  );
};

/**
 * Ajustar stock (positivo o negativo) y actualizar stats.
 */
productSchema.methods.adjustStock = function (delta, { warehouse = null } = {}) {
  const num = Number(delta);
  if (!Number.isFinite(num) || num === 0) throw new Error('El ajuste debe ser numérico y distinto de cero');

  if (!this.trackStock) {
    throw new Error('Este producto no controla stock');
  }

  const before = this.stock;
  const after = Number((before + num).toFixed(4));
  if (after < -0.0001) {
    throw new Error(`El ajuste dejaría stock negativo (${after})`);
  }
  this.stock = Math.max(0, after);

  // Actualizar warehouseStocks si se especifica
  if (warehouse) {
    const idx = (this.warehouseStocks || []).findIndex((w) => w.warehouse === warehouse);
    if (idx >= 0) {
      const next = Number((this.warehouseStocks[idx].stock + num).toFixed(4));
      if (next < -0.0001) {
        throw new Error(`El ajuste dejaría stock negativo en la bodega "${warehouse}" (${next})`);
      }
      this.warehouseStocks[idx].stock = Math.max(0, next);
    } else {
      if (num < 0) {
        throw new Error(`No hay stock en la bodega "${warehouse}" para aplicar el ajuste`);
      }
      this.warehouseStocks.push({ warehouse, stock: num });
    }
  }

  return { before, after: this.stock, delta: num };
};

/**
 * Registrar una venta en las stats.
 */
productSchema.methods.recordSale = function (quantity, amount) {
  const q = Number(quantity) || 0;
  const a = Number(amount) || 0;
  this.stats.totalSold = Number(((this.stats.totalSold || 0) + a).toFixed(2));
  this.stats.soldCount = (this.stats.soldCount || 0) + q;
  this.stats.lastSoldAt = new Date();
  return this;
};

/**
 * Registrar una compra en las stats.
 */
productSchema.methods.recordPurchase = function (quantity, amount) {
  const q = Number(quantity) || 0;
  const a = Number(amount) || 0;
  this.stats.totalPurchased = Number(((this.stats.totalPurchased || 0) + a).toFixed(2));
  this.stats.purchasedCount = (this.stats.purchasedCount || 0) + q;
  this.stats.lastPurchasedAt = new Date();
  return this;
};

// ─── Métodos static ──────────────────────────────────
productSchema.statics.PRODUCT_TYPES = PRODUCT_TYPES;
productSchema.statics.UNITS = UNITS;

/**
 * Búsqueda avanzada con filtros.
 */
productSchema.statics.search = function (companyId, { search, category, type, active, lowStock, limit = 100, page = 1 } = {}) {
  const filter = { company: companyId, deletedAt: null };
  if (category) filter.category = category;
  if (type) filter.type = type;
  if (active !== undefined) filter.active = active;
  if (lowStock === 'true') {
    filter.$expr = { $lte: ['$stock', '$minStock'] };
    filter.trackStock = true;
  }
  if (search) {
    const regex = safeRegex(search);
    filter.$or = [
      { name: regex },
      { code: regex },
      { barcode: regex },
      { brand: regex },
      { category: regex },
      { tags: regex },
    ];
  }
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 100));
  return this.find(filter)
    .sort({ name: 1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum);
};

/**
 * Productos con stock bajo (para alertas).
 */
productSchema.statics.lowStockProducts = function (companyId, limit = 50) {
  return this.find({
    company: companyId,
    deletedAt: null,
    active: true,
    trackStock: true,
    $expr: { $lte: ['$stock', '$minStock'] },
  })
    .sort({ stock: 1 })
    .limit(limit);
};

/**
 * Valor total del inventario a costo y a precio de venta.
 */
productSchema.statics.inventoryValue = async function (companyId) {
  const result = await this.aggregate([
    {
      $match: {
        company: new mongoose.Types.ObjectId(companyId),
        deletedAt: null,
        active: true,
        trackStock: true,
        type: 'product',
      },
    },
    {
      $group: {
        _id: null,
        totalAtCost: { $sum: { $multiply: ['$stock', '$avgCost'] } },
        totalAtPrice: { $sum: { $multiply: ['$stock', '$price'] } },
        totalUnits: { $sum: '$stock' },
        productCount: { $sum: 1 },
      },
    },
  ]);
  const r = result[0] || {};
  return {
    totalAtCost: Number((r.totalAtCost || 0).toFixed(2)),
    totalAtPrice: Number((r.totalAtPrice || 0).toFixed(2)),
    totalUnits: r.totalUnits || 0,
    productCount: r.productCount || 0,
  };
};

/**
 * Buscar productos que necesitan reorden.
 */
productSchema.statics.needReorder = function (companyId) {
  return this.find({
    company: companyId,
    deletedAt: null,
    active: true,
    trackStock: true,
    $expr: {
      $lte: [
        '$stock',
        { $cond: [{ $gt: ['$reorderPoint', 0] }, '$reorderPoint', '$minStock'] },
      ],
    },
  }).sort({ stock: 1 });
};

// ─── toJSON ──────────────────────────────────────────
productSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    // No enviar la imagen base64 en listados (payload grande)
    delete ret.imageBase64;
    return ret;
  },
});

module.exports = mongoose.model('Product', productSchema);