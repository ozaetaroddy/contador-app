const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [product] ${msg}`);
};
const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limit ──────────────────────────────────────
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiados productos creados. Espera 1 hora.', code: 'RATE_LIMIT_CREATE' },
});

// ─── Middlewares base ────────────────────────────────
router.use(protect);
router.use(requireCompany);

const validateId = (paramName = 'id') => (req, res, next) => {
  if (!mongoose.Types.ObjectId.isValid(req.params[paramName])) {
    return res.status(400).json({
      message: `El ID "${req.params[paramName]}" no es válido`,
      code: 'INVALID_ID',
    });
  }
  next();
};

const audit = (action) => (req, res, next) => {
  log('info', `[${shortId(req.company._id)}] ${action} por ${req.user.email}`);
  next();
};

// ─── Unidades del modelo ────────────────────────────
// Alineado con `UNITS` de Product.js
const UNITS = [
  'Unidad', 'Caja', 'Paquete', 'Docena', 'Par',
  'Kilogramo', 'Gramo', 'Libra', 'Tonelada',
  'Litro', 'Mililitro', 'Galón',
  'Metro', 'Centímetro', 'Pulgada', 'Metro cuadrado',
  'Hora', 'Día', 'Servicio', 'Global',
];

// ─── Schemas Joi ────────────────────────────────────
const dimensionsSchema = Joi.object({
  length: Joi.number().min(0).optional(),
  width: Joi.number().min(0).optional(),
  height: Joi.number().min(0).optional(),
  unit: Joi.string().valid('cm', 'm', 'in').optional(),
});

const warrantySchema = Joi.object({
  months: Joi.number().min(0).max(120).optional(),
  description: Joi.string().allow('').max(500).optional(),
});

// 🔧 FIX 5: schema completo (25+ campos nuevos)
const baseFields = {
  code: Joi.string()
    .pattern(/^[A-Za-z0-9_.-]+$/)
    .min(2)
    .max(50)
    .messages({
      'string.pattern.base':
        'El código solo admite letras, números, guiones, puntos y guión bajo',
    }),
  barcode: Joi.string().allow('').max(50),
  ean: Joi.string().allow('').max(20),
  upc: Joi.string().allow('').max(20),
  name: Joi.string().min(2).max(200),
  description: Joi.string().allow('').max(1000),
  brand: Joi.string().allow('').max(100),
  manufacturer: Joi.string().allow('').max(100),
  model: Joi.string().allow('').max(100),
  // 🔧 FIX 7: incluir 'kit'
  type: Joi.string().valid('product', 'service', 'kit'),
  category: Joi.string().allow('').max(100),
  subcategory: Joi.string().allow('').max(100),
  tags: Joi.array().items(Joi.string().max(50)),
  // 🔧 FIX 6: enum de unidades
  unit: Joi.string().valid(...UNITS),
  price: Joi.number().min(0),
  unitCost: Joi.number().min(0),
  taxRate: Joi.number().min(0).max(100),
  discount: Joi.number().min(0).max(100),
  // Inventario
  trackStock: Joi.boolean(),
  stock: Joi.number(),
  reservedStock: Joi.number().min(0),
  minStock: Joi.number().min(0),
  maxStock: Joi.number().min(0),
  reorderPoint: Joi.number().min(0),
  reorderQuantity: Joi.number().min(0),
  location: Joi.string().allow('').max(100),
  // Lotes
  requiresLot: Joi.boolean(),
  requiresExpiry: Joi.boolean(),
  // Variantes
  hasVariants: Joi.boolean(),
  // Kit
  kitComponents: Joi.array().items(
    Joi.object({
      product: Joi.string().required(),
      quantity: Joi.number().min(0.0001).required(),
    })
  ),
  // Multimedia
  imageUrl: Joi.string().allow('').max(500),
  imageBase64: Joi.string().allow('').max(1000000),
  galleryUrls: Joi.array().items(Joi.string().max(500)),
  // Físico
  weight: Joi.number().min(0),
  weightUnit: Joi.string().valid('kg', 'g', 'lb', 'oz'),
  dimensions: dimensionsSchema,
  // Garantía
  warranty: warrantySchema,
  // Notas y estado
  notes: Joi.string().allow('').max(2000),
  active: Joi.boolean(),
  isFeatured: Joi.boolean(),
  publishedInCatalog: Joi.boolean(),
};

const createSchema = Joi.object({
  ...baseFields,
  code: baseFields.code.required(),
  name: baseFields.name.required(),
});

const updateSchema = Joi.object(baseFields).min(1);

const adjustSchema = Joi.object({
  quantity: Joi.number().required().messages({
    'number.base': 'Cantidad inválida',
  }),
  reason: Joi.string().allow('').max(300).optional(),
  warehouse: Joi.string().allow('').max(50).optional(),
});

const transferSchema = Joi.object({
  fromWarehouse: Joi.string().required().max(50),
  toWarehouse: Joi.string().required().max(50),
  quantity: Joi.number().min(0.0001).required(),
  reason: Joi.string().allow('').max(300).optional(),
});

// ─── Helpers ────────────────────────────────────────
const parseBool = (v) => v === true || v === 'true' || v === '1';

const parseLimit = (raw, def, max = 200) => {
  const n = parseInt(raw);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
};

// ═══════════════════════════════════════════════════
// GET /validate-code/:code — verificar disponibilidad
// ═══════════════════════════════════════════════════
// 🔧 FIX 21: nuevo endpoint
router.get('/validate-code/:code', async (req, res, next) => {
  try {
    const { code } = req.params;
    if (!/^[A-Za-z0-9_.-]+$/.test(code)) {
      return res.status(400).json({
        available: false,
        reason: 'Formato inválido',
      });
    }
    const existing = await Product.findOne({
      company: req.company._id,
      code: code.trim(),
      deletedAt: null,
    }).select('_id name');

    res.json({
      available: !existing,
      code,
      existing: existing ? { _id: existing._id, name: existing.name } : null,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /categories — categorías únicas
// ═══════════════════════════════════════════════════
router.get('/categories', async (req, res, next) => {
  try {
    const cats = await Product.distinct('category', {
      company: req.company._id,
      deletedAt: null,
      category: { $nin: [null, ''] },
    });
    res.json(cats.filter(Boolean).sort());
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /low-stock — productos con stock bajo
// ═══════════════════════════════════════════════════
// 🔧 FIX 21: nuevo endpoint (usa método del modelo)
router.get('/low-stock', async (req, res, next) => {
  try {
    const limit = parseLimit(req.query.limit, 50, 200);
    const products = await Product.lowStockProducts(req.company._id, limit);
    res.json({
      data: products,
      count: products.length,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /inventory-value — valor del inventario
// ═══════════════════════════════════════════════════
// 🔧 FIX 21: nuevo endpoint (usa método del modelo)
router.get('/inventory-value', async (req, res, next) => {
  try {
    const value = await Product.inventoryValue(req.company._id);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json(value);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET / — Listar con filtros
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const {
      search, category, type, active, lowStock,
      includeDeleted, page = 1, limit = 100,
    } = req.query;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = parseLimit(limit, 100, 500);

    // 🔧 FIX 11: usar Product.search() para búsqueda con texto indexado
    if (search) {
      const products = await Product.search(req.company._id, {
        search,
        category,
        type,
        active: active !== undefined ? parseBool(active) : undefined,
        lowStock: lowStock === 'true' ? 'true' : undefined,
        limit: limitNum,
        page: pageNum,
      });
      const total = await Product.countDocuments({
        company: req.company._id,
        deletedAt: null,
        ...(category && { category }),
        ...(type && { type }),
      });
      return res.json({
        data: products,
        total,
        page: pageNum,
        limit: limitNum,
        pages: Math.ceil(total / limitNum),
      });
    }

    // 🔧 FIX 10: excluir eliminados por defecto
    const filter = { company: req.company._id };
    if (includeDeleted !== 'true') filter.deletedAt = null;
    if (category) filter.category = category;
    if (type) filter.type = type;
    if (active !== undefined) filter.active = parseBool(active);
    if (lowStock === 'true') {
      filter.$expr = { $lte: ['$stock', '$minStock'] };
      filter.trackStock = true;
      // 🔧 FIX 9: solo productos activos y no eliminados
      filter.active = true;
      filter.deletedAt = null;
    }

    const [products, total] = await Promise.all([
      Product.find(filter)
        .sort({ name: 1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Product.countDocuments(filter),
    ]);

    res.json({
      data: products,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/movements — historial de stock
// ═══════════════════════════════════════════════════
// 🔧 FIX 25: paginado y con filtros
router.get('/:id/movements', validateId(), async (req, res, next) => {
  try {
    const exists = await Product.exists({
      _id: req.params.id,
      company: req.company._id,
    });
    if (!exists) return res.status(404).json({ message: 'Producto no encontrado' });

    const { from, to, type, page = 1, limit = 100 } = req.query;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = parseLimit(limit, 100, 500);

    const movements = await StockMovement.historyForProduct(
      req.company._id,
      req.params.id,
      { from, to, page: pageNum, limit: limitNum }
    );

    const filter = { company: req.company._id, product: req.params.id, deletedAt: null };
    if (type) filter.type = type;
    const total = await StockMovement.countDocuments(filter);

    res.json({
      data: movements,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/lots — lotes con estado de vencimiento
// ═══════════════════════════════════════════════════
// 🔧 FIX 21: nuevo endpoint
router.get('/:id/lots', validateId(), async (req, res, next) => {
  try {
    const product = await Product.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).select('name code lots requiresLot requiresExpiry').lean();

    if (!product) return res.status(404).json({ message: 'Producto no encontrado' });

    const now = new Date();
    const lots = (product.lots || []).map((l) => ({
      ...l,
      isExpired: l.expiryDate < now,
      daysToExpire: Math.floor((new Date(l.expiryDate) - now) / (1000 * 60 * 60 * 24)),
      isExpiringSoon:
        l.expiryDate >= now &&
        new Date(l.expiryDate) - now < 30 * 24 * 60 * 60 * 1000,
    }));

    res.json({
      product: { _id: req.params.id, code: product.code, name: product.name },
      requiresLot: product.requiresLot,
      requiresExpiry: product.requiresExpiry,
      lots,
      expiredCount: lots.filter((l) => l.isExpired).length,
      expiringSoonCount: lots.filter((l) => l.isExpiringSoon).length,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener un producto
// ═══════════════════════════════════════════════════
router.get('/:id', validateId(), async (req, res, next) => {
  try {
    // 🔧 FIX 13: filtrar deletedAt
    const p = await Product.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!p) return res.status(404).json({ message: 'Producto no encontrado' });
    res.json(p);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST / — Crear producto
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  createLimiter,
  audit('Crear producto'),
  async (req, res, next) => {
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Validar código duplicado con mensaje claro
      const exists = await Product.findOne({
        company: req.company._id,
        code: value.code.trim(),
        deletedAt: null,
      });
      if (exists) {
        return res.status(400).json({
          message: `Ya existe un producto con el código "${value.code}": ${exists.name}`,
          code: 'DUPLICATE_CODE',
        });
      }

      // Validar coherencia RIMPE / trackStock / kit
      if (value.type === 'service' && value.trackStock === true) {
        value.trackStock = false; // se normaliza silenciosamente
      }

      // 🔧 FIX 15: avgCost coherente
      const initialAvgCost =
        value.avgCost !== undefined ? Number(value.avgCost) :
        value.unitCost !== undefined ? Number(value.unitCost) : 0;

      // Validar stock inicial no negativo
      if (value.trackStock && value.stock !== undefined && Number(value.stock) < 0) {
        return res.status(400).json({
          message: 'El stock inicial no puede ser negativo',
          code: 'INVALID_STOCK',
        });
      }

      const product = await Product.create({
        ...value,
        company: req.company._id,
        avgCost: initialAvgCost,
        lastCost: value.unitCost || 0,
        createdBy: req.user._id,
      });

      // 🔧 FIX 2 + 26: registrar stock inicial con recordIn() siempre que haya stock (o sea producto con trackStock)
      if (product.type === 'product' && product.trackStock) {
        try {
          const initialStock = Number(product.stock) || 0;
          await StockMovement.recordIn({
            company: req.company._id,
            product,
            quantity: initialStock > 0 ? initialStock : 0.0001, // evita error de min: 0.0001
            before: 0,
            unitCost: product.avgCost || product.unitCost || 0,
            reason: 'Stock inicial',
            reference: { kind: 'initial', label: product.code, date: product.createdAt },
            warehouse: product.location || 'MATRIZ',
            userId: req.user._id,
          });
        } catch (movErr) {
          // Si falla el movimiento, revertir la creación del producto
          await product.deleteOne().catch(() => {});
          log('error', `Error creando movimiento inicial: ${movErr.message}`);
          return res.status(400).json({
            message: `No se pudo registrar el stock inicial: ${movErr.message}`,
            code: 'STOCK_MOVEMENT_ERROR',
          });
        }
      }

      log('info', `Producto creado: ${product.code} - ${product.name} (stock: ${product.stock})`);
      res.status(201).json(product);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe un producto con ese código' });
      }
      if (error.message?.includes('no puede ser mayor')) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar producto
// ═══════════════════════════════════════════════════
router.put(
  '/:id',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Actualizar producto'),
  async (req, res, next) => {
    try {
      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // 🔧 FIX 20: NO permitir cambiar stock directamente por PUT
      //           El stock solo se modifica con /adjust, /transfer o movimientos
      if (value.stock !== undefined && value.stock !== p.stock) {
        return res.status(400).json({
          message: 'El stock no se puede modificar directamente. Usa POST /:id/adjust para ajustes manuales.',
          code: 'STOCK_DIRECT_EDIT',
        });
      }
      delete value.stock;

      // Validar código duplicado si cambia
      if (value.code && value.code !== p.code) {
        const dup = await Product.findOne({
          company: req.company._id,
          code: value.code.trim(),
          _id: { $ne: p._id },
          deletedAt: null,
        });
        if (dup) {
          return res.status(400).json({
            message: `Ya existe un producto con el código "${value.code}": ${dup.name}`,
            code: 'DUPLICATE_CODE',
          });
        }
      }

      // 🔧 FIX 4: whitelist estricta (nunca permite company, stats, priceHistory, createdBy, avgCost, deletedAt)
      const allowedFields = [
        'code', 'barcode', 'ean', 'upc', 'name', 'description',
        'brand', 'manufacturer', 'model', 'type', 'category', 'subcategory',
        'tags', 'unit', 'price', 'unitCost', 'taxRate', 'discount',
        'trackStock', 'minStock', 'maxStock', 'reorderPoint', 'reorderQuantity',
        'location', 'requiresLot', 'requiresExpiry', 'hasVariants',
        'imageUrl', 'imageBase64', 'galleryUrls',
        'weight', 'weightUnit', 'dimensions', 'warranty',
        'notes', 'active', 'isFeatured', 'publishedInCatalog',
        'kitComponents', 'reservedStock',
      ];
      allowedFields.forEach((field) => {
        if (value[field] !== undefined) p[field] = value[field];
      });

      p.updatedBy = req.user._id;
      await p.save();

      log('info', `Producto actualizado: ${p.code} - ${p.name}`);
      res.json(p);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe un producto con ese código' });
      }
      if (error.message?.includes('no puede ser mayor')) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Soft delete
// ═══════════════════════════════════════════════════
// 🔧 FIX 8: soft delete en lugar de hard delete
router.delete(
  '/:id',
  validateId(),
  requireCompanyRole('admin'),
  audit('Eliminar producto'),
  async (req, res, next) => {
    try {
      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

      // Advertir si tiene stock
      if (p.trackStock && p.stock > 0) {
        return res.status(400).json({
          message: `El producto tiene stock (${p.stock} ${p.unit}). Ajusta a 0 antes de eliminar o desactívalo.`,
          code: 'HAS_STOCK',
        });
      }

      p.deletedAt = new Date();
      p.deletedBy = req.user._id;
      p.active = false;
      p.updatedBy = req.user._id;
      await p.save();

      log('warn', `Producto eliminado (soft): ${p.code} - ${p.name}`);
      res.json({ message: 'Producto eliminado correctamente' });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/activate — Activar producto
// ═══════════════════════════════════════════════════
router.patch(
  '/:id/activate',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

      p.active = true;
      p.updatedBy = req.user._id;
      await p.save();
      res.json({ message: 'Producto activado', active: true });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/deactivate — Desactivar producto
// ═══════════════════════════════════════════════════
router.patch(
  '/:id/deactivate',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

      p.active = false;
      p.updatedBy = req.user._id;
      await p.save();
      res.json({ message: 'Producto desactivado', active: false });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/adjust — Ajuste manual de stock
// ═══════════════════════════════════════════════════
// 🔧 FIX 1 + 3: usar recordAdjustment() en lugar de StockMovement.create()
router.post(
  '/:id/adjust',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Ajustar stock'),
  async (req, res, next) => {
    try {
      const { error, value } = adjustSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      const qty = Number(value.quantity);
      if (qty === 0) {
        return res.status(400).json({ message: 'La cantidad debe ser distinta de cero', code: 'ZERO_ADJUSTMENT' });
      }

      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });
      if (!p.trackStock) {
        return res.status(400).json({
          message: 'Este producto no controla stock',
          code: 'NO_TRACK_STOCK',
        });
      }

      const before = p.stock;
      const after = before + qty;

      // 🔧 FIX 3: usar recordAdjustment (valida stock negativo y denormaliza)
      try {
        await StockMovement.recordAdjustment({
          company: req.company._id,
          product: p,
          quantity: qty, // puede ser negativo, recordAdjustment lo maneja
          before,
          unitCost: p.avgCost || p.unitCost || 0,
          reason: value.reason || (qty >= 0 ? 'Ajuste positivo' : 'Ajuste negativo'),
          warehouse: value.warehouse || p.location || 'MATRIZ',
          userId: req.user._id,
        });
      } catch (movErr) {
        return res.status(400).json({
          message: movErr.message,
          code: 'ADJUSTMENT_ERROR',
        });
      }

      p.stock = after;
      p.updatedBy = req.user._id;
      await p.save();

      log('info', `Ajuste de stock: ${p.code} ${before} → ${after} (${qty >= 0 ? '+' : ''}${qty})`);
      res.json(p);
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/transfer — Transferir entre bodegas
// ═══════════════════════════════════════════════════
// 🔧 FIX 21: nuevo endpoint
router.post(
  '/:id/transfer',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Transferir stock'),
  async (req, res, next) => {
    try {
      const { error, value } = transferSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      if (value.fromWarehouse === value.toWarehouse) {
        return res.status(400).json({
          message: 'La bodega de origen y destino deben ser diferentes',
          code: 'SAME_WAREHOUSE',
        });
      }

      const p = await Product.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!p) return res.status(404).json({ message: 'Producto no encontrado' });
      if (!p.trackStock) {
        return res.status(400).json({ message: 'Este producto no controla stock' });
      }

      // Verificar stock en bodega origen
      const fromWarehouse = p.warehouseStocks?.find(
        (w) => w.warehouse === value.fromWarehouse
      );
      const availableInOrigin = fromWarehouse?.stock || 0;
      if (availableInOrigin < value.quantity - 0.0001) {
        return res.status(400).json({
          message: `Stock insuficiente en "${value.fromWarehouse}": disponible ${availableInOrigin}, requiere ${value.quantity}`,
          code: 'INSUFFICIENT_WAREHOUSE_STOCK',
        });
      }

      // Decrementar origen, incrementar destino
      const beforeTotal = p.stock;

      // Buscar o crear entrada en warehouseStocks
      const idxFrom = p.warehouseStocks.findIndex((w) => w.warehouse === value.fromWarehouse);
      const idxTo = p.warehouseStocks.findIndex((w) => w.warehouse === value.toWarehouse);

      if (idxFrom >= 0) p.warehouseStocks[idxFrom].stock -= value.quantity;
      if (idxTo >= 0) {
        p.warehouseStocks[idxTo].stock += value.quantity;
      } else {
        p.warehouseStocks.push({ warehouse: value.toWarehouse, stock: value.quantity });
      }

      p.updatedBy = req.user._id;
      await p.save();

      // Registrar movimiento de transferencia (salida de origen)
      await StockMovement.create({
        company: req.company._id,
        product: p._id,
        productCode: p.code,
        productName: p.name,
        productUnit: p.unit,
        unit: p.unit,
        type: 'transfer',
        quantity: value.quantity,
        before: beforeTotal,
        after: beforeTotal, // el stock total no cambia
        delta: 0,
        unitCost: p.avgCost || p.unitCost || 0,
        totalCost: Number((value.quantity * (p.avgCost || 0)).toFixed(2)),
        reason: value.reason || `Transferencia ${value.fromWarehouse} → ${value.toWarehouse}`,
        reference: { kind: 'transfer', label: `TRF-${value.fromWarehouse}-${value.toWarehouse}` },
        warehouse: value.fromWarehouse,
        transferTo: { warehouse: value.toWarehouse },
        createdBy: req.user._id,
      });

      log('info', `Transferencia: ${p.code} ${value.quantity} ${p.unit} de ${value.fromWarehouse} a ${value.toWarehouse}`);
      res.json(p);
    } catch (error) { next(error); }
  }
);

module.exports = router;