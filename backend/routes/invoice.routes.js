const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const Contact = require('../models/Contact');
const stockService = require('../services/stock.service');
const accounting = require('../services/accounting.service');
const { limitsForPlan, isUnlimited, startOfCurrentMonth } = require('../config/plans');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [invoice.routes] ${msg}`);
};
const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limit ──────────────────────────────────────
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiadas creaciones de facturas. Espera 1 hora.', code: 'RATE_LIMIT_CREATE' },
});

// ─── Middlewares ────────────────────────────────────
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

router.use(protect);
router.use(requireCompany);

// ─── Schemas Joi ────────────────────────────────────
// 🔧 FIX 11: SIN sriStatus, claveAcceso, numeroAutorizacion, xmlFirmado, status
//            Esos campos SOLO se modifican desde los endpoints de emisión SRI.
const itemSchema = Joi.object({
  product: Joi.string().allow(null, '').optional(),
  productCode: Joi.string().allow('').max(50).optional(),
  description: Joi.string().min(1).max(300).required(),
  unit: Joi.string().allow('').max(20).optional(),
  quantity: Joi.number().min(0.0001).required(),
  unitPrice: Joi.number().min(0).required(),
  discount: Joi.number().min(0).default(0),
  taxRate: Joi.number().min(0).max(100).default(15),
  // Campos opcionales que envía el editor de líneas (no se persisten en la
  // factura; se aceptan por compatibilidad con clientes existentes).
  weight: Joi.number().min(0).optional(),
  lotNumber: Joi.string().allow('').max(50).optional(),
  expiryDate: Joi.date().allow(null, '').optional(),
});

const createSchema = Joi.object({
  type: Joi.string().valid('purchase', 'sale').required(),
  number: Joi.string().allow('').max(30).optional(),
  date: Joi.date().required(),
  dueDate: Joi.date().allow(null).optional(),
  contact: Joi.string().required(),
  items: Joi.array().items(itemSchema).min(1).max(200).required(),
  paymentMethod: Joi.string().valid('cash', 'transfer', 'card', 'credit', 'check', 'other').optional(),
  paymentTerms: Joi.number().min(0).max(365).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
  tags: Joi.array().items(Joi.string().max(50)).optional(),
  deliveryDate: Joi.date().optional(),
  shippingAddress: Joi.string().allow('').max(500).optional(),
  codSustento: Joi.string().valid('01','02','03','04','05','06','07','08','09','10','11','12','13').optional(),
  tipoComprobante: Joi.string().valid('01','02','03','04','05','06','07','08','09','10','11','12','13').optional(),
  manualInvoiceNumber: Joi.string().allow('').max(50).optional(),
  numeroAutorizacion: Joi.string().allow('').max(60).optional(),
});

const updateSchema = Joi.object({
  date: Joi.date().optional(),
  dueDate: Joi.date().allow(null).optional(),
  items: Joi.array().items(itemSchema).min(1).max(200).optional(),
  paymentMethod: Joi.string().valid('cash', 'transfer', 'card', 'credit', 'check', 'other').optional(),
  paymentTerms: Joi.number().min(0).max(365).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
  tags: Joi.array().items(Joi.string().max(50)).optional(),
  deliveryDate: Joi.date().optional(),
  shippingAddress: Joi.string().allow('').max(500).optional(),
  codSustento: Joi.string().valid('01','02','03','04','05','06','07','08','09','10','11','12','13').optional(),
  tipoComprobante: Joi.string().valid('01','02','03','04','05','06','07','08','09','10','11','12','13').optional(),
  manualInvoiceNumber: Joi.string().allow('').max(50).optional(),
  numeroAutorizacion: Joi.string().allow('').max(60).optional(),
}).min(1);

const paymentSchema = Joi.object({
  amount: Joi.number().min(0.01).required(),
  method: Joi.string().valid('cash', 'transfer', 'card', 'credit', 'check', 'other').default('cash'),
  reference: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(500).optional(),
  date: Joi.date().optional(),
});

// ─── Helpers ────────────────────────────────────────
// Normaliza números de autorización/clave de acceso (solo dígitos, máx. 49).
const cleanDigits = (value, max = 49) =>
  String(value || '').replace(/\D/g, '').slice(0, max);

// Cálculo de totales (defensa en profundidad; el modelo también recalcula)
const calculateTotals = (items) => {
  let subtotal = 0, discountTotal = 0, taxTotal = 0;
  items.forEach((it) => {
    const line = Number(it.quantity) * Number(it.unitPrice);
    const disc = Number(it.discount || 0);
    subtotal += line;
    discountTotal += disc;
    taxTotal += (line - disc) * (Number(it.taxRate || 0) / 100);
  });
  return {
    subtotal: Number(subtotal.toFixed(2)),
    discountTotal: Number(discountTotal.toFixed(2)),
    taxTotal: Number(taxTotal.toFixed(2)),
    total: Number((subtotal - discountTotal + taxTotal).toFixed(2)),
  };
};

const validateItemsCoherence = (items) => {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const line = Number(it.quantity) * Number(it.unitPrice);
    if ((it.discount || 0) > line + 0.01) {
      throw new Error(
        `Descuento ($${it.discount}) en "${it.description}" excede el valor de la línea ($${line.toFixed(2)})`
      );
    }
  }
};

// 🔧 FIX 1: usar Sequence.nextFor() + format()
const generateInvoiceNumber = async (company, type, userId = null) => {
  // El número de factura es único por empresa sin distinguir venta/compra.
  // Usar una sola secuencia evita que ventas y compras generen el mismo número
  // (p. ej. ambas empezando en 001-001-000000001) y colisionen en el índice único.
  // Además saltamos números ya ocupados por datos históricos o migraciones.
  for (let intento = 0; intento < 10000; intento += 1) {
    const seq = await Sequence.nextFor(company, 'FACTURA', { userId });
    const number = seq.format();
    const exists = await Invoice.exists({ company: company._id, number });
    if (!exists) return number;
  }
  throw new Error('No se pudo generar un número de factura único');
};

// 🔧 FIX 8: validar contacto
const validateContact = async (contactId, type, companyId) => {
  if (!mongoose.Types.ObjectId.isValid(contactId)) {
    throw new Error('ID de contacto inválido');
  }
  const contact = await Contact.findOne({
    _id: contactId,
    company: companyId,
    deletedAt: null,
  });
  if (!contact) throw new Error('Contacto no encontrado');
  if (contact.active === false) throw new Error('El contacto está desactivado');
  if (type === 'sale' && !['client', 'both'].includes(contact.type)) {
    throw new Error(`El contacto "${contact.name}" no es un cliente válido para una venta`);
  }
  if (type === 'purchase' && !['supplier', 'both'].includes(contact.type)) {
    throw new Error(`El contacto "${contact.name}" no es un proveedor válido para una compra`);
  }
  return contact;
};

// Genera un código de producto único y válido para líneas libres.
const generateAutoProductCode = () =>
  `AUTO-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

