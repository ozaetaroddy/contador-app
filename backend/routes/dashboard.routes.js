const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Invoice = require('../models/Invoice');
const Product = require('../models/Product');
const Contact = require('../models/Contact');

router.use(protect);
router.use(requireCompany);

// ─── Stats globales ────────────────────────────────────
router.get('/stats', async (req, res, next) => {
  try {
    const companyId = req.company._id;
    const [purchases, sales] = await Promise.all([
      Invoice.aggregate([
        { $match: { company: companyId, type: 'purchase' } },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]),
      Invoice.aggregate([
        { $match: { company: companyId, type: 'sale' } },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]),
    ]);
    const totalPurchases = purchases[0]?.total || 0;
    const totalSales = sales[0]?.total || 0;
    res.json({ totalPurchases, totalSales, balance: totalSales - totalPurchases });
  } catch (error) { next(error); }
});

// ─── Ventas vs Compras por mes (últimos 6 meses) ───────
router.get('/monthly', async (req, res, next) => {
  try {
    const companyId = req.company._id;
    const months = parseInt(req.query.months || 6);
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth() - months + 1, 1);

    const data = await Invoice.aggregate([
      { $match: { company: companyId, date: { $gte: from } } },
      {
        $group: {
          _id: {
            year: { $year: '$date' },
            month: { $month: '$date' },
            type: '$type',
          },
          total: { $sum: '$total' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]);

    // Normalizar a estructura [{ month, label, sales, purchases }]
    const map = {};
    for (let i = 0; i < months; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - months + 1 + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleString('es-EC', { month: 'short', year: '2-digit' });
      map[key] = { month: key, label, sales: 0, purchases: 0 };
    }
    data.forEach((row) => {
      const key = `${row._id.year}-${String(row._id.month).padStart(2, '0')}`;
      if (map[key]) {
        if (row._id.type === 'sale') map[key].sales = Number(row.total.toFixed(2));
        else map[key].purchases = Number(row.total.toFixed(2));
      }
    });
    res.json(Object.values(map));
  } catch (error) { next(error); }
});

// ─── Top productos vendidos ────────────────────────────
router.get('/top-products', async (req, res, next) => {
  try {
    const limit = parseInt(req.query.limit || 5);
    const invoices = await Invoice.find({ company: req.company._id, type: 'sale' }).lean();
    const ranking = {};
    invoices.forEach((inv) => {
      (inv.items || []).forEach((it) => {
        const key = it.productCode || it.description;
        if (!ranking[key]) {
          ranking[key] = { code: key, name: it.description, quantity: 0, total: 0 };
        }
        ranking[key].quantity += Number(it.quantity) || 0;
        ranking[key].total += (Number(it.quantity) * Number(it.unitPrice)) - (it.discount || 0);
      });
    });
    const sorted = Object.values(ranking)
      .sort((a, b) => b.total - a.total)
      .slice(0, limit)
      .map((r) => ({ ...r, total: Number(r.total.toFixed(2)) }));
    res.json(sorted);
  } catch (error) { next(error); }
});

// ─── Alertas: stock bajo, facturas vencidas, por cobrar ─
router.get('/alerts', async (req, res, next) => {
  try {
    const companyId = req.company._id;
    const now = new Date();

    const [lowStock, overdueInvoices, lowContactData] = await Promise.all([
      Product.find({ company: companyId, trackStock: true }).lean(),
      Invoice.find({
        company: companyId, type: 'sale', status: { $nin: ['paid', 'cancelled'] },
        dueDate: { $lt: now, $ne: null },
      }).populate('contact', 'name').lean(),
      Contact.countDocuments({ company: companyId, $or: [{ taxId: '' }, { taxId: null }] }),
    ]);

    const low = lowStock.filter((p) => p.stock <= p.minStock).slice(0, 10);
    res.json({
      lowStock: low.map((p) => ({ _id: p._id, name: p.name, code: p.code, stock: p.stock, minStock: p.minStock, unit: p.unit })),
      overdueInvoices: overdueInvoices.slice(0, 10).map((i) => ({
        _id: i._id, number: i.number, contact: i.contact?.name, total: i.total, dueDate: i.dueDate,
      })),
      incompleteContacts: lowContactData,
    });
  } catch (error) { next(error); }
});

module.exports = router;