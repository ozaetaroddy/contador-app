const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Contact = require('../models/Contact');
const Invoice = require('../models/Invoice');
const { safeRegex } = require('../utils/security');
const { normalizeEndDate } = require('../utils/query');

// ─── Carga dinámica de modelos opcionales ──────────────
// Permite validar dependencias aunque el usuario no haya creado
// los modelos `Retention`, `CreditNote`, `DebitNote`, `RemissionGuide` aún.
const loadOptionalModel = (name) => {
  try {
    return { name, model: require(`../models/${name}`) };
  } catch {
    return null;
  }
};

const DEPENDENCY_MODELS = [
  { name: 'Retention', label: 'retenciones' },
  { name: 'CreditNote', label: 'notas de crédito' },
  { name: 'DebitNote', label: 'notas de débito' },
  { name: 'RemissionGuide', label: 'guías de remisión' },
]
  .map(({ name, label }) => {
    const loaded = loadOptionalModel(name);
    return loaded ? { ...loaded, label } : null;
  })
  .filter(Boolean);

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [contact] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

router.use(protect);
router.use(requireCompany);

// ─── Schemas Joi ─────────────────────────────────────
const structuredAddressSchema = Joi.object({
  provincia: Joi.string().length(2).pattern(/^\d+$/).allow('').optional(),
  canton: Joi.string().max(100).allow('').optional(),
  parroquia: Joi.string().max(100).allow('').optional(),
  callePrincipal: Joi.string().max(200).allow('').optional(),
  numero: Joi.string().max(20).allow('').optional(),
  calleSecundaria: Joi.string().max(200).allow('').optional(),
  referencia: Joi.string().max(300).allow('').optional(),
});

const baseSchema = {
  name: Joi.string().min(2).max(200),
  // 🔧 FIX 1: incluir 'both'
  type: Joi.string().valid('client', 'supplier', 'both'),
  taxType: Joi.string().valid('04', '05', '06', '07', '08', '09'),
  taxId: Joi.string().allow('').max(20),
  tradeName: Joi.string().max(200).allow(''),
  email: Joi.string().email().allow('').max(200),
  phone: Joi.string().allow('').max(30),
  mobile: Joi.string().allow('').max(30),
  website: Joi.string().allow('').max(300),
  contactPerson: Joi.string().allow('').max(200),
  address: Joi.string().allow('').max(500),
  structuredAddress: structuredAddressSchema,
  country: Joi.string().length(3).uppercase(),
  isRimpe: Joi.boolean(),
  rimpeType: Joi.string().valid('emprendedor', 'negocio_popular', 'ninguno'),
  isSpecialTaxpayer: Joi.boolean(),
  isRetentionAgent: Joi.boolean(),
  retentionRate: Joi.number().min(0).max(100),
  retentionIvaRate: Joi.number().valid(0, 30, 70, 100),
  retentionCodeRent: Joi.string().allow('').max(3),
  defaultPaymentMethod: Joi.string().valid('cash', 'transfer', 'card', 'credit', 'check', 'other'),
  creditLimit: Joi.number().min(0),
  creditDays: Joi.number().min(0).max(365),
  priceList: Joi.string().allow('').max(50),
  category: Joi.string().allow('').max(100),
  tags: Joi.array().items(Joi.string().max(50)),
  notes: Joi.string().allow('').max(2000),
  active: Joi.boolean(),
};

const createSchema = Joi.object({
  ...baseSchema,
  name: baseSchema.name.required(),
  type: baseSchema.type.required(),
});

// 🔧 FIX 3: schema de actualización parcial
const updateSchema = Joi.object(baseSchema).min(1);

// ─── Helpers locales ─────────────────────────────────
// Ajusta el tipo de identificación según la longitud cuando el usuario
// registra manualmente un contacto: 10 dígitos → cédula (05), 13 → RUC (04).
// Así no se bloquea el guardado si la consulta al SRI no devolvió datos.
const normalizeTaxIdentification = (payload, fallbackTaxType = null) => {
  if (!payload || payload.taxId === undefined || payload.taxId === null) return payload;
  const effectiveType = payload.taxType || fallbackTaxType;
  if (effectiveType !== '04' && effectiveType !== '05') return payload;
  const digits = String(payload.taxId).replace(/\D/g, '');
  if (digits.length !== 10 && digits.length !== 13) return payload;
  const inferred = digits.length === 10 ? '05' : '04';
  if (inferred !== effectiveType) payload.taxType = inferred;
  payload.taxId = digits;
  return payload;
};

