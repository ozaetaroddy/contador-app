const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Invoice = require('../models/Invoice');
const Retention = require('../models/Retention');
const JournalEntry = require('../models/JournalEntry');
const Product = require('../models/Product');
const Account = require('../models/Account');
const Company = require('../models/Company');
const { lineBase } = require('../utils/sri-tax');
const {
  APP_NAME,
  CREATOR_NAME,
  CREATOR_RUC,
  CREATOR_COMPANY,
} = require('../utils/branding');

// Servicios opcionales (pueden no existir aún)
let generateAtsXml, generateReportPdf, generateExcel;
try { ({ generateAtsXml } = require('../services/ats.service')); } catch { /* opcional */ }
try { ({ generateReportPdf } = require('../services/report.service')); } catch { /* opcional */ }
try { ({ generateExcel } = require('../services/excel.service')); } catch { /* opcional */ }

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [report] ${msg}`);
};

// ─── Rate limit ──────────────────────────────────────
const reportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiadas consultas de reportes. Espera unos minutos.', code: 'RATE_LIMIT_REPORT' },
});

router.use(protect);
router.use(requireCompany);
router.use(reportLimiter);

// ─── Helpers ────────────────────────────────────────
// 🔧 FIX 1: crear fechas en UTC para evitar off-by-one en servidores UTC
const monthRangeUTC = (year, month) => {
  const from = new Date(Date.UTC(Number(year), Number(month) - 1, 1, 0, 0, 0, 0));
  const to = new Date(Date.UTC(Number(year), Number(month), 1, 0, 0, 0, 0) - 1); // último ms del mes
  return { from, to };
};

const parseLimit = (raw, def, max = 500) => {
  const n = parseInt(raw);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
};

const setCache = (res, seconds = 60) => {
  res.setHeader('Cache-Control', `private, max-age=${seconds}`);
};

// 🔧 FIX 7: filtro base que excluye eliminados y cancelados
const invoiceFilter = (companyId, { type, from, to } = {}) => {
  const filter = {
    company: companyId,
    deletedAt: null,
    status: { $nin: ['cancelled'] },
  };
  if (type) filter.type = type;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  return filter;
};

const retentionFilter = (companyId, { from, to } = {}) => {
  const filter = {
    company: companyId,
    deletedAt: null,
    sriStatus: { $ne: 'cancelled' },
  };
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  return filter;
};

// 🔧 FIX 18: validar year y month
const yearMonthSchema = Joi.object({
  year: Joi.number().integer().min(2000).max(2100).required().messages({
    'number.base': 'year debe ser numérico',
    'number.min': 'year debe ser ≥ 2000',
    'number.max': 'year debe ser ≤ 2100',
  }),
  month: Joi.number().integer().min(1).max(12).required().messages({
    'number.base': 'month debe ser numérico',
    'number.min': 'month debe ser 1-12',
    'number.max': 'month debe ser 1-12',
  }),
});

const validateYearMonth = (req, res) => {
  // Validar solo year/month: cada ruta puede recibir otros parámetros propios.
  const input = { year: req.query.year, month: req.query.month };
  const { error, value } = yearMonthSchema.validate(input, { abortEarly: false });
  if (error) {
    res.status(400).json({
      message: error.details.map((d) => d.message).join(' | '),
    });
    return null;
  }
  return value;
};

const dateRangeSchema = Joi.object({
  from: Joi.date().optional(),
  to: Joi.date().optional(),
});

const validateDateRange = (req, res) => {
  // Validar solo from/to: type, groupBy, limit y otros filtros se validan en cada ruta.
  const input = { from: req.query.from, to: req.query.to };
  const { error, value } = dateRangeSchema.validate(input, { abortEarly: false });
  if (error) {
    res.status(400).json({
      message: error.details.map((d) => d.message).join(' | '),
    });
    return null;
  }
  if (value.to instanceof Date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '').trim())) {
    value.to.setUTCHours(23, 59, 59, 999);
  }
  return value;
};

// Construye una línea de detalle ATS a partir de una factura (venta o compra).
// Envía el desglose de bases por tarifa y el tipo de identificación del contacto.
const buildAtsInvoiceLine = (inv) => {
  const items = inv.items || [];
  const netBase = Number(
    ((inv.subtotal || 0) - (inv.discountTotal || 0)).toFixed(2)
  );
  let baseImpGrav = 0;
  let baseImpExe = 0;
  let baseNoGraIva = 0;

  if (items.length > 0) {
    items.forEach((it) => {
      const base = lineBase(it);
      const rate = Number(it.taxRate ?? 0);
      if (rate > 0) baseImpGrav += base;
      else baseNoGraIva += base;
    });
    baseImpGrav = Number(baseImpGrav.toFixed(2));
    baseNoGraIva = Number(baseNoGraIva.toFixed(2));
  } else if ((inv.taxTotal || 0) > 0) {
    baseImpGrav = netBase;
  } else {
    baseNoGraIva = netBase;
  }

  return {
    fecha: inv.date,
    comprobante: inv.number,
    identificacion: inv.contact?.taxId || null,
    razonSocial: inv.contact?.name || inv.contact?.tradeName || null,
    taxType: inv.contact?.taxType || undefined,
    base: netBase,
    baseImponible: netBase,
    baseImpGrav,
    baseImpExe,
    baseNoGraIva,
    iva: inv.taxTotal,
    total: inv.total,
    autorizacion: inv.numeroAutorizacion || null,
    codSustento: inv.codSustento || '01',
    tipoComprobante: inv.tipoComprobante || '01',
  };
};

// Agrupa las retenciones de renta de un comprobante de retención en los
// casilleros que exige el ATS (detalleCompras). Los campos del ATS se
// asignan según la tarifa efectiva de cada línea de renta.
const ATS_RENT_FIELDS = [
  'retBien10',
  'retServ20',
  'retBienes',
  'retServ50',
  'retServicios',
  'retServ100',
];

const emptyAtsRetentionFields = () =>
  ATS_RENT_FIELDS.reduce((acc, key) => {
    acc[key] = 0;
    return acc;
  }, {});

const mapRetentionToAtsFields = (retention) => {
  const result = emptyAtsRetentionFields();

  for (const r of retention.rentRetentions || []) {
    const valor = Number(r.valor) || 0;
    const pct = Number(r.porcentaje) || 0;
    if (pct > 0 && pct <= 1.5) result.retBienes += valor;
    else if (pct > 1.5 && pct <= 2.5) result.retServicios += valor;
    else if (pct > 2.5 && pct <= 5.5) result.retServ50 += valor;
    else result.retServ100 += valor;
  }

  return {
    retBien10: Number(result.retBien10.toFixed(2)),
    retServ20: Number(result.retServ20.toFixed(2)),
    retBienes: Number(result.retBienes.toFixed(2)),
    retServ50: Number(result.retServ50.toFixed(2)),
    retServicios: Number(result.retServicios.toFixed(2)),
    retServ100: Number(result.retServ100.toFixed(2)),
  };
};

const addRetentionFields = (line, fields) => {
  ATS_RENT_FIELDS.forEach((key) => {
    line[key] = Number((Number(line[key] || 0) + Number(fields[key] || 0)).toFixed(2));
  });
  return line;
};

// ═══════════════════════════════════════════════════
// ATS (Anexo Transaccional Simplificado)
// ═══════════════════════════════════════════════════
router.get('/ats', async (req, res, next) => {
  try {
    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    // 🔧 FIX 7: excluir eliminadas y canceladas
    const saleFilter = invoiceFilter(req.company._id, { type: 'sale', from, to });
    const purchaseFilter = invoiceFilter(req.company._id, { type: 'purchase', from, to });
    const retFilter = retentionFilter(req.company._id, { from, to });

    const [sales, purchases, retentions] = await Promise.all([
      Invoice.find(saleFilter).populate('contact', 'name taxId tradeName taxType').lean(),
      Invoice.find(purchaseFilter).populate('contact', 'name taxId tradeName taxType').lean(),
      Retention.find(retFilter).populate('contact', 'name taxId tradeName taxType').lean(),
    ]);

    const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
    const salesLines = sales.map(buildAtsInvoiceLine);
    const purchaseLines = purchases.map(buildAtsInvoiceLine);

    const summary = {
      periodo: `${v.year}-${String(v.month).padStart(2, '0')}`,
      ventas: {
        count: salesLines.length,
        baseImponible: Number(sum(salesLines, (l) => l.base).toFixed(2)),
        iva: Number(sum(salesLines, (l) => l.iva).toFixed(2)),
        total: Number(sum(salesLines, (l) => l.total).toFixed(2)),
      },
      compras: {
        count: purchaseLines.length,
        baseImponible: Number(sum(purchaseLines, (l) => l.base).toFixed(2)),
        iva: Number(sum(purchaseLines, (l) => l.iva).toFixed(2)),
        total: Number(sum(purchaseLines, (l) => l.total).toFixed(2)),
      },
      retenciones: {
        count: retentions.length,
        totalRetenido: Number(sum(retentions, (r) => r.totalRetenido).toFixed(2)),
        // 🔧 FIX 23: desglose de retenciones
        totalRenta: Number(
          sum(retentions, (r) => (r.rentRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0)).toFixed(2)
        ),
        totalIva: Number(
          sum(retentions, (r) => (r.ivaRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0)).toFixed(2)
        ),
      },
      detalle: {
        ventas: salesLines,
        compras: purchaseLines,
        // 🔧 FIX 23: incluir retenciones en el detalle
        retenciones: retentions.map((r) => ({
          fecha: r.date,
          comprobante: r.number,
          identificacion: r.contact?.taxId || null,
          razonSocial: r.contact?.name || null,
          sustento: r.sustento?.numero || r.invoiceRef?.number || null,
          sustentoCodigo: r.sustento?.codigo || r.invoiceRef?.type || null,
          renta: (r.rentRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
          iva: (r.ivaRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
          total: r.totalRetenido,
        })),
      },
    };

    setCache(res, 300);
    res.json(summary);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// ATS XML
// ═══════════════════════════════════════════════════
router.get('/ats/xml', async (req, res, next) => {
  try {
    if (!generateAtsXml) {
      return res.status(503).json({ message: 'Servicio de generación de ATS no disponible' });
    }
    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    const [sales, purchases, retentions, company] = await Promise.all([
      Invoice.find(invoiceFilter(req.company._id, { type: 'sale', from, to }))
        .populate('contact', 'name taxId tradeName taxType').lean(),
      Invoice.find(invoiceFilter(req.company._id, { type: 'purchase', from, to }))
        .populate('contact', 'name taxId tradeName taxType').lean(),
      Retention.find(retentionFilter(req.company._id, { from, to }))
        .populate('contact', 'name taxId tradeName taxType').lean(),
      Company.findById(req.company._id).lean(),
    ]);

    const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);

    // Agrupar retenciones emitidas por la empresa por factura de compra/sustento,
    // para informar los casilleros de retención en cada detalleCompras del ATS.
    const retentionByInvoice = new Map();
    const retentionBySustento = new Map();
    const mergeRetentionFields = (map, key, fields) => {
      if (!key) return;
      const current = map.get(key) || emptyAtsRetentionFields();
      ATS_RENT_FIELDS.forEach((field) => {
        current[field] = Number(
          (current[field] + Number(fields[field] || 0)).toFixed(2)
        );
      });
      map.set(key, current);
    };

    for (const r of retentions) {
      const fields = mapRetentionToAtsFields(r);
      if (r.invoice) {
        mergeRetentionFields(retentionByInvoice, String(r.invoice), fields);
      }
      if (r.sustento?.numero) {
        mergeRetentionFields(retentionBySustento, r.sustento.numero, fields);
      }
    }

    const salesLines = sales.map(buildAtsInvoiceLine);
    const purchaseLines = purchases.map((inv) => {
      const line = buildAtsInvoiceLine(inv);
      const fields =
        retentionByInvoice.get(String(inv._id)) ||
        retentionBySustento.get(inv.number);
      if (fields) addRetentionFields(line, fields);
      return line;
    });

    const data = {
      ventas: { total: sum(salesLines, (l) => l.total) },
      compras: { total: sum(purchaseLines, (l) => l.total) },
      detalle: {
        ventas: salesLines,
        compras: purchaseLines,
      },
    };

    const xml = generateAtsXml(company, data, v.year, v.month);
    const buffer = Buffer.from(xml, 'utf-8');

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition',
      `attachment; filename="ATS-${company.ruc}-${v.year}-${String(v.month).padStart(2, '0')}.xml"`);
    res.send(buffer);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Formulario 104 (IVA mensual)
// ═══════════════════════════════════════════════════
router.get('/form-104', async (req, res, next) => {
  try {
    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    // 🔧 FIX 8: excluir eliminadas y canceladas
    const [sales, purchases] = await Promise.all([
      Invoice.find(invoiceFilter(req.company._id, { type: 'sale', from, to })).lean(),
      Invoice.find(invoiceFilter(req.company._id, { type: 'purchase', from, to })).lean(),
    ]);

    const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
    const baseImponible = (i) => (i.subtotal || 0) - (i.discountTotal || 0);
    const ivaGenerado = sum(sales, (i) => i.taxTotal);
    const ivaCredito = sum(purchases, (i) => i.taxTotal);
    const diferencia = ivaGenerado - ivaCredito;
    const ventasBase = Number(sum(sales, baseImponible).toFixed(2));
    const comprasBase = Number(sum(purchases, baseImponible).toFixed(2));

    setCache(res, 300);
    res.json({
      periodo: `${v.year}-${String(v.month).padStart(2, '0')}`,
      ventas: {
        count: sales.length,
        base: ventasBase,
        iva: Number(ivaGenerado.toFixed(2)),
        total: Number(sum(sales, (i) => i.total).toFixed(2)),
      },
      compras: {
        count: purchases.length,
        base: comprasBase,
        iva: Number(ivaCredito.toFixed(2)),
        total: Number(sum(purchases, (i) => i.total).toFixed(2)),
      },
      // Compatibilidad con frontend actual
      ventasBase,
      ivaGenerado: Number(ivaGenerado.toFixed(2)),
      comprasBase,
      ivaCredito: Number(ivaCredito.toFixed(2)),
      diferencia: Number(diferencia.toFixed(2)),
      aPagar: diferencia > 0 ? Number(diferencia.toFixed(2)) : 0,
      aFavor: diferencia < 0 ? Number(Math.abs(diferencia).toFixed(2)) : 0,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Formulario 103 (Retenciones)
// ═══════════════════════════════════════════════════
router.get('/form-103', async (req, res, next) => {
  try {
    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    // 🔧 FIX 9: excluir eliminadas
    const retentions = await Retention.find(retentionFilter(req.company._id, { from, to }))
      .populate('contact', 'name taxId tradeName').lean();

    const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
    const totalRenta = sum(retentions, (r) => (r.rentRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0));
    const totalIva = sum(retentions, (r) => (r.ivaRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0));

    setCache(res, 300);
    res.json({
      periodo: `${v.year}-${String(v.month).padStart(2, '0')}`,
      count: retentions.length,
      totalRenta: Number(totalRenta.toFixed(2)),
      totalIva: Number(totalIva.toFixed(2)),
      total: Number((totalRenta + totalIva).toFixed(2)),
      detalle: retentions.map((r) => ({
        fecha: r.date,
        comprobante: r.number,
        sujeto: r.contact?.name || null,
        ruc: r.contact?.taxId || null,
        // 🔧 FIX 24: incluir sustento
        sustento: r.sustento?.numero || r.invoiceRef?.number || null,
        renta: (r.rentRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
        iva: (r.ivaRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
        total: r.totalRetenido,
      })),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Estados financieros (agregación + contra-cuentas)
// ═══════════════════════════════════════════════════
// 🔧 FIX 2 + 3 + 4 + 5 + 6: reescrito completamente
router.get('/financial-statements', async (req, res, next) => {
  try {
    const range = validateDateRange(req, res);
    if (!range) return;

    const from = range.from || new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const to = range.to || new Date();
    if (from > to) {
      return res.status(400).json({ message: 'La fecha "from" debe ser anterior a "to"' });
    }

    const companyId = new mongoose.Types.ObjectId(req.company._id);

    // 1. Aggregation de saldos por cuenta (solo asientos posted, no eliminados)
    const balancesAgg = await JournalEntry.aggregate([
      {
        $match: {
          company: companyId,
          status: 'posted',
          deletedAt: null,
          date: { $gte: from, $lte: to },
        },
      },
      { $unwind: '$lines' },
      {
        $group: {
          _id: '$lines.account',
          accountCode: { $first: '$lines.accountCode' },
          accountName: { $first: '$lines.accountName' },
          debit: { $sum: '$lines.debit' },
          credit: { $sum: '$lines.credit' },
        },
      },
      {
        $project: {
          _id: 0,
          accountId: '$_id',
          code: '$accountCode',
          name: '$accountName',
          debit: { $round: ['$debit', 2] },
          credit: { $round: ['$credit', 2] },
        },
      },
    ]);

    // 2. Cargar las cuentas para obtener type/nature/isContraAccount
    const accountIds = balancesAgg.map((b) => b.accountId).filter(Boolean);
    const accounts = await Account.find({
      company: companyId,
      _id: { $in: accountIds },
    }).select('code name type nature isContraAccount').lean();

    const accountMap = new Map(accounts.map((a) => [a._id.toString(), a]));

    // 3. Clasificar usando Account.type (no por prefix del code)
    //    y aplicar natureza correcta (contra-cuentas invierten)
    const byType = {
      activo: [], pasivo: [], patrimonio: [],
      ingreso: [], costo: [], gasto: [],
    };

    balancesAgg.forEach((b) => {
      const acc = accountMap.get(b.accountId?.toString());
      if (!acc) {
        // Cuenta eliminada: ignorar
        return;
      }

      const type = acc.type;
      if (!byType[type]) return;

      // Naturaleza efectiva: si es contra-cuenta, se invierte
      const baseNature = acc.nature || (['activo', 'gasto', 'costo'].includes(type) ? 'debit' : 'credit');
      const effectiveNature = acc.isContraAccount
        ? (baseNature === 'debit' ? 'credit' : 'debit')
        : baseNature;

      const balance = effectiveNature === 'debit'
        ? Number((b.debit - b.credit).toFixed(2))
        : Number((b.credit - b.debit).toFixed(2));

      byType[type].push({
        code: acc.code,
        name: acc.name,
        debit: b.debit,
        credit: b.credit,
        balance,
        isContraAccount: !!acc.isContraAccount,
      });
    });

    // Ordenar por código
    Object.values(byType).forEach((arr) => arr.sort((a, b) => a.code.localeCompare(b.code)));

    const total = (arr) => Number(arr.reduce((s, x) => s + x.balance, 0).toFixed(2));

    const totalActivo = total(byType.activo);
    const totalPasivo = total(byType.pasivo);
    const totalPatrimonio = total(byType.patrimonio);
    const totalIngresos = total(byType.ingreso);
    const totalCostos = total(byType.costo);
    const totalGastos = total(byType.gasto);
    const utilidad = Number((totalIngresos - totalCostos - totalGastos).toFixed(2));

    // Verificación contable: Activo = Pasivo + Patrimonio + Utilidad
    const patrimonioTotal = Number((totalPatrimonio + utilidad).toFixed(2));
    const ecuacionContable =
      Math.abs(totalActivo - (totalPasivo + patrimonioTotal)) < 0.01;

    setCache(res, 120);
    res.json({
      periodo: { from, to },
      estadoSituacion: {
        activo: { total: totalActivo, detalle: byType.activo },
        pasivo: { total: totalPasivo, detalle: byType.pasivo },
        patrimonio: { total: totalPatrimonio, detalle: byType.patrimonio },
        patrimonioMasResultado: patrimonioTotal,
        ecuacionContable,
      },
      estadoResultados: {
        ingresos: { total: totalIngresos, detalle: byType.ingreso },
        costos: { total: totalCostos, detalle: byType.costo },
        gastos: { total: totalGastos, detalle: byType.gasto },
        utilidad,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Inventario
// ═══════════════════════════════════════════════════
router.get('/inventory', async (req, res, next) => {
  try {
    const companyId = new mongoose.Types.ObjectId(req.company._id);
    const productFilter = {
      company: companyId,
      type: 'product',
      trackStock: true,
      deletedAt: null,
      active: true,
    };

    // 🔧 FIX 11: usar Product.inventoryValue() y lowStockProducts()
    const [value, lowStock, products] = await Promise.all([
      Product.inventoryValue(req.company._id),
      Product.lowStockProducts(req.company._id, 100),
      Product.find(productFilter)
        .select('code name stock minStock unit avgCost price category')
        .sort({ name: 1 })
        .lean(),
    ]);

    const lowStockIds = new Set(lowStock.map((p) => p._id.toString()));

    setCache(res, 120);
    res.json({
      summary: {
        totalProducts: value.productCount,
        totalValue: value.totalAtCost,
        totalRetailValue: value.totalAtPrice,
        totalUnits: value.totalUnits,
        lowStockCount: lowStock.length,
      },
      products: products.map((p) => ({
        _id: p._id,
        code: p.code,
        name: p.name,
        stock: p.stock,
        minStock: p.minStock,
        unit: p.unit,
        avgCost: p.avgCost,
        price: p.price,
        category: p.category,
        totalValue: Number(((p.stock || 0) * (p.avgCost || 0)).toFixed(2)),
        lowStock: lowStockIds.has(p._id.toString()),
      })),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Ventas / compras por período (aggregation)
// ═══════════════════════════════════════════════════
// 🔧 FIX 12 + 14: aggregation en lugar de carga en memoria
router.get('/sales-by-period', async (req, res, next) => {
  try {
    const { type = 'sale', groupBy = 'day' } = req.query;
    if (!['sale', 'purchase'].includes(type)) {
      return res.status(400).json({ message: 'type debe ser "sale" o "purchase"' });
    }
    if (!['day', 'month', 'year'].includes(groupBy)) {
      return res.status(400).json({ message: 'groupBy debe ser "day", "month" o "year"' });
    }

    const range = validateDateRange(req, res);
    if (!range) return;

    const dateFormat = groupBy === 'year' ? '%Y' : groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';

    const pipeline = [
      { $match: invoiceFilter(req.company._id, { type, from: range.from, to: range.to }) },
      {
        $group: {
          _id: { $dateToString: { format: dateFormat, date: '$date', timezone: 'UTC' } },
          count: { $sum: 1 },
          subtotal: { $sum: '$subtotal' },
          tax: { $sum: '$taxTotal' },
          total: { $sum: '$total' },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          date: '$_id',
          count: 1,
          subtotal: { $round: ['$subtotal', 2] },
          tax: { $round: ['$tax', 2] },
          total: { $round: ['$total', 2] },
        },
      },
    ];

    const periods = await Invoice.aggregate(pipeline);

    const totals = periods.reduce(
      (acc, p) => {
        acc.count += p.count;
        acc.subtotal += p.subtotal;
        acc.tax += p.tax;
        acc.total += p.total;
        return acc;
      },
      { count: 0, subtotal: 0, tax: 0, total: 0 }
    );

    setCache(res, 120);
    res.json({
      type,
      groupBy,
      totals: {
        count: totals.count,
        subtotal: Number(totals.subtotal.toFixed(2)),
        tax: Number(totals.tax.toFixed(2)),
        total: Number(totals.total.toFixed(2)),
      },
      periods,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Ranking de productos (aggregation)
// ═══════════════════════════════════════════════════
// 🔧 FIX 13: aggregation con $unwind en lugar de carga en memoria
router.get('/product-ranking', async (req, res, next) => {
  try {
    const { type = 'sale' } = req.query;
    if (!['sale', 'purchase'].includes(type)) {
      return res.status(400).json({ message: 'type debe ser "sale" o "purchase"' });
    }
    const limit = parseLimit(req.query.limit, 20, 100);

    const range = validateDateRange(req, res);
    if (!range) return;

    const ranking = await Invoice.aggregate([
      { $match: invoiceFilter(req.company._id, { type, from: range.from, to: range.to }) },
      { $unwind: '$items' },
      {
        $group: {
          _id: {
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
          code: '$_id.code',
          description: '$_id.description',
          quantity: { $round: ['$quantity', 4] },
          total: { $round: ['$total', 2] },
          invoiceCount: 1,
        },
      },
    ]);

    setCache(res, 120);
    res.json({ ranking });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Aging report (cuentas por cobrar/pagar por antigüedad)
// ═══════════════════════════════════════════════════
// 🔧 FIX 31: nuevo endpoint muy útil para contadores
router.get('/aging-report', async (req, res, next) => {
  try {
    const { type = 'sale' } = req.query;
    if (!['sale', 'purchase'].includes(type)) {
      return res.status(400).json({ message: 'type debe ser "sale" o "purchase"' });
    }

    const now = new Date();
    const filter = {
      company: new mongoose.Types.ObjectId(req.company._id),
      type,
      deletedAt: null,
      status: { $nin: ['paid', 'cancelled'] },
      sriStatus: 'authorized',
    };

    const invoices = await Invoice.find(filter)
      .select('number date dueDate total paidAmount contact')
      .populate('contact', 'name taxId')
      .lean();

    const buckets = { current: [], d1_30: [], d31_60: [], d61_90: [], d90plus: [] };

    invoices.forEach((inv) => {
      const pending = (inv.total || 0) - (inv.paidAmount || 0);
      if (pending <= 0.01) return;

      const dueDate = inv.dueDate ? new Date(inv.dueDate) : new Date(inv.date);
      const daysOverdue = Math.floor((now - dueDate) / (1000 * 60 * 60 * 24));

      const item = {
        _id: inv._id,
        number: inv.number,
        date: inv.date,
        dueDate: inv.dueDate,
        total: inv.total,
        paidAmount: inv.paidAmount || 0,
        pendingAmount: Number(pending.toFixed(2)),
        contact: inv.contact?.name || null,
        taxId: inv.contact?.taxId || null,
        daysOverdue: daysOverdue > 0 ? daysOverdue : 0,
      };

      if (daysOverdue <= 0) buckets.current.push(item);
      else if (daysOverdue <= 30) buckets.d1_30.push(item);
      else if (daysOverdue <= 60) buckets.d31_60.push(item);
      else if (daysOverdue <= 90) buckets.d61_90.push(item);
      else buckets.d90plus.push(item);
    });

    const sumBucket = (arr) => arr.reduce((s, x) => s + x.pendingAmount, 0);
    const summary = {
      current: { count: buckets.current.length, amount: Number(sumBucket(buckets.current).toFixed(2)) },
      d1_30: { count: buckets.d1_30.length, amount: Number(sumBucket(buckets.d1_30).toFixed(2)) },
      d31_60: { count: buckets.d31_60.length, amount: Number(sumBucket(buckets.d31_60).toFixed(2)) },
      d61_90: { count: buckets.d61_90.length, amount: Number(sumBucket(buckets.d61_90).toFixed(2)) },
      d90plus: { count: buckets.d90plus.length, amount: Number(sumBucket(buckets.d90plus).toFixed(2)) },
      total: {
        count: invoices.filter((i) => (i.total || 0) - (i.paidAmount || 0) > 0.01).length,
        amount: Number(
          Object.values(buckets).reduce((s, arr) => s + sumBucket(arr), 0).toFixed(2)
        ),
      },
    };

    setCache(res, 120);
    res.json({
      type,
      asOf: now,
      summary,
      buckets,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Excel: Facturas
// ═══════════════════════════════════════════════════
router.get('/invoices/excel', async (req, res, next) => {
  try {
    if (!generateExcel) {
      return res.status(503).json({ message: 'Servicio de Excel no disponible' });
    }
    const { type } = req.query;
    const range = validateDateRange(req, res);
    if (!range) return;

    // 🔧 FIX 15: excluir eliminadas y canceladas
    const invoices = await Invoice.find(
      invoiceFilter(req.company._id, { type, from: range.from, to: range.to })
    )
      .populate('contact', 'name taxId')
      .lean();

    const rows = invoices.map((i) => ({
      'Número': i.number,
      'Tipo': i.type === 'sale' ? 'Venta' : 'Compra',
      'Fecha': new Date(i.date).toISOString().slice(0, 10),
      'Contacto': i.contact?.name || '',
      'RUC/Cédula': i.contact?.taxId || '',
      'Subtotal': i.subtotal,
      'IVA': i.taxTotal,
      'Total': i.total,
      'Pagado': i.paidAmount || 0,
      'Pendiente': Number(((i.total || 0) - (i.paidAmount || 0)).toFixed(2)),
      'Estado': i.status,
      'Estado SRI': i.sriStatus,
    }));

    const invoiceColumns = [
      'Número', 'Tipo', 'Fecha', 'Contacto', 'RUC/Cédula', 'Subtotal',
      'IVA', 'Total', 'Pagado', 'Pendiente', 'Estado', 'Estado SRI',
    ].map((k) => ({ key: k, header: k }));

    const buffer = generateExcel(rows, type === 'sale' ? 'Ventas' : 'Compras', {
      allowEmpty: true,
      columns: invoiceColumns,
      metadata: {
        title: type === 'sale' ? 'Facturas de venta' : 'Facturas de compra',
        subject: `Reporte emitido por ${req.company.razonSocial || APP_NAME}`,
        creator: CREATOR_NAME,
        company: req.company.razonSocial || CREATOR_COMPANY,
      },
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition',
      `attachment; filename="facturas-${type || 'todas'}-${Date.now()}.xlsx"`);
    res.send(buffer);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Excel: Inventario
// ═══════════════════════════════════════════════════
router.get('/inventory/excel', async (req, res, next) => {
  try {
    if (!generateExcel) {
      return res.status(503).json({ message: 'Servicio de Excel no disponible' });
    }
    // 🔧 FIX 17: excluir eliminados y desactivados
    const products = await Product.find({
      company: req.company._id,
      deletedAt: null,
    }).sort({ name: 1 }).lean();

    const rows = products.map((p) => ({
      'Código': p.code,
      'Nombre': p.name,
      'Categoría': p.category || '',
      'Unidad': p.unit || '',
      'Stock': p.stock || 0,
      'Stock mínimo': p.minStock || 0,
      'Costo promedio': p.avgCost || 0,
      'Precio venta': p.price || 0,
      'Valor inventario': Number(((p.stock || 0) * (p.avgCost || 0)).toFixed(2)),
      'Activo': p.active !== false ? 'Sí' : 'No',
    }));

    const inventoryColumns = [
      'Código', 'Nombre', 'Categoría', 'Unidad', 'Stock', 'Stock mínimo',
      'Costo promedio', 'Precio venta', 'Valor inventario', 'Activo',
    ].map((k) => ({ key: k, header: k }));

    const buffer = generateExcel(rows, 'Inventario', {
      allowEmpty: true,
      columns: inventoryColumns,
      metadata: {
        title: 'Inventario',
        subject: `Reporte emitido por ${req.company.razonSocial || APP_NAME}`,
        creator: CREATOR_NAME,
        company: req.company.razonSocial || CREATOR_COMPANY,
      },
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="inventario-${Date.now()}.xlsx"`);
    res.send(buffer);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// Excel: Retenciones
