const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

router.use(protect);
router.use(requireCompany);

const itemSchema = Joi.object({
  product: Joi.string().allow(null, '').optional(),
  productCode: Joi.string().allow('').optional(),
  description: Joi.string().required(),
  unit: Joi.string().allow('').optional(),
  quantity: Joi.number().min(0.0001).required(),
  unitPrice: Joi.number().min(0).required(),
  discount: Joi.number().min(0).default(0),
  taxRate: Joi.number().min(0).default(15),
});

const invoiceSchema = Joi.object({
  type: Joi.string().valid('purchase', 'sale').required(),
  number: Joi.string().allow('').max(30).optional(),
  date: Joi.date().required(),
  dueDate: Joi.date().allow(null).optional(),
  contact: Joi.string().required(),
  items: Joi.array().items(itemSchema).min(1).required(),
  paymentMethod: Joi.string().valid('cash', 'transfer', 'card', 'credit', 'check', 'other').optional(),
  paymentTerms: Joi.number().min(0).optional(),
  paidAmount: Joi.number().min(0).optional(),
  notes: Joi.string().allow('').optional(),
  status: Joi.string().valid('draft', 'sent', 'paid', 'overdue', 'cancelled', 'authorized', 'returned').optional(),
  claveAcceso: Joi.string().optional(),
  numeroAutorizacion: Joi.string().optional(),
  xmlFirmado: Joi.string().optional(),
  sriStatus: Joi.string().valid('pending', 'authorized', 'returned', 'error').optional(),
});

const calculateTotals = (items) => {
  let subtotal = 0, taxTotal = 0, discountTotal = 0;
  items.forEach((item) => {
    const line = item.quantity * item.unitPrice;
    const disc = item.discount || 0;
    const base = line - disc;
    subtotal += line;
    discountTotal += disc;
    taxTotal += base * ((item.taxRate || 0) / 100);
  });
  return {
    subtotal: Number(subtotal.toFixed(2)),
    discountTotal: Number(discountTotal.toFixed(2)),
    taxTotal: Number(taxTotal.toFixed(2)),
    total: Number((subtotal - discountTotal + taxTotal).toFixed(2)),
  };
};

const generateInvoiceNumber = async (company, type) => {
  const documentType = type === 'sale' ? 'FACTURA' : 'COMPRA';
  const seq = await Sequence.findOneAndUpdate(
    { company: company._id, documentType },
    { $inc: { value: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  const estab = company.establecimiento || '001';
  const pe = company.puntoEmision || '001';
  return `${estab}-${pe}-${seq.value.toString().padStart(9, '0')}`;
};

// ─── Aplicar cambios de stock según tipo ────
const applyStockChange = async (invoice, items, companyId, userId, reverse = false) => {
  for (const item of items) {
    if (!item.product) continue;
    const product = await Product.findById(item.product);
    if (!product || !product.trackStock) continue;

    const qty = Number(item.quantity);
    const before = product.stock;

    let delta = 0;
    if (invoice.type === 'purchase') delta = +qty;
    else if (invoice.type === 'sale') delta = -qty;
    if (reverse) delta = -delta;

    product.stock = before + delta;

    // Para compras, actualizar costo promedio ponderado
    if (invoice.type === 'purchase' && !reverse && item.unitPrice) {
      const totalValue = (product.avgCost * before) + (item.unitPrice * qty);
      const newAvg = product.stock > 0 ? totalValue / product.stock : item.unitPrice;
      product.avgCost = Number(newAvg.toFixed(4));
      product.unitCost = item.unitPrice;
    }

    await product.save();

    await StockMovement.create({
      company: companyId,
      product: product._id,
      type: delta >= 0 ? 'in' : 'out',
      quantity: Math.abs(delta),
      before,
      after: product.stock,
      unitCost: item.unitPrice,
      reason: `${invoice.type === 'sale' ? 'Venta' : 'Compra'} ${invoice.number}`,
      reference: { kind: 'invoice', id: invoice._id, label: invoice.number },
      createdBy: userId,
    });
  }
};

// ─── Crear ──────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const totals = calculateTotals(req.body.items);

    let number = (req.body.number || '').trim();
    if (!number) number = await generateInvoiceNumber(req.company, req.body.type);

    const dup = await Invoice.findOne({ company: req.company._id, number });
    if (dup) return res.status(400).json({ message: `Ya existe una factura con el número ${number}` });

    // Auto-crear productos si vienen sin _id pero con productCode
    const processedItems = [];
    for (const item of req.body.items) {
      let productId = item.product || null;
      if (!productId && item.productCode) {
        let prod = await Product.findOne({ company: req.company._id, code: item.productCode });
        if (!prod) {
          prod = await Product.create({
            company: req.company._id,
            code: item.productCode,
            name: item.description,
            price: item.unitPrice,
            unitCost: item.unitPrice,
            avgCost: item.unitPrice,
            taxRate: item.taxRate,
            unit: item.unit || 'Unidad',
            type: 'product',
            trackStock: true,
            stock: 0,
          });
        }
        productId = prod._id;
      }
      processedItems.push({ ...item, product: productId || undefined });
    }

    const invoice = await Invoice.create({
      ...req.body,
      items: processedItems,
      number,
      company: req.company._id,
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
    });

    // Aplicar cambios de stock
    await applyStockChange(invoice, processedItems, req.company._id, req.user._id);

    // Asiento contable automático
    try {
      const { createSaleEntry, createPurchaseEntry } = require('../services/accounting.service');
      if (invoice.type === 'sale') await createSaleEntry(invoice, req.company._id);
      else await createPurchaseEntry(invoice, req.company._id);
    } catch (e) { console.warn('Asiento automático omitido:', e.message); }

    res.status(201).json(invoice);
  } catch (error) { next(error); }
});

// ─── Listar ─────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { type, status, from, to, contact, page = 1, limit = 20 } = req.query;
    const filter = { company: req.company._id };
    if (type) filter.type = type;
    if (status) filter.status = status;
    if (contact) filter.contact = contact;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }
    const invoices = await Invoice.find(filter)
      .populate('contact', 'name type taxId')
      .sort({ date: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await Invoice.countDocuments(filter);
    res.json({ data: invoices, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) { next(error); }
});

// ─── Obtener ────────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({ _id: req.params.id, company: req.company._id }).populate('contact');
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
    res.json(inv);
  } catch (error) { next(error); }
});

// ─── Actualizar ─────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({ _id: req.params.id, company: req.company._id });
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

    const { error } = invoiceSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Revertir stock anterior
    await applyStockChange(inv, inv.items, req.company._id, req.user._id, true);

    const totals = calculateTotals(req.body.items);

    let number = (req.body.number || '').trim() || inv.number;
    if (number !== inv.number) {
      const dup = await Invoice.findOne({ company: req.company._id, number, _id: { $ne: inv._id } });
      if (dup) return res.status(400).json({ message: `Ya existe otra factura con el número ${number}` });
    }

    Object.assign(inv, {
      ...req.body,
      number,
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
    });
    await inv.save();

    // Aplicar stock nuevo
    await applyStockChange(inv, inv.items, req.company._id, req.user._id);

    res.json(inv);
  } catch (error) { next(error); }
});

// ─── Eliminar ───────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const inv = await Invoice.findOne({ _id: req.params.id, company: req.company._id });
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

    // Revertir stock
    await applyStockChange(inv, inv.items, req.company._id, req.user._id, true);

    await inv.deleteOne();
    res.json({ message: 'Factura eliminada y stock revertido' });
  } catch (error) { next(error); }
});

module.exports = router;