const recalcStats = async (contactId, companyId) => {
  const [sales, purchases] = await Promise.all([
    Invoice.aggregate([
      {
        $match: {
          company: new mongoose.Types.ObjectId(companyId),
          contact: new mongoose.Types.ObjectId(contactId),
          type: 'sale',
          deletedAt: null,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: { $sum: 1 },
          lastDate: { $max: '$date' },
        },
      },
    ]),
    Invoice.aggregate([
      {
        $match: {
          company: new mongoose.Types.ObjectId(companyId),
          contact: new mongoose.Types.ObjectId(contactId),
          type: 'purchase',
          deletedAt: null,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: { $sum: 1 },
          lastDate: { $max: '$date' },
        },
      },
    ]),
  ]);

  const stats = {
    totalSales: Number((sales[0]?.total || 0).toFixed(2)),
    totalPurchases: Number((purchases[0]?.total || 0).toFixed(2)),
    invoiceCount: (sales[0]?.count || 0) + (purchases[0]?.count || 0),
    lastInvoiceDate: sales[0]?.lastDate || purchases[0]?.lastDate || null,
  };

  await Contact.findByIdAndUpdate(contactId, { $set: { stats } });
  return stats;
};

// ═══════════════════════════════════════════════════
// GET /validate-tax-id/:taxType/:taxId — validar RUC/Cédula
// ═══════════════════════════════════════════════════
router.get('/validate-tax-id/:taxType/:taxId', (req, res) => {
  const { taxType, taxId } = req.params;
  const result = Contact.validateTaxIdentification(taxType, taxId);
  res.json({
    valid: result.valid,
    error: result.error || null,
    normalized: result.normalized || taxId,
    taxType,
  });
});