// Procesar items: garantiza que CADA línea quede respaldada por un producto
// inventariable. Si viene `product` se valida; si viene `productCode` se
// busca; y si la línea es libre se crea automáticamente un producto con
// control de stock para que compras y ventas muevan inventario.
const processItems = async (
  items,
  companyId,
  { type, autoCreate = true, createdProductIds = null, userId = null } = {}
) => {
  const processed = [];
  for (const item of items) {
    let productId = item.product || null;
    let productCode = (item.productCode || '').trim();
    let prodDoc = null;

    if (productId) {
      if (!mongoose.Types.ObjectId.isValid(productId)) {
        throw new Error(`ID de producto inválido: ${productId}`);
      }
      prodDoc = await Product.findOne({
        _id: productId,
        company: companyId,
        deletedAt: null,
      });
      if (!prodDoc) throw new Error(`Producto no encontrado: ${productId}`);
      if (!productCode) productCode = prodDoc.code;
    } else {
      if (productCode) {
        prodDoc = await Product.findOne({
          company: companyId,
          code: productCode,
          deletedAt: null,
        });
      }
      if (!prodDoc && autoCreate) {
        const code = productCode || generateAutoProductCode();
        const unitPrice = Number(item.unitPrice) || 0;
        // En ventas, una línea libre sin stock previo se auto-crea con stock
        // inicial igual a la cantidad vendida para poder registrar la salida
        // (la venta deja el producto en 0 y con su movimiento auditado).
        const initialStock =
          type === 'sale' ? Math.max(0, Number(item.quantity) || 0) : 0;
        const warehouse = stockService.DEFAULT_WAREHOUSE;
        const createData = {
          company: companyId,
          code,
          name: String(item.description || 'Producto').trim().slice(0, 200),
          price: unitPrice,
          unitCost: type === 'purchase' ? unitPrice : 0,
          avgCost: type === 'purchase' ? unitPrice : 0,
          taxRate: Number.isFinite(Number(item.taxRate)) ? Number(item.taxRate) : 15,
          unit: item.unit || 'Unidad',
          type: 'product',
          trackStock: true,
          stock: initialStock,
          warehouseStocks:
            initialStock > 0 ? [{ warehouse, stock: initialStock }] : [],
        };
        if (userId) createData.createdBy = userId;
        prodDoc = await Product.create(createData);
        if (Array.isArray(createdProductIds)) createdProductIds.push(prodDoc._id);
        if (initialStock > 0) {
          await StockMovement.create({
            company: companyId,
            product: prodDoc._id,
            productCode: prodDoc.code,
            productName: prodDoc.name,
            productUnit: prodDoc.unit,
            unit: prodDoc.unit,
            type: 'initial',
            quantity: initialStock,
            before: 0,
            after: initialStock,
            delta: initialStock,
            unitCost: 0,
            reason: 'Stock inicial (producto auto-creado desde factura de venta)',
            reference: {
              kind: 'initial',
              id: prodDoc._id,
              label: prodDoc.code,
              date: prodDoc.createdAt,
            },
            warehouse,
            createdBy: userId || undefined,
          });
        }
        log('info', `Producto auto-creado desde factura (${type}): ${prodDoc.code} - ${prodDoc.name}`);
      }
      productId = prodDoc?._id || null;
      if (prodDoc && !productCode) productCode = prodDoc.code;
    }

    processed.push({
      product: productId || undefined,
      productCode: productCode || undefined,
      description: item.description,
      unit: item.unit || prodDoc?.unit || 'Unidad',
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      discount: Number(item.discount) || 0,
      taxRate: Number(item.taxRate),
    });
  }
  return processed;
};

