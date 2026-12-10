const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

router.use(protect);
router.use(requireCompany);

const productSchema = Joi.object({
  code: Joi.string().required(),
  barcode: Joi.string().allow('').optional(),
  name: Joi.string().required(),
  description: Joi.string().allow('').optional(),
  type: Joi.string().valid('product', 'service').optional(),
  category: Joi.string().allow('').optional(),
  unit: Joi.string().allow('').optional(),
  price: Joi.number().min(0).optional(),
  unitCost: Joi.number().min(0).optional(),
  taxRate: Joi.number().min(0).max(100).optional(),
  trackStock: Joi.boolean().optional(),
  stock: Joi.number().optional(),
  minStock: Joi.number().min(0).optional(),
  maxStock: Joi.number().min(0).optional(),
  active: Joi.boolean().optional(),
});

// ─── Listar ─────────────────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { search, category, active, lowStock, page = 1, limit = 100 } = req.query;
    const filter = { company: req.company._id };
    if (category) filter.category = category;
    if (active !== undefined) filter.active = active === 'true';
    if (lowStock === 'true') {
      filter.$expr = { $lte: ['$stock', '$minStock'] };
      filter.trackStock = true;
    }
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { code: { $regex: search, $options: 'i' } },
        { barcode: { $regex: search, $options: 'i' } },
        { category: { $regex: search, $options: 'i' } },
      ];
    }
    const products = await Product.find(filter)
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await Product.countDocuments(filter);
    res.json({ data: products, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) { next(error); }
});

// ─── Categorías únicas ──────────────────────
router.get('/categories', async (req, res, next) => {
  try {
    const cats = await Product.distinct('category', { company: req.company._id });
    res.json(cats.filter(Boolean));
  } catch (error) { next(error); }
});

// ─── Obtener uno ────────────────────────────
router.get('/:id', async (req, res, next) => {
  try {
    const p = await Product.findOne({ _id: req.params.id, company: req.company._id });
    if (!p) return res.status(404).json({ message: 'Producto no encontrado' });
    res.json(p);
  } catch (error) { next(error); }
});

// ─── Movimientos de stock ───────────────────
router.get('/:id/movements', async (req, res, next) => {
  try {
    const movements = await StockMovement.find({
      company: req.company._id,
      product: req.params.id,
    }).sort({ createdAt: -1 }).limit(200);
    res.json(movements);
  } catch (error) { next(error); }
});

// ─── Crear ──────────────────────────────────
router.post('/', async (req, res, next) => {
  try {
    const { error } = productSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const exists = await Product.findOne({ company: req.company._id, code: req.body.code });
    if (exists) return res.status(400).json({ message: `Ya existe un producto con el código ${req.body.code}` });

    const product = await Product.create({
      ...req.body,
      company: req.company._id,
      avgCost: req.body.unitCost || 0,
    });

    // Si se creó con stock inicial, registrarlo
    if (product.type === 'product' && product.trackStock && Number(product.stock) > 0) {
      await StockMovement.create({
        company: req.company._id,
        product: product._id,
        type: 'in',
        quantity: Number(product.stock),
        before: 0,
        after: Number(product.stock),
        unitCost: product.unitCost || 0,
        reason: 'Stock inicial',
        reference: { kind: 'initial' },
        createdBy: req.user._id,
      });
    }

    res.status(201).json(product);
  } catch (error) { next(error); }
});

// ─── Actualizar ─────────────────────────────
router.put('/:id', async (req, res, next) => {
  try {
    const p = await Product.findOne({ _id: req.params.id, company: req.company._id });
    if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

    const { error } = productSchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    // Validar código duplicado
    if (req.body.code !== p.code) {
      const dup = await Product.findOne({ company: req.company._id, code: req.body.code, _id: { $ne: p._id } });
      if (dup) return res.status(400).json({ message: `Ya existe un producto con el código ${req.body.code}` });
    }

    Object.assign(p, req.body);
    await p.save();
    res.json(p);
  } catch (error) { next(error); }
});

// ─── Eliminar ───────────────────────────────
router.delete('/:id', async (req, res, next) => {
  try {
    const p = await Product.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!p) return res.status(404).json({ message: 'Producto no encontrado' });
    res.json({ message: 'Producto eliminado' });
  } catch (error) { next(error); }
});

// ─── Ajuste manual de stock ─────────────────
router.post('/:id/adjust', async (req, res, next) => {
  try {
    const { quantity, reason } = req.body;
    const q = Number(quantity);
    if (!q || isNaN(q)) return res.status(400).json({ message: 'Cantidad inválida' });

    const p = await Product.findOne({ _id: req.params.id, company: req.company._id });
    if (!p) return res.status(404).json({ message: 'Producto no encontrado' });

    const before = p.stock;
    const after = before + q;

    p.stock = after;
    await p.save();

    await StockMovement.create({
      company: req.company._id,
      product: p._id,
      type: 'adjustment',
      quantity: q,
      before,
      after,
      reason: reason || (q >= 0 ? 'Ajuste positivo' : 'Ajuste negativo'),
      reference: { kind: 'manual' },
      createdBy: req.user._id,
    });

    res.json(p);
  } catch (error) { next(error); }
});

module.exports = router;