// ═══════════════════════════════════════════════════
// GET / — Listar con filtros
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const {
      type, search, category, active, hasDebt,
      includeDeleted, page = 1, limit = 50,
    } = req.query;

    const filter = { company: req.company._id };
    // 🔧 FIX 24: excluir eliminados por defecto
    if (includeDeleted !== 'true') filter.deletedAt = null;

    if (type) filter.type = type === 'both' ? 'both' : { $in: [type, 'both'] };
    if (category) filter.category = category;
    if (active !== undefined) filter.active = active === 'true';

    if (search) {
      const regex = safeRegex(search);
      filter.$or = [
        { name: regex },
        { tradeName: regex },
        { email: regex },
        { taxId: regex },
        { contactPerson: regex },
      ];
    }

    if (hasDebt === 'true' || hasDebt === 'false') {
      const debtors = await Invoice.aggregate([
        {
          $match: {
            company: new mongoose.Types.ObjectId(req.company._id),
            deletedAt: null,
            status: { $nin: ['paid', 'cancelled'] },
            sriStatus: 'authorized',
            $expr: { $gt: ['$total', { $add: ['$paidAmount', 0.01] }] },
          },
        },
        { $group: { _id: '$contact' } },
      ]);
      const debtorIds = debtors.map((d) => d._id).filter(Boolean);
      filter._id = hasDebt === 'true' ? { $in: debtorIds } : { $nin: debtorIds };
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const [contacts, total] = await Promise.all([
      Contact.find(filter)
        .sort({ name: 1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Contact.countDocuments(filter),
    ]);

    // Estadísticas en vivo para la página actual: las facturas pueden cambiar
    // sin que se haya recalculado el caché `stats` del contacto.
    if (contacts.length > 0) {
      const ids = contacts.map((c) => c._id);
      const statsRows = await Invoice.aggregate([
        {
          $match: {
            company: new mongoose.Types.ObjectId(req.company._id),
            contact: { $in: ids },
            deletedAt: null,
          },
        },
        {
          $group: {
            _id: { contact: '$contact', type: '$type' },
            total: { $sum: '$total' },
            count: { $sum: 1 },
            lastDate: { $max: '$date' },
          },
        },
      ]);
      const statsByContact = new Map();
      for (const row of statsRows) {
        const key = String(row._id.contact);
        const entry = statsByContact.get(key) || {
          totalSales: 0,
          totalPurchases: 0,
          invoiceCount: 0,
          lastInvoiceDate: null,
        };
        if (row._id.type === 'sale') {
          entry.totalSales = Number((row.total || 0).toFixed(2));
        } else if (row._id.type === 'purchase') {
          entry.totalPurchases = Number((row.total || 0).toFixed(2));
        }
        entry.invoiceCount += row.count || 0;
        if (row.lastDate && (!entry.lastInvoiceDate || new Date(row.lastDate) > new Date(entry.lastInvoiceDate))) {
          entry.lastInvoiceDate = row.lastDate;
        }
        statsByContact.set(key, entry);
      }
      for (const contact of contacts) {
        contact.stats = statsByContact.get(String(contact._id)) || {
          totalSales: 0,
          totalPurchases: 0,
          invoiceCount: 0,
          lastInvoiceDate: null,
        };
      }
    }

    res.json({
      data: contacts,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST / — Crear contacto
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // 🔧 FIX 13: coherencia RIMPE ↔ retentionRate
      if (value.isRimpe && value.retentionRate > 0) {
        value.retentionRate = 0; // RIMPE no retiene renta
      }

      normalizeTaxIdentification(value);

      // 🔧 FIX 12: verificar duplicado por taxId con mensaje claro
      if (value.taxId && value.taxId.trim()) {
        const dup = await Contact.findOne({
          company: req.company._id,
          taxId: value.taxId.trim(),
          deletedAt: null,
        });
        if (dup) {
          return res.status(400).json({
            message: `Ya existe un contacto con RUC/Cédula ${value.taxId}: "${dup.name}"`,
            duplicateId: dup._id,
          });
        }
      }

      const contact = await Contact.create({
        ...value,
        company: req.company._id,
        createdBy: req.user._id,
      });

      log('info', `Contacto creado: ${contact.name} (${contact.taxId || 'sin RUC'}) por ${req.user.email}`);
      res.status(201).json(contact);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({
          message: 'Ya existe un contacto con ese RUC/Cédula en esta empresa',
        });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// GET /:id/invoices — Historial de facturas
// ═══════════════════════════════════════════════════
// 🔧 FIX 7: ruta específica antes de /:id
router.get('/:id/invoices', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    // Verificar que el contacto existe
    const exists = await Contact.exists({
      _id: req.params.id,
      company: req.company._id,
    });
    if (!exists) return res.status(404).json({ message: 'Contacto no encontrado' });

    const { type, from, to, page = 1, limit = 50 } = req.query;
    const filter = { company: req.company._id, contact: req.params.id, deletedAt: null };
    if (type) filter.type = type;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = normalizeEndDate(to);
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const [invoices, total, summary] = await Promise.all([
      Invoice.find(filter)
        .select('type number date dueDate total paidAmount status sriStatus')
        .sort({ date: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Invoice.countDocuments(filter),
      // Summary en TODO el historial (no solo la página actual)
      Invoice.aggregate([
        { $match: { company: new mongoose.Types.ObjectId(req.company._id), contact: new mongoose.Types.ObjectId(req.params.id), deletedAt: null } },
        {
          $group: {
            _id: '$type',
            count: { $sum: 1 },
            total: { $sum: '$total' },
            paid: { $sum: '$paidAmount' },
          },
        },
      ]),
    ]);

    const summaryMap = summary.reduce((acc, r) => {
      acc[r._id] = {
        count: r.count,
        total: Number((r.total || 0).toFixed(2)),
        paid: Number((r.paid || 0).toFixed(2)),
        pending: Number(((r.total || 0) - (r.paid || 0)).toFixed(2)),
      };
      return acc;
    }, {});

    res.json({
      data: invoices,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
      summary: {
        sales: summaryMap.sale || { count: 0, total: 0, paid: 0, pending: 0 },
        purchases: summaryMap.purchase || { count: 0, total: 0, paid: 0, pending: 0 },
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/statement — Estado de cuenta
// ═══════════════════════════════════════════════════
router.get('/:id/statement', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const exists = await Contact.exists({
      _id: req.params.id,
      company: req.company._id,
    });
    if (!exists) return res.status(404).json({ message: 'Contacto no encontrado' });

    const { from, to } = req.query;
    const filter = {
      company: req.company._id,
      contact: req.params.id,
      deletedAt: null,
      // 🔧 FIX 8: solo facturas autorizadas con saldo pendiente (no paid/cancelled)
      status: { $nin: ['paid', 'cancelled'] },
      sriStatus: 'authorized',
    };
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = normalizeEndDate(to);
    }

    const invoices = await Invoice.find(filter)
      .select('type number date dueDate total paidAmount status sriStatus')
      .sort({ date: 1 })
      .lean();

    // 🔧 FIX 8: calcular saldo real por factura
    const enriched = invoices.map((inv) => ({
      ...inv,
      pendingAmount: Number(((inv.total || 0) - (inv.paidAmount || 0)).toFixed(2)),
    }));

    const receivable = enriched
      .filter((i) => i.type === 'sale')
      .reduce((s, i) => s + i.pendingAmount, 0);
    const payable = enriched
      .filter((i) => i.type === 'purchase')
      .reduce((s, i) => s + i.pendingAmount, 0);

    res.json({
      invoices: enriched,
      totals: {
        receivable: Number(receivable.toFixed(2)),
        payable: Number(payable.toFixed(2)),
        net: Number((receivable - payable).toFixed(2)),
      },
      count: enriched.length,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/balance — Saldo neto del contacto
// ═══════════════════════════════════════════════════
// 🔧 FIX 19: endpoint rápido para autocompletar formularios
router.get('/:id/balance', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const exists = await Contact.exists({ _id: req.params.id, company: req.company._id });
    if (!exists) return res.status(404).json({ message: 'Contacto no encontrado' });

    const agg = await Invoice.aggregate([
      {
        $match: {
          company: new mongoose.Types.ObjectId(req.company._id),
          contact: new mongoose.Types.ObjectId(req.params.id),
          deletedAt: null,
          status: { $nin: ['paid', 'cancelled'] },
        },
      },
      {
        $group: {
          _id: '$type',
          total: { $sum: '$total' },
          paid: { $sum: '$paidAmount' },
          count: { $sum: 1 },
        },
      },
    ]);

    const summary = agg.reduce(
      (acc, r) => {
        acc[r._id] = {
          total: r.total || 0,
          paid: r.paid || 0,
          pending: (r.total || 0) - (r.paid || 0),
          count: r.count || 0,
        };
        return acc;
      },
      { sale: { total: 0, paid: 0, pending: 0, count: 0 }, purchase: { total: 0, paid: 0, pending: 0, count: 0 } }
    );

    res.json({
      receivable: Number(summary.sale.pending.toFixed(2)),
      payable: Number(summary.purchase.pending.toFixed(2)),
      net: Number((summary.sale.pending - summary.purchase.pending).toFixed(2)),
      sales: {
        total: Number(summary.sale.total.toFixed(2)),
        paid: Number(summary.sale.paid.toFixed(2)),
        count: summary.sale.count,
      },
      purchases: {
        total: Number(summary.purchase.total.toFixed(2)),
        paid: Number(summary.purchase.paid.toFixed(2)),
        count: summary.purchase.count,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id/stats — Estadísticas del contacto
// ═══════════════════════════════════════════════════
// 🔧 FIX 18: stats completas y actualizadas
router.get('/:id/stats', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const contact = await Contact.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).lean();
    if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });

    // Recalcular stats frescas (no las cacheadas)
    const stats = await recalcStats(contact._id, req.company._id);
    res.json(stats);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /:id/recalculate-stats — Forzar recálculo
// ═══════════════════════════════════════════════════
router.post('/:id/recalculate-stats', requireCompanyRole('admin'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const exists = await Contact.exists({ _id: req.params.id, company: req.company._id });
    if (!exists) return res.status(404).json({ message: 'Contacto no encontrado' });

    const stats = await recalcStats(req.params.id, req.company._id);
    log('info', `Stats recalculadas para contacto ${shortId(req.params.id)}`);
    res.json({ message: 'Estadísticas actualizadas', stats });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener un contacto
// ═══════════════════════════════════════════════════
router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const contact = await Contact.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });
    res.json(contact);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar (parcial)
// ═══════════════════════════════════════════════════
router.put(
  '/:id',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const contact = await Contact.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });

      // 🔧 FIX 3: schema de actualización parcial
      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // 🔧 FIX 13: coherencia RIMPE
      if (value.isRimpe === true && value.retentionRate > 0) {
        value.retentionRate = 0;
      }

      normalizeTaxIdentification(value, contact.taxType);

      // Verificar taxId duplicado si cambia
      if (value.taxId && value.taxId !== contact.taxId) {
        const dup = await Contact.findOne({
          company: req.company._id,
          taxId: value.taxId,
          deletedAt: null,
          _id: { $ne: contact._id },
        });
        if (dup) {
          return res.status(400).json({
            message: `Ya existe un contacto con RUC/Cédula ${value.taxId}: "${dup.name}"`,
          });
        }
      }

      // 🔧 FIX 2: whitelist (nunca permite company, stats, createdBy, deletedAt)
      const allowedFields = [
        'name', 'type', 'taxType', 'taxId', 'tradeName',
        'email', 'phone', 'mobile', 'website', 'contactPerson',
        'address', 'structuredAddress', 'country',
        'isRimpe', 'rimpeType', 'isSpecialTaxpayer', 'isRetentionAgent',
        'retentionRate', 'retentionIvaRate', 'retentionCodeRent',
        'defaultPaymentMethod', 'creditLimit', 'creditDays',
        'priceList', 'category', 'tags', 'notes', 'active',
      ];

      allowedFields.forEach((field) => {
        if (value[field] !== undefined) {
          contact[field] = value[field];
        }
      });
      contact.updatedBy = req.user._id;
      await contact.save();

      log('info', `Contacto ${contact.name} actualizado por ${req.user.email}: ${Object.keys(value).join(',')}`);
      res.json(contact);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe un contacto con ese RUC/Cédula' });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/activate — Activar contacto
// ═══════════════════════════════════════════════════
router.patch(
  '/:id/activate',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }
      const contact = await Contact.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });

      contact.active = true;
      contact.updatedBy = req.user._id;
      await contact.save();

      res.json({ message: 'Contacto activado', active: true });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id/deactivate — Desactivar contacto
// ═══════════════════════════════════════════════════
router.patch(
  '/:id/deactivate',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }
      const contact = await Contact.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });

      contact.active = false;
      contact.updatedBy = req.user._id;
      await contact.save();

      log('warn', `Contacto ${contact.name} desactivado por ${req.user.email}`);
      res.json({ message: 'Contacto desactivado', active: false });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Soft delete (con validación de dependencias)
// ═══════════════════════════════════════════════════
router.delete(
  '/:id',
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const contact = await Contact.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!contact) return res.status(404).json({ message: 'Contacto no encontrado' });

      // 🔧 FIX 5: validar TODAS las dependencias
      const dependencies = {};

      // Facturas
      const invoicesCount = await Invoice.countDocuments({
        company: req.company._id,
        contact: contact._id,
      });
      if (invoicesCount > 0) dependencies.facturas = invoicesCount;

      // Otros documentos (si los modelos existen)
      for (const { name, model, label } of DEPENDENCY_MODELS) {
        try {
          const count = await model.countDocuments({
            company: req.company._id,
            contact: contact._id,
          });
          if (count > 0) dependencies[label] = count;
        } catch {
          // Ignorar si el modelo no tiene el campo `contact`
        }
      }

      if (Object.keys(dependencies).length > 0) {
        return res.status(400).json({
          message: `El contacto tiene documentos asociados (${Object.entries(dependencies)
            .map(([k, v]) => `${v} ${k}`)
            .join(', ')}). Desactívalo en lugar de eliminarlo.`,
          dependencies,
        });
      }

      // 🔧 FIX 4: soft delete
      contact.active = false;
      contact.deletedAt = new Date();
      contact.deletedBy = req.user._id;
      contact.updatedBy = req.user._id;
      await contact.save();

      log('warn', `Contacto ${contact.name} eliminado (soft) por ${req.user.email}`);
      res.json({ message: 'Contacto eliminado correctamente', contactId: contact._id });
    } catch (error) { next(error); }
  }
);

module.exports = router;