// Limpia productos auto-creados si la factura no llegó a guardarse.
const cleanupCreatedProducts = async (ids, companyId) => {
  if (!Array.isArray(ids) || ids.length === 0) return;
  await StockMovement.deleteMany({
    company: companyId,
    product: { $in: ids },
  }).catch(() => {});
  await Product.deleteMany({
    _id: { $in: ids },
    company: companyId,
  }).catch(() => {});
};

// Referencia común para movimientos de una factura
const invoiceReference = (invoice, isSale) => ({
  kind: isSale ? 'invoice_sale' : 'invoice_purchase',
  id: invoice._id,
  label: invoice.number,
  date: invoice.date,
});

// Construye las operaciones de stock a partir de los items (agrupados por producto)
const buildInvoiceStockOps = ({ invoice, items, userId, sign = 1 }) => {
  const isSale = invoice.type === 'sale';
  const refBase = invoiceReference(invoice, isSale);
  const aggregated = stockService.aggregateItemsByProduct(items);

  return aggregated.map((entry) => {
    const signedDelta = (isSale ? -entry.quantity : entry.quantity) * sign;
    const unitCost = Number(entry.weightedUnitCost) || 0;
    const action = isSale ? 'Venta' : 'Compra';
    return {
      companyId: invoice.company,
      productId: entry.productId,
      delta: signedDelta,
      type: signedDelta > 0 ? 'in' : 'out',
      warehouse: stockService.DEFAULT_WAREHOUSE,
      unitCost,
      updateAvgCost: !isSale && sign > 0 && signedDelta > 0,
      reason:
        sign > 0
          ? `${action} ${invoice.number}`
          : `Reversión ${isSale ? 'venta' : 'compra'} ${invoice.number}`,
      reference: refBase,
      userId,
      stats: {
        kind: isSale ? 'sale' : 'purchase',
        quantity: entry.quantity,
        amount: entry.quantity * unitCost,
        sign: sign > 0 ? 1 : -1,
      },
    };
  });
};

// Aplica stock de una factura (atómico por producto con rollback global)
const applyStock = async ({ invoice, items, userId }) => {
  const ops = buildInvoiceStockOps({ invoice, items, userId, sign: 1 });
  if (!ops.length) return [];
  return stockService.applyStockChanges(ops, { skipUntracked: true });
};

// Reversa stock de una factura (para cancelar o eliminar)
const reverseStock = async ({ invoice, items, userId }) => {
  const ops = buildInvoiceStockOps({ invoice, items, userId, sign: -1 });
  if (!ops.length) return [];
  return stockService.applyStockChanges(ops, { skipUntracked: true });
};