// ═══════════════════════════════════════════════════
router.get('/retentions/excel', async (req, res, next) => {
  try {
    if (!generateExcel) {
      return res.status(503).json({ message: 'Servicio de Excel no disponible' });
    }
    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    // 🔧 FIX 16: excluir eliminadas
    const retentions = await Retention.find(retentionFilter(req.company._id, { from, to }))
      .populate('contact', 'name taxId')
      .lean();

    const rows = retentions.map((r) => ({
      'Número': r.number,
      'Fecha': new Date(r.date).toISOString().slice(0, 10),
      'Proveedor': r.contact?.name || '',
      'RUC': r.contact?.taxId || '',
      'Sustento': r.sustento?.numero || r.invoiceRef?.number || '',
      'Renta': (r.rentRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
      'IVA': (r.ivaRetentions || []).reduce((s, x) => s + (x.valor || 0), 0),
      'Total retenido': r.totalRetenido,
    }));

    const retentionColumns = [
      'Número', 'Fecha', 'Proveedor', 'RUC', 'Sustento', 'Renta', 'IVA',
      'Total retenido',
    ].map((k) => ({ key: k, header: k }));

    const buffer = generateExcel(rows, 'Retenciones', {
      allowEmpty: true,
      columns: retentionColumns,
      metadata: {
        title: 'Retenciones',
        subject: `Reporte emitido por ${req.company.razonSocial || APP_NAME}`,
        creator: CREATOR_NAME,
        company: req.company.razonSocial || CREATOR_COMPANY,
      },
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition',
      `attachment; filename="retenciones-${v.year}-${String(v.month).padStart(2, '0')}.xlsx"`);
    res.send(buffer);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PDF: Reportes
// ═══════════════════════════════════════════════════
// 🔧 FIX 22: validar `type` antes de procesar
router.get('/:type/pdf', async (req, res, next) => {
  try {
    if (!generateReportPdf) {
      return res.status(503).json({ message: 'Servicio de PDF no disponible' });
    }

    const SUPPORTED = ['form-104', 'form-103', 'ats'];
    const { type } = req.params;
    if (!SUPPORTED.includes(type)) {
      return res.status(400).json({
        message: `Tipo no soportado. Usa: ${SUPPORTED.join(', ')}`,
      });
    }

    const v = validateYearMonth(req, res);
    if (!v) return;
    const { from, to } = monthRangeUTC(v.year, v.month);

    let title = '';
    let subtitle = `Período: ${v.year}-${String(v.month).padStart(2, '0')}`;
    let sections = [];

    if (type === 'form-104') {
      const [sales, purchases] = await Promise.all([
        Invoice.find(invoiceFilter(req.company._id, { type: 'sale', from, to })).lean(),
        Invoice.find(invoiceFilter(req.company._id, { type: 'purchase', from, to })).lean(),
      ]);
      const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
      const baseImponible = (i) => (i.subtotal || 0) - (i.discountTotal || 0);
      const ivaGen = sum(sales, (i) => i.taxTotal);
      const ivaCred = sum(purchases, (i) => i.taxTotal);

      title = 'Formulario 104 — IVA';
      sections = [{
        title: 'Resumen',
        lines: [
          { type: 'row', left: 'Ventas (base)', right: `$${sum(sales, baseImponible).toFixed(2)}` },
          { type: 'row', left: 'IVA generado', right: `$${ivaGen.toFixed(2)}` },
          { type: 'row', left: 'Compras (base)', right: `$${sum(purchases, baseImponible).toFixed(2)}` },
          { type: 'row', left: 'IVA crédito', right: `$${ivaCred.toFixed(2)}` },
          { type: 'separator' },
          { type: 'row', left: 'Saldo', right: `$${(ivaGen - ivaCred).toFixed(2)}` },
        ],
      }];
    } else if (type === 'form-103') {
      const retentions = await Retention.find(retentionFilter(req.company._id, { from, to })).lean();
      const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
      title = 'Formulario 103 — Retenciones';
      sections = [{
        title: 'Resumen',
        lines: [
          { type: 'row', left: 'N° retenciones', right: String(retentions.length) },
          { type: 'row', left: 'Total Renta', right: `$${sum(retentions, (r) => (r.rentRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0)).toFixed(2)}` },
          { type: 'row', left: 'Total IVA', right: `$${sum(retentions, (r) => (r.ivaRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0)).toFixed(2)}` },
          { type: 'separator' },
          { type: 'row', left: 'Total retenido', right: `$${sum(retentions, (r) => r.totalRetenido).toFixed(2)}` },
        ],
      }];
    } else if (type === 'ats') {
      title = 'Anexo Transaccional Simplificado (ATS)';
      sections = [{ title: 'Resumen', lines: [{ text: 'Ver XML adjunto para detalle completo.' }] }];
    }

    const companyData = {
      razonSocial: req.company.razonSocial,
      nombreComercial: req.company.nombreComercial,
      ruc: req.company.ruc,
      dirMatriz: req.company.dirMatriz,
      logoBase64: req.company.logoBase64,
    };
    const pdf = await generateReportPdf(title, subtitle, sections, {
      company: companyData,
      logoBase64: req.company.logoBase64,
      appName: APP_NAME,
      author: req.company.razonSocial || CREATOR_NAME,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition',
      `attachment; filename="${type}-${v.year}-${String(v.month).padStart(2, '0')}.pdf"`);
    res.send(pdf);
  } catch (error) { next(error); }
});

module.exports = router;