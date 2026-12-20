const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');

const Invoice = require('../models/Invoice');
const Product = require('../models/Product');
const Contact = require('../models/Contact');

// ─── Constantes ──────────────────────────────────────
// Meses en español (independiente del locale del servidor)
const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Statuses de facturas que NO cuentan para totales financieros
const EXCLUDED_STATUSES = ['cancelled'];

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [dashboard] ${msg}`);
};

// ─── Rate limit (dashboard se consulta frecuentemente) ─
// 300 requests por 5 min por IP → permite polling cada 30s sin bloquear
const dashboardLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'Demasiadas consultas al dashboard. Espera unos minutos.',
    code: 'RATE_LIMIT_DASHBOARD',
  },
});

// ─── Cache helper ────────────────────────────────────
// Cache de 60 segundos para el navegador (los datos no cambian cada segundo)
const setCache = (res, seconds = 60) => {
  res.setHeader('Cache-Control', `private, max-age=${seconds}`);
  res.setHeader('X-Cached-At', new Date().toISOString());
};

// ─── Middleware base ─────────────────────────────────
router.use(protect);
router.use(requireCompany);
router.use(dashboardLimiter);

// ─── Filtro base reutilizable ────────────────────────
// Excluye eliminados y cancelados por defecto
const baseInvoiceFilter = (companyId, { from, to, type } = {}) => {
  const filter = {
    company: companyId,
    deletedAt: null,
    status: { $nin: EXCLUDED_STATUSES },
  };
  if (type) filter.type = type;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(from);
    if (to) filter.date.$lte = new Date(to);
  }
  return filter;
};

// ─── Validar y parsear fechas de query ───────────────
const parseDates = (query) => {
  const { from, to } = query;
  const fromDate = from ? new Date(from) : null;
  const toDate = to ? new Date(to) : null;
  return {
    from: fromDate && !isNaN(fromDate.getTime()) ? fromDate : null,
    to: toDate && !isNaN(toDate.getTime()) ? toDate : null,
  };
};

// ─── Validar límite ──────────────────────────────────
const parseLimit = (raw, defaultVal, maxVal = 50) => {
  const n = parseInt(raw);
  if (!Number.isFinite(n) || n < 1) return defaultVal;
  return Math.min(n, maxVal);
};

// ═══════════════════════════════════════════════════
// GET /kpis — Todos los KPIs en una sola query
// ═══════════════════════════════════════════════════
// Endpoint principal del dashboard. Devuelve todo en una respuesta.
router.get('/kpis', async (req, res, next) => {
  try {
    const { from, to } = parseDates(req.query);
    const companyId = new mongoose.Types.ObjectId(req.company._id);
    const baseFilter = baseInvoiceFilter(companyId, { from, to });

    // Una sola aggregation con $facet para todos los KPIs
    const [result] = await Invoice.aggregate([
      { $match: baseFilter },
      {
        $facet: {
          sales: [
            { $match: { type: 'sale' } },
            {
              $group: {
                _id: null,
                total: { $sum: '$total' },
                paid: { $sum: '$paidAmount' },
                subtotal: { $sum: '$subtotal' },
                tax: { $sum: '$taxTotal' },
                count: { $sum: 1 },
              },
            },
          ],
          purchases: [
            { $match: { type: 'purchase' } },
            {
              $group: {
                _id: null,
                total: { $sum: '$total' },
                paid: { $sum: '$paidAmount' },
                subtotal: { $sum: '$subtotal' },
                tax: { $sum: '$taxTotal' },
                count: { $sum: 1 },
              },
            },
          ],
          overdue: [
            {
              $match: {
                type: 'sale',
                dueDate: { $lt: new Date(), $ne: null },
                status: { $nin: ['paid', 'cancelled'] },
              },
            },
            {
              $group: {
                _id: null,
                total: { $sum: '$total' },
                count: { $sum: 1 },
              },
            },
          ],
          pendingSri: [
            {
              $match: {
                type: 'sale',
                sriStatus: { $in: ['pending', 'returned', 'error'] },
              },
            },
            { $count: 'count' },
          ],
          bySRIStatus: [
            { $group: { _id: '$sriStatus', count: { $sum: 1 } } },
          ],
        },
      },
    ]);

    const sales = result?.sales?.[0] || { total: 0, paid: 0, subtotal: 0, tax: 0, count: 0 };
    const purchases = result?.purchases?.[0] || { total: 0, paid: 0, subtotal: 0, tax: 0, count: 0 };
    const overdue = result?.overdue?.[0] || { total: 0, count: 0 };
    const pendingSri = result?.pendingSri?.[0]?.count || 0;

    const bySRIStatus = (result?.bySRIStatus || []).reduce((acc, r) => {
      acc[r._id] = r.count;
      return acc;
    }, {});

    // Productos con stock bajo (usa el método del modelo)
    const lowStockCount = await Product.countDocuments({
      company: companyId,
      deletedAt: null,
      active: true,
      trackStock: true,
      $expr: { $lte: ['$stock', '$minStock'] },
    });

    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      period: {
        from: from?.toISOString() || null,
        to: to?.toISOString() || null,
        isAllTime: !from && !to,
      },
      sales: {
        total: Number((sales.total || 0).toFixed(2)),
        paid: Number((sales.paid || 0).toFixed(2)),
        pending: Number(((sales.total || 0) - (sales.paid || 0)).toFixed(2)),
        subtotal: Number((sales.subtotal || 0).toFixed(2)),
        tax: Number((sales.tax || 0).toFixed(2)),
        count: sales.count || 0,
        avgTicket: sales.count > 0 ? Number(((sales.total || 0) / sales.count).toFixed(2)) : 0,
      },
      purchases: {
        total: Number((purchases.total || 0).toFixed(2)),
        paid: Number((purchases.paid || 0).toFixed(2)),
        pending: Number(((purchases.total || 0) - (purchases.paid || 0)).toFixed(2)),
        subtotal: Number((purchases.subtotal || 0).toFixed(2)),
        tax: Number((purchases.tax || 0).toFixed(2)),
        count: purchases.count || 0,
        avgTicket: purchases.count > 0 ? Number(((purchases.total || 0) / purchases.count).toFixed(2)) : 0,
      },
      balance: Number(((sales.total || 0) - (purchases.total || 0)).toFixed(2)),
      cashFlow: Number(((sales.paid || 0) - (purchases.paid || 0)).toFixed(2)),
      overdue: {
        total: Number((overdue.total || 0).toFixed(2)),
        count: overdue.count || 0,
      },
      pendingSRI: {
        count: pendingSri,
        byStatus: bySRIStatus,
      },
      lowStock: {
        count: lowStockCount,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /stats — Compatibilidad con frontend actual
// ═══════════════════════════════════════════════════
router.get('/stats', async (req, res, next) => {
  try {
    const { from, to } = parseDates(req.query);
    const filter = baseInvoiceFilter(req.company._id, { from, to });

    const [result] = await Invoice.aggregate([
      { $match: filter },
      {
        $facet: {
          sales: [
            { $match: { type: 'sale' } },
            { $group: { _id: null, total: { $sum: '$total' } } },
          ],
          purchases: [
            { $match: { type: 'purchase' } },
            { $group: { _id: null, total: { $sum: '$total' } } },
          ],
        },
      },
    ]);

    const totalSales = result?.sales?.[0]?.total || 0;
    const totalPurchases = result?.purchases?.[0]?.total || 0;

    setCache(res, 60);
    res.json({
      totalSales: Number(totalSales.toFixed(2)),
      totalPurchases: Number(totalPurchases.toFixed(2)),
      balance: Number((totalSales - totalPurchases).toFixed(2)),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /monthly — Ventas vs compras por mes
// ═══════════════════════════════════════════════════
router.get('/monthly', async (req, res, next) => {
  try {
    const months = parseLimit(req.query.months, 6, 24);
    const filter = baseInvoiceFilter(req.company._id);

    // Calcular rango usando UTC para evitar saltos de TZ
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();
    const from = new Date(Date.UTC(currentYear, currentMonth - months + 1, 1));
    filter.date = { $gte: from };

    const data = await Invoice.aggregate([
      { $match: filter },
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

    // Normalizar a [{ month, label, sales, purchases, salesCount, purchasesCount }]
    const map = {};
    for (let i = 0; i < months; i++) {
      const d = new Date(Date.UTC(currentYear, currentMonth - months + 1 + i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = `${MONTHS_ES[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(-2)}`;
      map[key] = {
        month: key,
        label,
        sales: 0,
        purchases: 0,
        salesCount: 0,
        purchasesCount: 0,
      };
    }
    data.forEach((row) => {
      const key = `${row._id.year}-${String(row._id.month).padStart(2, '0')}`;
      if (map[key]) {
        if (row._id.type === 'sale') {
          map[key].sales = Number(row.total.toFixed(2));
          map[key].salesCount = row.count;
        } else {
          map[key].purchases = Number(row.total.toFixed(2));
          map[key].purchasesCount = row.count;
        }
      }
    });

    setCache(res, 120);
    res.json(Object.values(map));
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /top-products — Ranking de productos vendidos
// ═══════════════════════════════════════════════════
router.get('/top-products', async (req, res, next) => {
  try {
    const limit = parseLimit(req.query.limit, 5, 50);
    const { from, to } = parseDates(req.query);

    const filter = baseInvoiceFilter(req.company._id, { from, to, type: 'sale' });

    const data = await Invoice.aggregate([
      { $match: filter },
      { $unwind: '$items' },
      {
        $group: {
          _id: {
            product: '$items.product',
            code: { $ifNull: ['$items.productCode', '$items.description'] },
            description: '$items.description',
          },
          quantity: { $sum: '$items.quantity' },
          total: {
            $sum: {
              $subtract: [
                { $multiply: ['$items.quantity', '$items.unitPrice'] },
                { $ifNull: ['$items.discount', 0] },
              ],
            },
          },
          invoiceCount: { $sum: 1 },
        },
      },
      { $sort: { total: -1 } },
      { $limit: limit },
      {
        $project: {
          _id: 0,
          productId: '$_id.product',
          code: '$_id.code',
          name: '$_id.description',
          quantity: { $round: ['$quantity', 4] },
          total: { $round: ['$total', 2] },
          invoiceCount: 1,
        },
      },
    ]);

    setCache(res, 120);
    res.json(data);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /recent-invoices — Últimas N facturas
// ═══════════════════════════════════════════════════
router.get('/recent-invoices', async (req, res, next) => {
  try {
    const limit = parseLimit(req.query.limit, 10, 50);
    const { type } = req.query;

    const filter = baseInvoiceFilter(req.company._id, { type });

    const invoices = await Invoice.find(filter)
      .select('type number date dueDate total paidAmount status sriStatus contact')
      .populate('contact', 'name taxId')
      .sort({ date: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    setCache(res, 30);
    res.json(invoices);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /upcoming-payments — Próximos vencimientos
// ═══════════════════════════════════════════════════
// Devuelve las facturas que vencen en los próximos N días.
router.get('/upcoming-payments', async (req, res, next) => {
  try {
    const days = parseLimit(req.query.days, 30, 365);
    const limit = parseLimit(req.query.limit, 20, 100);
    const { type } = req.query;

    const now = new Date();
    const limitDate = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    const filter = baseInvoiceFilter(req.company._id, { type });
    filter.dueDate = { $gte: now, $lte: limitDate };
    filter.status = { $nin: ['paid', 'cancelled'] };

    const invoices = await Invoice.find(filter)
      .select('type number date dueDate total paidAmount status sriStatus contact')
      .populate('contact', 'name taxId email')
      .sort({ dueDate: 1 })
      .limit(limit)
      .lean();

    const totals = invoices.reduce(
      (acc, inv) => {
        acc.pending += (inv.total || 0) - (inv.paidAmount || 0);
        acc.count += 1;
        return acc;
      },
      { pending: 0, count: 0 }
    );

    setCache(res, 60);
    res.json({
      days,
      invoices,
      totals: {
        pending: Number(totals.pending.toFixed(2)),
        count: totals.count,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /alerts — Alertas consolidadas
// ═══════════════════════════════════════════════════
router.get('/alerts', async (req, res, next) => {
  try {
    const companyId = new mongoose.Types.ObjectId(req.company._id);
    const now = new Date();

    const [lowStockProducts, overdueInvoices, incompleteContacts] = await Promise.all([
      // Productos con stock bajo (usa el método del modelo, optimizado)
      Product.find({
        company: companyId,
        deletedAt: null,
        active: true,
        trackStock: true,
        $expr: { $lte: ['$stock', '$minStock'] },
      })
        .select('_id name code stock minStock unit')
        .sort({ stock: 1 })
        .limit(10)
        .lean(),

      // Facturas vencidas (no pagadas, con dueDate pasada)
      Invoice.find({
        company: companyId,
        deletedAt: null,
        type: 'sale',
        status: { $nin: ['paid', 'cancelled'] },
        dueDate: { $lt: now, $ne: null },
      })
        .select('_id number contact total paidAmount dueDate status')
        .populate('contact', 'name taxId')
        .sort({ dueDate: 1 })
        .limit(10)
        .lean(),

      // Contactos sin RUC/Cédula (3 formas de detectarlo)
      Contact.countDocuments({
        company: companyId,
        deletedAt: null,
        active: true,
        $or: [
          { taxId: '' },
          { taxId: null },
          { taxId: { $exists: false } },
        ],
      }),
    ]);

    setCache(res, 60);
    res.json({
      lowStock: lowStockProducts.map((p) => ({
        _id: p._id,
        name: p.name,
        code: p.code,
        stock: p.stock,
        minStock: p.minStock,
        unit: p.unit,
        deficit: Math.max(0, (p.minStock || 0) - (p.stock || 0)),
      })),
      overdueInvoices: overdueInvoices.map((i) => ({
        _id: i._id,
        number: i.number,
        contact: i.contact?.name || null,
        taxId: i.contact?.taxId || null,
        total: Number((i.total || 0).toFixed(2)),
        paidAmount: Number((i.paidAmount || 0).toFixed(2)),
        pendingAmount: Number(((i.total || 0) - (i.paidAmount || 0)).toFixed(2)),
        dueDate: i.dueDate,
        daysOverdue: Math.floor((now - new Date(i.dueDate)) / (1000 * 60 * 60 * 24)),
      })),
      incompleteContacts,
      counts: {
        lowStock: lowStockProducts.length,
        overdueInvoices: overdueInvoices.length,
        incompleteContacts,
        total: lowStockProducts.length + overdueInvoices.length,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /activity — Actividad reciente
// ═══════════════════════════════════════════════════
// Mezcla facturas, retenciones y notas de crédito recientes.
router.get('/activity', async (req, res, next) => {
  try {
    const limit = parseLimit(req.query.limit, 20, 100);
    const companyId = new mongoose.Types.ObjectId(req.company._id);

    // Facturas recientes
    const invoices = await Invoice.find({
      company: companyId,
      deletedAt: null,
    })
      .select('_id type number date total status sriStatus authorizedAt createdAt')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    // Notas de crédito (si el modelo existe)
    let creditNotes = [];
    try {
      const CreditNote = require('../models/CreditNote');
      creditNotes = await CreditNote.find({
        company: companyId,
        deletedAt: null,
      })
        .select('_id number date total sriStatus createdAt')
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
    } catch {
      // Modelo no disponible
    }

    // Combinar y ordenar por fecha
    const activity = [
      ...invoices.map((i) => ({
        kind: i.type === 'sale' ? 'invoice_sale' : 'invoice_purchase',
        icon: i.type === 'sale' ? 'trending-up' : 'trending-down',
        label: `${i.type === 'sale' ? 'Venta' : 'Compra'} ${i.number}`,
        amount: i.total,
        status: i.status,
        sriStatus: i.sriStatus,
        date: i.createdAt,
        entityId: i._id,
      })),
      ...creditNotes.map((n) => ({
        kind: 'credit_note',
        icon: 'file-minus',
        label: `Nota de crédito ${n.number}`,
        amount: n.total,
        status: null,
        sriStatus: n.sriStatus,
        date: n.createdAt,
        entityId: n._id,
      })),
    ]
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, limit);

    setCache(res, 30);
    res.json({ activity });
  } catch (error) { next(error); }
});

module.exports = router;