// Aplicar delta entre 2 versiones de items (para PUT)
const applyStockDelta = async ({ invoice, oldItems, newItems, userId }) => {
  const isSale = invoice.type === 'sale';
  const refBase = invoiceReference(invoice, isSale);

  const aggregateRaw = (items) => {
    const map = new Map();
    (items || []).forEach((it) => {
      const pid = it.product?._id || it.product;
      if (!pid) return;
      const key = String(pid);
      if (!mongoose.Types.ObjectId.isValid(key)) return;
      const q = Number(it.quantity) || 0;
      const amount = q * (Number(it.unitPrice) || 0);
      const cur = map.get(key) || { quantity: 0, totalAmount: 0 };
      cur.quantity += q;
      cur.totalAmount += amount;
      map.set(key, cur);
    });
    return map;
  };

  const oldMap = aggregateRaw(oldItems);
  const newMap = aggregateRaw(newItems);
  const allKeys = new Set([...oldMap.keys(), ...newMap.keys()]);
  const ops = [];

  for (const key of allKeys) {
    const oldEntry = oldMap.get(key);
    const newEntry = newMap.get(key);
    const oldQty = oldEntry?.quantity || 0;
    const newQty = newEntry?.quantity || 0;
    const diff = Number((newQty - oldQty).toFixed(4));
    if (Math.abs(diff) < 0.0001) continue;

    const signedDelta = isSale ? -diff : diff;
    const priceEntry =
      newEntry && newEntry.quantity > 0 ? newEntry : oldEntry;
    const unitCost = priceEntry
      ? Number((priceEntry.totalAmount / priceEntry.quantity).toFixed(4))
      : 0;

    ops.push({
      companyId: invoice.company,
      productId: key,
      delta: signedDelta,
      type: signedDelta > 0 ? 'in' : 'out',
      warehouse: stockService.DEFAULT_WAREHOUSE,
      unitCost,
      updateAvgCost: !isSale && signedDelta > 0,
      reason: `Ajuste ${isSale ? 'venta' : 'compra'} ${invoice.number}`,
      reference: refBase,
      userId,
      stats: {
        kind: isSale ? 'sale' : 'purchase',
        quantity: Math.abs(diff),
        amount: Math.abs(diff) * unitCost,
        sign: diff > 0 ? 1 : -1,
      },
    });
  }

  if (!ops.length) return [];
  return stockService.applyStockChanges(ops, { skipUntracked: true });
};

// ═══════════════════════════════════════════════════
// POST / — Crear factura
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  createLimiter,
  audit('Crear factura'),
  async (req, res, next) => {
    const createdProductIds = [];
    let invoicePersisted = false;
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      validateItemsCoherence(value.items);

      // Límite mensual de facturas de venta según el plan de la empresa.
      if (value.type === 'sale') {
        const invoiceLimit = req.company.planLimits?.invoicesPerMonth
          ?? limitsForPlan(req.company.plan).invoicesPerMonth;
        if (invoiceLimit === 0) {
          return res.status(403).json({
            message: 'El plan de esta empresa no está activo. Activa un plan Pro o Business para emitir facturas de venta.',
            code: 'PLAN_REQUIRED',
          });
        }
        if (!isUnlimited(invoiceLimit)) {
          const monthStart = startOfCurrentMonth();
          const used = await Invoice.countDocuments({
            company: req.company._id,
            type: 'sale',
            deletedAt: null,
            createdAt: { $gte: monthStart },
          });
          if (used >= invoiceLimit) {
            return res.status(403).json({
              message: `Alcanzaste el límite de ${invoiceLimit} factura(s) de venta este mes según tu plan. Mejora tu plan para seguir emitiendo.`,
              code: 'PLAN_LIMIT_INVOICES',
              limit: invoiceLimit,
              usage: used,
              plan: req.company.plan,
            });
          }
        }
      }

      // 🔧 FIX 8: validar contacto
      const contact = await validateContact(value.contact, value.type, req.company._id);

      // 🔧 FIX 15: validar fechas
      if (value.dueDate && new Date(value.dueDate) < new Date(value.date)) {
        return res.status(400).json({
          message: 'La fecha de vencimiento no puede ser anterior a la fecha de emisión',
        });
      }

      // Procesar items (auto-crear productos inventariables para líneas libres)
      const processedItems = await processItems(value.items, req.company._id, {
        type: value.type,
        createdProductIds,
        userId: req.user._id,
      });

      // Calcular totales
      const totals = calculateTotals(processedItems);

      // Número
      let number = (value.number || '').trim();
      if (!number) {
        number = await generateInvoiceNumber(req.company, value.type, req.user._id);
      } else {
        const dup = await Invoice.findOne({ company: req.company._id, number });
        if (dup) {
          await cleanupCreatedProducts(createdProductIds, req.company._id);
          return res.status(400).json({
            message: `Ya existe una factura con el número ${number}`,
            code: 'DUPLICATE_NUMBER',
          });
        }
      }

      // Snapshots
      const buyerSnapshot = {
        name: contact.name,
        tradeName: contact.tradeName,
        taxId: contact.taxId,
        taxType: contact.taxType,
        email: contact.email,
        address: contact.address,
        phone: contact.phone,
      };
      const companySnapshot = {
        ruc: req.company.ruc,
        razonSocial: req.company.razonSocial,
        nombreComercial: req.company.nombreComercial,
        dirMatriz: req.company.dirMatriz,
        establecimiento: req.company.establecimiento,
        puntoEmision: req.company.puntoEmision,
        obligadoContabilidad: req.company.obligadoContabilidad,
        regimen: req.company.regimen,
      };

      const isPurchase = value.type === 'purchase';
      const manualInvoiceNumber = isPurchase
        ? String(value.manualInvoiceNumber || '').trim().slice(0, 50)
        : '';
      const numeroAutorizacion = isPurchase
        ? cleanDigits(value.numeroAutorizacion)
        : '';

      // 🔧 FIX 3: whitelist explícita (NO spread de req.body)
      const invoice = await Invoice.create({
        company: req.company._id,
        type: value.type,
        number,
        ...(manualInvoiceNumber ? { manualInvoiceNumber } : {}),
        ...(numeroAutorizacion
          ? {
              numeroAutorizacion,
              ...(numeroAutorizacion.length === 49
                ? { claveAcceso: numeroAutorizacion }
                : {}),
            }
          : {}),
        date: value.date,
        dueDate: value.dueDate,
        contact: value.contact,
        items: processedItems,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxTotal: totals.taxTotal,
        total: totals.total,
        paymentMethod: value.paymentMethod || 'cash',
        paymentTerms: value.paymentTerms || 0,
        notes: value.notes,
        internalNotes: value.internalNotes,
        tags: value.tags,
        deliveryDate: value.deliveryDate,
        shippingAddress: value.shippingAddress,
        codSustento: value.codSustento || '01',
        tipoComprobante: value.tipoComprobante || '01',
        buyerSnapshot,
        companySnapshot,
        sriStatus: 'pending',
        status: 'draft',
        createdBy: req.user._id,
      });
      invoicePersisted = true;

      // Aplicar stock (atómico con rollback si falla alguna línea)
      try {
        await applyStock({
          invoice,
          items: processedItems,
          userId: req.user._id,
        });
      } catch (stockErr) {
        await invoice.deleteOne().catch(() => {});
        await cleanupCreatedProducts(createdProductIds, req.company._id);
        const code = stockErr.code === 'INSUFFICIENT_STOCK' ? 'STOCK_ERROR' : (stockErr.code || 'STOCK_ERROR');
        return res.status(400).json({ message: stockErr.message, code });
      }

      // Asiento contable automático
      let accountingWarning = null;
      try {
        if (value.type === 'sale' && accounting.createSaleEntry) {
          await accounting.createSaleEntry(invoice, req.company._id, req.user._id);
        } else if (value.type === 'purchase' && accounting.createPurchaseEntry) {
          await accounting.createPurchaseEntry(invoice, req.company._id, req.user._id);
        }
      } catch (e) {
        accountingWarning = e.message;
        log('warn', `Asiento automático omitido para ${invoice.number}: ${e.message}`);
      }

      const populated = await Invoice.findById(invoice._id).populate(
        'contact',
        'name tradeName taxId taxType'
      );
      const responseBody = populated.toJSON ? populated.toJSON() : populated;
      if (accountingWarning) responseBody.accountingWarning = accountingWarning;

      log('info', `Factura creada: ${number} (${value.type}) · $${totals.total}`);
      res.status(201).json(responseBody);
    } catch (error) {
      if (!invoicePersisted) {
        await cleanupCreatedProducts(createdProductIds, req.company._id);
      }
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe una factura con ese número' });
      }
      if (
        error.message?.includes('no encontrado') ||
        error.message?.includes('no es un') ||
        error.message?.includes('desactivado') ||
        error.message?.includes('excede') ||
        error.message?.includes('inválido')
      ) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// GET / — Listar con filtros
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const {
      type, status, sriStatus, from, to, contact,
      includeDeleted, page = 1, limit = 20,
    } = req.query;

    const filter = { company: req.company._id };
    // 🔧 FIX 9: excluir eliminados por defecto
    if (includeDeleted !== 'true') filter.deletedAt = null;
    if (type) filter.type = type;
    if (status) filter.status = status;
    if (sriStatus) filter.sriStatus = sriStatus;
    if (contact) filter.contact = contact;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) {
        const rawTo = String(to).trim();
        const d = new Date(rawTo);
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawTo)) d.setUTCHours(23, 59, 59, 999);
        filter.date.$lte = d;
      }
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));

    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .populate('contact', 'name tradeName taxId type')
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      Invoice.countDocuments(filter),
    ]);

    res.json({
      data: invoices,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener una factura
// ═══════════════════════════════════════════════════
router.get('/:id', validateId(), async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).populate('contact');
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json(inv);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar (solo borradores)
// ═══════════════════════════════════════════════════
router.put(
  '/:id',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Actualizar factura'),
  async (req, res, next) => {
    try {
      const inv = await Invoice.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

      // 🔧 FIX 4 + 5: bloquear edición según estado
      if (inv.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede editar una factura autorizada. Crea una nota de crédito.',
          code: 'INVOICE_AUTHORIZED',
        });
      }
      if (inv.sriStatus === 'sent') {
        return res.status(400).json({
          message: 'No se puede editar una factura enviada al SRI. Espera la respuesta.',
          code: 'INVOICE_SENT',
        });
      }
      if (inv.status === 'cancelled') {
        return res.status(400).json({
          message: 'No se puede editar una factura cancelada',
          code: 'INVOICE_CANCELLED',
        });
      }

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // 🔧 FIX 12: en compras, bloquear cambio de items (avgCost complejo de recalcular)
      if (value.items && inv.type === 'purchase') {
        return res.status(400).json({
          message: 'No se pueden modificar los ítems de una compra. Elimínala y créala de nuevo.',
          code: 'PURCHASE_ITEMS_LOCKED',
        });
      }

      // Validar items si vienen
      let processedItems = null;
      if (value.items) {
        validateItemsCoherence(value.items);
        // En actualizaciones no se auto-crean productos por líneas libres
        // (preserva facturas legacy); los productos nuevos se eligen por ID.
        processedItems = await processItems(value.items, req.company._id, {
          type: inv.type,
          autoCreate: false,
        });
      }

      // Validar fechas
      const newDate = value.date || inv.date;
      const newDueDate = value.dueDate !== undefined ? value.dueDate : inv.dueDate;
      if (newDueDate && new Date(newDueDate) < new Date(newDate)) {
        return res.status(400).json({
          message: 'La fecha de vencimiento no puede ser anterior a la fecha de emisión',
        });
      }

      // Whitelist
      const allowedFields = [
        'date', 'dueDate', 'paymentMethod', 'paymentTerms',
        'notes', 'internalNotes', 'tags', 'deliveryDate', 'shippingAddress',
        'codSustento', 'tipoComprobante',
      ];
      allowedFields.forEach((f) => {
        if (value[f] !== undefined) inv[f] = value[f];
      });

      // Campos manuales de compra: número de factura del proveedor y
      // número de autorización del SRI.
      if (inv.type === 'purchase') {
        if (value.manualInvoiceNumber !== undefined) {
          inv.manualInvoiceNumber = String(value.manualInvoiceNumber || '')
            .trim()
            .slice(0, 50);
        }
        if (value.numeroAutorizacion !== undefined) {
          const oldAuth = cleanDigits(inv.numeroAutorizacion);
          const numero = cleanDigits(value.numeroAutorizacion);
          inv.numeroAutorizacion = numero;
          if (numero.length === 49) {
            inv.claveAcceso = numero;
          } else if (!numero && inv.claveAcceso && inv.claveAcceso === oldAuth) {
            inv.claveAcceso = undefined;
          }
        }
      }

      if (processedItems) {
        const oldItems = inv.items.map((it) => ({
          product: it.product,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
        }));

        // Aplicar delta de stock ANTES de guardar la factura.
        // Si el stock falla, la factura no queda modificada; si el save falla,
        // se revierte el movimiento de stock aplicado.
        let appliedDelta = [];
        try {
          appliedDelta = await applyStockDelta({
            invoice: inv,
            oldItems,
            newItems: processedItems,
            userId: req.user._id,
          });
        } catch (stockErr) {
          const code = stockErr.code === 'INSUFFICIENT_STOCK' ? 'STOCK_ERROR' : (stockErr.code || 'STOCK_ERROR');
          return res.status(400).json({ message: stockErr.message, code });
        }

        inv.items = processedItems;

        // Recalcular totales
        const totals = calculateTotals(processedItems);
        inv.subtotal = totals.subtotal;
        inv.discountTotal = totals.discountTotal;
        inv.taxTotal = totals.taxTotal;
        inv.total = totals.total;
        inv.updatedBy = req.user._id;

        try {
          await inv.save();
        } catch (saveErr) {
          await stockService.revertAppliedStock(appliedDelta);
          throw saveErr;
        }
      } else {
        // Sin cambios de items: recalcular totales (por si acaso)
        const totals = calculateTotals(inv.items);
        inv.subtotal = totals.subtotal;
        inv.discountTotal = totals.discountTotal;
        inv.taxTotal = totals.taxTotal;
        inv.total = totals.total;
        inv.updatedBy = req.user._id;
        await inv.save();
      }

      // Sincronizar asiento contable automático si cambió el valor, fecha o
      // método de pago. Un fallo contable no revierte la factura ni el stock:
      // se expone `accountingWarning` igual que en la creación.
      let accountingWarning = null;
      try {
        await accounting.syncEntryForInvoice(inv, req.company._id, req.user._id);
      } catch (accErr) {
        accountingWarning = accErr.message;
        log('warn', `Asiento contable no sincronizado para ${inv.number}: ${accErr.message}`);
      }

      const populated = await Invoice.findById(inv._id).populate('contact');
      const responseBody = populated.toJSON ? populated.toJSON() : populated;
      if (accountingWarning) responseBody.accountingWarning = accountingWarning;

      log('info', `Factura actualizada: ${inv.number}`);
      res.json(responseBody);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe una factura con ese número' });
      }
      if (
        error.message?.includes('no encontrado') ||
        error.message?.includes('excede') ||
        error.message?.includes('insuficiente') ||
        error.message?.includes('inválido')
      ) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/payments — Registrar pago
// ═══════════════════════════════════════════════════
// 🔧 FIX 19: endpoint de pagos parciales
router.post(
  '/:id/payments',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Registrar pago'),
  async (req, res, next) => {
    try {
      const inv = await Invoice.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
      if (inv.status === 'cancelled') {
        return res.status(400).json({ message: 'No se puede registrar pago en factura cancelada' });
      }

      const { error, value } = paymentSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      const pending = inv.pendingAmount ? inv.pendingAmount() : Math.max(0, inv.total - inv.paidAmount);
      if (pending <= 0) {
        return res.status(400).json({
          message: 'Esta factura ya está pagada en su totalidad',
          code: 'ALREADY_PAID',
        });
      }
      if (value.amount > pending + 0.01) {
        return res.status(400).json({
          message: `El monto ($${value.amount}) excede lo pendiente ($${pending.toFixed(2)})`,
          code: 'PAYMENT_EXCEEDS_PENDING',
        });
      }

      // Usar addPayment del modelo si existe
      if (typeof inv.addPayment === 'function') {
        try {
          inv.addPayment(value.amount, value.method, value.reference, req.user._id, {
            date: value.date,
            notes: value.notes,
            method: value.method,
            reference: value.reference,
          });
        } catch (err) {
          return res.status(400).json({ message: err.message });
        }
      } else {
        // Fallback si el modelo viejo no tiene addPayment
        inv.paymentHistory = inv.paymentHistory || [];
        inv.paymentHistory.push({
          date: value.date || new Date(),
          amount: value.amount,
          method: value.method,
          reference: value.reference,
          notes: value.notes,
          registeredBy: req.user._id,
        });
        inv.paidAmount = Number((inv.paidAmount + value.amount).toFixed(2));
      }

      inv.updatedBy = req.user._id;
      await inv.save();

      log('info', `Pago registrado en ${inv.number}: $${value.amount}`);
      res.json({
        message: 'Pago registrado',
        invoice: {
          _id: inv._id,
          number: inv.number,
          paidAmount: inv.paidAmount,
          pendingAmount: typeof inv.pendingAmount === 'function'
            ? inv.pendingAmount()
            : Math.max(0, inv.total - inv.paidAmount),
          status: inv.status,
        },
      });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/cancel — Cancelar factura (soft delete)
// ═══════════════════════════════════════════════════
router.post(
  '/:id/cancel',
  validateId(),
  requireCompanyRole('admin'),
  audit('Cancelar factura'),
  async (req, res, next) => {
    try {
      const inv = await Invoice.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

      // Verificar con el método del modelo si existe
      if (typeof inv.canBeCancelled === 'function') {
        const check = inv.canBeCancelled();
        if (!check.canCancel) {
          return res.status(400).json({ message: check.reason, code: 'CANNOT_CANCEL' });
        }
      } else if (inv.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede cancelar una factura autorizada. Usa una nota de crédito.',
          code: 'INVOICE_AUTHORIZED',
        });
      }

      // Reversar stock (idempotente)
      let appliedReversal = [];
      if (!inv.stockReversed) {
        try {
          appliedReversal = await reverseStock({
            invoice: inv,
            items: inv.items,
            userId: req.user._id,
          });
        } catch (stockErr) {
          return res.status(400).json({
            message: stockErr.message,
            code: stockErr.code || 'STOCK_ERROR',
          });
        }
      }

      // Reversar asiento contable
      try {
        await accounting.reverseEntryForInvoice(
          inv,
          req.company._id,
          req.user._id,
          'Factura cancelada'
        );
      } catch (accErr) {
        await stockService.revertAppliedStock(appliedReversal);
        log('error', `Error reversando asiento de ${inv.number}: ${accErr.message}`);
        return res.status(500).json({
          message: 'No se pudo reversar el asiento contable de la factura',
          code: 'ACCOUNTING_ERROR',
        });
      }

      inv.status = 'cancelled';
      inv.deletedAt = new Date();
      inv.deletedBy = req.user._id;
      inv.updatedBy = req.user._id;
      inv.stockReversed = true;
      inv.stockReversedAt = new Date();
      try {
        await inv.save();
      } catch (saveErr) {
        await stockService.revertAppliedStock(appliedReversal);
        throw saveErr;
      }

      log('warn', `Factura cancelada: ${inv.number}`);
      res.json({ message: 'Factura cancelada', invoiceId: inv._id });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Eliminar factura (solo NO autorizadas)
// ═══════════════════════════════════════════════════
router.delete(
  '/:id',
  validateId(),
  requireCompanyRole('admin'),
  audit('Eliminar factura'),
  async (req, res, next) => {
    try {
      const inv = await Invoice.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

      // 🔧 FIX 6: no permitir eliminar autorizadas/enviadas
      if (inv.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede eliminar una factura autorizada por el SRI. Usa una nota de crédito.',
          code: 'INVOICE_AUTHORIZED',
        });
      }
      if (inv.sriStatus === 'sent') {
        return res.status(400).json({
          message: 'No se puede eliminar una factura enviada al SRI. Espera la respuesta.',
          code: 'INVOICE_SENT',
        });
      }

      // Reversar stock (idempotente)
      let appliedReversal = [];
      if (!inv.stockReversed) {
        try {
          appliedReversal = await reverseStock({
            invoice: inv,
            items: inv.items,
            userId: req.user._id,
          });
        } catch (stockErr) {
          return res.status(400).json({
            message: stockErr.message,
            code: stockErr.code || 'STOCK_ERROR',
          });
        }
      }

      // Reversar asiento contable
      try {
        await accounting.reverseEntryForInvoice(
          inv,
          req.company._id,
          req.user._id,
          'Factura eliminada'
        );
      } catch (accErr) {
        await stockService.revertAppliedStock(appliedReversal);
        log('error', `Error reversando asiento de ${inv.number}: ${accErr.message}`);
        return res.status(500).json({
          message: 'No se pudo reversar el asiento contable de la factura',
          code: 'ACCOUNTING_ERROR',
        });
      }

      if ((inv.paymentHistory || []).length > 0) {
        log(
          'warn',
          `Eliminando factura con ${inv.paymentHistory.length} pagos registrados: ${inv.number}`
        );
      }

      // Persistir la marca de reversión antes de borrar (idempotencia si falla el delete)
      inv.stockReversed = true;
      inv.stockReversedAt = new Date();
      inv.updatedBy = req.user._id;
      try {
        await inv.save();
      } catch (saveErr) {
        await stockService.revertAppliedStock(appliedReversal);
        throw saveErr;
      }

      await inv.deleteOne();
      log('warn', `Factura eliminada: ${inv.number}`);
      res.json({ message: 'Factura eliminada y stock revertido' });
    } catch (error) { next(error); }
  }
);

module.exports = router;