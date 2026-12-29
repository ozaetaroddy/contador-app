const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const FixedAsset = require('../models/FixedAsset');
const FixedAssetDepreciation = require('../models/FixedAssetDepreciation');
const Account = require('../models/Account');
const JournalEntry = require('../models/JournalEntry');
const assetService = require('../services/fixed-asset.service');
const { currentPeriodInTimeZone } = require('../services/tax-calendar.service');
const {
  APP_NAME,
  CREATOR_NAME,
  CREATOR_COMPANY,
} = require('../utils/branding');

let generateExcel;
try {
  ({ generateExcel } = require('../services/excel.service'));
} catch {
  /* servicio opcional */
}

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [fixed-assets] ${msg}`);
};

// ─── Middlewares base ────────────────────────────────
router.use(protect);
router.use(requireCompany);

const validateId = (req, res, next) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: 'ID de activo inválido.', code: 'INVALID_ID' });
  }
  next();
};

// ─── Categorías referenciales (vida útil LORTI) ───────
const CATEGORY_META = [
  {
    value: 'edificaciones',
    label: 'Edificaciones',
    defaultUsefulLifeMonths: 240,
    defaultAccountCode: '1.2.01',
    hint: '20 años referenciales',
  },
  {
    value: 'maquinaria',
    label: 'Maquinaria y equipos',
    defaultUsefulLifeMonths: 120,
    defaultAccountCode: '1.2.01',
    hint: '10 años referenciales',
  },
  {
    value: 'vehiculos',
    label: 'Vehículos',
    defaultUsefulLifeMonths: 60,
    defaultAccountCode: '1.2.05',
    hint: '5 años referenciales',
  },
  {
    value: 'muebles',
    label: 'Muebles y enseres',
    defaultUsefulLifeMonths: 120,
    defaultAccountCode: '1.2.03',
    hint: '10 años referenciales',
  },
  {
    value: 'equipos_computo',
    label: 'Equipos de computación',
    defaultUsefulLifeMonths: 36,
    defaultAccountCode: '1.2.04',
    hint: '3 años referenciales',
  },
  {
    value: 'herramientas',
    label: 'Herramientas',
    defaultUsefulLifeMonths: 60,
    defaultAccountCode: '1.2.01',
    hint: '5 años referenciales',
  },
  {
    value: 'otro',
    label: 'Otros activos',
    defaultUsefulLifeMonths: 120,
    defaultAccountCode: '1.2.01',
    hint: '10 años referenciales',
  },
];

const DEFAULT_ACCUMULATED_CODE = '1.2.02';
const DEFAULT_EXPENSE_CODE = '6.1.11';

// ─── Schemas Joi ─────────────────────────────────────
const objectId = Joi.string().length(24).hex();

const baseFields = {
  code: Joi.string()
    .trim()
    .pattern(/^[A-Za-z0-9_-]+$/)
    .min(2)
    .max(30)
    .allow('')
    .messages({
      'string.pattern.base': 'El código solo admite letras, números, guiones y guión bajo',
    }),
  name: Joi.string().trim().min(2).max(200),
  description: Joi.string().allow('').max(1000),
  category: Joi.string().valid(...FixedAsset.CATEGORIES),
  location: Joi.string().allow('').max(200),
  responsible: Joi.string().allow('').max(200),
  serialNumber: Joi.string().allow('').max(100),
  supplierName: Joi.string().allow('').max(200),
  invoiceReference: Joi.string().allow('').max(100),
  acquisitionDate: Joi.date().required(),
  inServiceDate: Joi.date().optional(),
  acquisitionCost: Joi.number().positive().max(1e12),
  residualValue: Joi.number().min(0).max(1e12),
  usefulLifeMonths: Joi.number().integer().min(1).max(1200),
  assetAccount: objectId.required(),
  accumulatedAccount: objectId.required(),
  expenseAccount: objectId.required(),
  notes: Joi.string().allow('').max(2000),
};

const createSchema = Joi.object({
  ...baseFields,
  name: baseFields.name.required(),
  acquisitionCost: baseFields.acquisitionCost.required(),
  usefulLifeMonths: baseFields.usefulLifeMonths.required(),
  category: baseFields.category.default('otro'),
});

const updateSchema = Joi.object({
  ...baseFields,
  acquisitionDate: baseFields.acquisitionDate.optional(),
  assetAccount: objectId.optional(),
  accumulatedAccount: objectId.optional(),
  expenseAccount: objectId.optional(),
}).min(1);

const periodSchema = Joi.object({
  period: Joi.string()
    .pattern(/^\d{4}-(0[1-9]|1[0-2])$/)
    .required()
    .messages({ 'string.pattern.base': 'El período debe tener el formato YYYY-MM (ej. 2026-01)' }),
});

const batchSchema = Joi.object({
  period: Joi.string()
    .pattern(/^\d{4}-(0[1-9]|1[0-2])$/)
    .required()
    .messages({ 'string.pattern.base': 'El período debe tener el formato YYYY-MM (ej. 2026-01)' }),
  assetIds: Joi.array().items(objectId).max(500).optional(),
});

const disposeSchema = Joi.object({
  disposalDate: Joi.date().optional(),
  disposalValue: Joi.number().min(0).max(1e12).allow(null).optional(),
  disposalReason: Joi.string().allow('').max(500).optional(),
});

const validationMessage = (error) => error.details.map((d) => d.message).join(' | ');

// ─── Validación de cuentas contables ─────────────────
async function resolveAccounts(companyId, ids, { partial = false } = {}) {
  const wanted = [ids.assetAccount, ids.accumulatedAccount, ids.expenseAccount].filter(Boolean);
  if (wanted.length === 0) return {};

  const accounts = await Account.find({
    _id: { $in: wanted },
    company: companyId,
  }).lean();
  const byId = new Map(accounts.map((a) => [String(a._id), a]));

  const result = {};
  const check = (key, label) => {
    if (ids[key] === undefined) return;
    const acc = byId.get(String(ids[key]));
    if (!acc) {
      throw assetService.httpError(400, `La cuenta de ${label} no existe en esta empresa.`, 'INVALID_ACCOUNT');
    }
    if (acc.active === false) {
      throw assetService.httpError(400, `La cuenta de ${label} (${acc.code}) está inactiva.`, 'INACTIVE_ACCOUNT');
    }
    result[key] = acc;
  };

  check('assetAccount', 'activo');
  check('accumulatedAccount', 'depreciación acumulada');
  check('expenseAccount', 'gasto por depreciación');

  if (result.assetAccount && result.assetAccount.isContraAccount) {
    throw assetService.httpError(400, 'La cuenta del activo no puede ser una cuenta contra-activo.', 'INVALID_ACCOUNT');
  }
  if (result.expenseAccount && !['gasto', 'costo'].includes(result.expenseAccount.type)) {
    throw assetService.httpError(400, 'La cuenta de gasto debe ser de tipo gasto o costo.', 'INVALID_ACCOUNT');
  }
  if (result.assetAccount && result.accumulatedAccount
    && String(result.assetAccount._id) === String(result.accumulatedAccount._id)) {
    throw assetService.httpError(400, 'La cuenta del activo y la de depreciación acumulada deben ser distintas.', 'INVALID_ACCOUNT');
  }
  if (!partial && wanted.length < 3) {
    throw assetService.httpError(400, 'Debes seleccionar las tres cuentas contables del activo.', 'ACCOUNTS_REQUIRED');
  }
  return result;
}

// ─── Resumen de cartera de activos ───────────────────
function buildSummary(assets, todayPeriod, postedByAsset = new Map()) {
  const summary = {
    totalAssets: assets.length,
    activeCount: 0,
    disposedCount: 0,
    fullyDepreciatedCount: 0,
    totalCost: 0,
    totalResidual: 0,
    totalAccumulated: 0,
    totalBookValue: 0,
    monthlyDepreciation: 0,
    pendingThisPeriod: 0,
    pendingThisPeriodAmount: 0,
  };

  for (const a of assets) {
    summary.totalCost = assetService.round2(summary.totalCost + Number(a.acquisitionCost || 0));
    summary.totalResidual = assetService.round2(summary.totalResidual + Number(a.residualValue || 0));
    summary.totalAccumulated = assetService.round2(summary.totalAccumulated + Number(a.accumulatedDepreciation || 0));
    summary.totalBookValue = assetService.round2(summary.totalBookValue + Number(a.bookValue || 0));
    if (a.status === 'disposed') {
      summary.disposedCount += 1;
      continue;
    }
    summary.activeCount += 1;
    if (a.fullyDepreciated) {
      summary.fullyDepreciatedCount += 1;
    } else {
      summary.monthlyDepreciation = assetService.round2(summary.monthlyDepreciation + Number(a.monthlyDepreciation || 0));
    }
    const posted = postedByAsset.get(String(a._id)) || [];
    if (
      todayPeriod
      && a.startPeriod <= todayPeriod
      && todayPeriod <= a.endPeriod
      && !posted.includes(todayPeriod)
    ) {
      const pending = assetService.plannedAmountForPeriod(a, todayPeriod);
      if (pending > 0) {
        summary.pendingThisPeriod += 1;
        summary.pendingThisPeriodAmount = assetService.round2(summary.pendingThisPeriodAmount + pending);
      }
    }
  }
  return summary;
}

// ═══════════════════════════════════════════════════
// GET /meta — Categorías, cuentas sugeridas y período actual
// ═══════════════════════════════════════════════════
router.get('/meta', async (req, res, next) => {
  try {
    res.json({
      categories: CATEGORY_META,
      suggestedAccounts: {
        accumulatedCode: DEFAULT_ACCUMULATED_CODE,
        expenseCode: DEFAULT_EXPENSE_CODE,
      },
      currentPeriod: currentPeriodInTimeZone(req.company.timezone),
      timezone: req.company.timezone || 'America/Guayaquil',
      disclaimer:
        'Las vidas útiles son referenciales según la LORTI. Ajusta la vida útil y las cuentas según la política contable y el criterio de tu contador.',
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /export/excel — Exportar activos y depreciación
// ═══════════════════════════════════════════════════
router.get('/export/excel', async (req, res, next) => {
  try {
    if (!generateExcel) {
      return res.status(503).json({ message: 'Servicio de Excel no disponible.' });
    }
    const { search, category, status } = req.query;
    const todayPeriod = currentPeriodInTimeZone(req.company.timezone);
    const rawAssets = await FixedAsset.find({ company: req.company._id, deletedAt: null })
      .sort({ code: 1 })
      .lean();
    const accMap = await assetService.accumulatedByAsset(req.company._id);
    const postedMap = await assetService.postedPeriodsByAsset(
      req.company._id,
      rawAssets.map((a) => a._id)
    );
    let assets = rawAssets.map((a) => assetService.enrichAsset(
      a,
      accMap.get(String(a._id)) || null,
      postedMap.get(String(a._id)) || [],
      todayPeriod
    ));

    if (search) {
      const q = String(search).trim().toLowerCase();
      assets = assets.filter((a) =>
        [a.code, a.name, a.description, a.serialNumber, a.responsible, a.location]
          .some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    if (category) assets = assets.filter((a) => a.category === category);
    if (status) assets = assets.filter((a) => a.status === status);

    const categoryLabel = (v) => CATEGORY_META.find((c) => c.value === v)?.label || v || '';
    const rows = assets.map((a) => ({
      'Código': a.code,
      'Nombre': a.name,
      'Categoría': categoryLabel(a.category),
      'Ubicación': a.location || '',
      'Responsable': a.responsible || '',
      'Fecha adquisición': a.acquisitionDate ? new Date(a.acquisitionDate).toISOString().slice(0, 10) : '',
      'Fecha de servicio': a.inServiceDate ? new Date(a.inServiceDate).toISOString().slice(0, 10) : '',
      'Costo de adquisición': Number(a.acquisitionCost || 0),
      'Valor residual': Number(a.residualValue || 0),
      'Vida útil (meses)': Number(a.usefulLifeMonths || 0),
      'Depreciación mensual': Number(a.monthlyDepreciation || 0),
      'Depreciación acumulada': Number(a.accumulatedDepreciation || 0),
      'Valor en libros': Number(a.bookValue || 0),
      'Estado': a.status === 'disposed' ? 'Dado de baja' : 'Activo',
      'Último período': a.lastDepreciatedPeriod || '',
      'Próximo período': a.nextPendingPeriod || '',
    }));

    const columns = [
      'Código', 'Nombre', 'Categoría', 'Ubicación', 'Responsable',
      'Fecha adquisición', 'Fecha de servicio', 'Costo de adquisición',
      'Valor residual', 'Vida útil (meses)', 'Depreciación mensual',
      'Depreciación acumulada', 'Valor en libros', 'Estado',
      'Último período', 'Próximo período',
    ].map((k) => ({ key: k, header: k }));

    const buffer = generateExcel(rows, 'Activos fijos', {
      allowEmpty: true,
      columns,
      metadata: {
        title: 'Activos fijos y depreciación',
        subject: `Reporte emitido por ${req.company.razonSocial || APP_NAME}`,
        creator: CREATOR_NAME,
        company: req.company.razonSocial || CREATOR_COMPANY,
      },
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="activos-fijos-${Date.now()}.xlsx"`);
    res.send(buffer);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /depreciations — Depreciaciones contabilizadas
// ═══════════════════════════════════════════════════
router.get('/depreciations', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = { company: req.company._id };
    if (req.query.period) filter.period = String(req.query.period);
    if (req.query.asset) {
      if (!mongoose.Types.ObjectId.isValid(req.query.asset)) {
        return res.status(400).json({ message: 'ID de activo inválido.', code: 'INVALID_ID' });
      }
      filter.asset = req.query.asset;
    }

    const [rows, total, agg] = await Promise.all([
      FixedAssetDepreciation.find(filter)
        .sort({ date: -1, period: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('asset', 'code name category status acquisitionCost')
        .populate('journalEntry', 'number date description status')
        .populate('createdBy', 'name email')
        .lean(),
      FixedAssetDepreciation.countDocuments(filter),
      FixedAssetDepreciation.aggregate([
        { $match: filter },
        { $group: { _id: null, totalAmount: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);

    res.json({
      data: rows,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      totals: {
        amount: assetService.round2(agg[0]?.totalAmount || 0),
        count: agg[0]?.count || 0,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET / — Listar activos con estadísticas
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const { search, category, status } = req.query;
    const todayPeriod = currentPeriodInTimeZone(req.company.timezone);

    const rawAssets = await FixedAsset.find({ company: req.company._id, deletedAt: null })
      .sort({ code: 1 })
      .lean();
    const ids = rawAssets.map((a) => a._id);
    const [accMap, postedMap, accountIds] = await Promise.all([
      assetService.accumulatedByAsset(req.company._id, ids),
      assetService.postedPeriodsByAsset(req.company._id, ids),
      Promise.resolve([
        ...new Set(
          rawAssets.flatMap((a) => [
            String(a.assetAccount || ''),
            String(a.accumulatedAccount || ''),
            String(a.expenseAccount || ''),
          ]).filter(Boolean)
        ),
      ]),
    ]);

    const accounts = accountIds.length
      ? await Account.find({ _id: { $in: accountIds }, company: req.company._id })
        .select('code name type active isContraAccount')
        .lean()
      : [];
    const accountMap = new Map(accounts.map((a) => [String(a._id), a]));

    const enrichedAll = rawAssets.map((a) => {
      const enriched = assetService.enrichAsset(
        a,
        accMap.get(String(a._id)) || null,
        postedMap.get(String(a._id)) || [],
        todayPeriod
      );
      return {
        ...enriched,
        assetAccountInfo: accountMap.get(String(a.assetAccount)) || null,
        accumulatedAccountInfo: accountMap.get(String(a.accumulatedAccount)) || null,
        expenseAccountInfo: accountMap.get(String(a.expenseAccount)) || null,
      };
    });

    const summary = buildSummary(enrichedAll, todayPeriod, postedMap);

    let filtered = enrichedAll;
    if (search) {
      const q = String(search).trim().toLowerCase();
      filtered = filtered.filter((a) =>
        [a.code, a.name, a.description, a.serialNumber, a.responsible, a.location, a.supplierName]
          .some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    if (category) filtered = filtered.filter((a) => a.category === category);
    if (status) filtered = filtered.filter((a) => a.status === status);

    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, pages);
    const data = filtered.slice((safePage - 1) * limit, safePage * limit);

    res.json({
      data,
      total,
      page: safePage,
      limit,
      pages,
      currentPeriod: todayPeriod,
      summary,
      categories: CATEGORY_META,
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST /depreciate-batch — Depreciar período en lote
// ═══════════════════════════════════════════════════
router.post(
  '/depreciate-batch',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = batchSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({ message: validationMessage(error), code: 'VALIDATION_ERROR' });
      }
      const result = await assetService.depreciateBatch({
        company: req.company,
        period: value.period,
        assetIds: value.assetIds || null,
        userId: req.user._id,
      });
      log(
        'info',
        `[${String(req.company._id).slice(-6)}] Depreciación en lote ${value.period}: ${result.postedCount} contabilizados, ${result.skippedCount} omitidos, ${result.errorCount} errores`
      );
      res.json({
        message: result.postedCount > 0
          ? `Se contabilizaron ${result.postedCount} depreciación(es) del período ${value.period}.`
          : `No se contabilizaron depreciaciones nuevas del período ${value.period}.`,
        ...result,
      });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// GET /:id — Detalle de activo con tabla de depreciación
// ═══════════════════════════════════════════════════
router.get('/:id', validateId, async (req, res, next) => {
  try {
    const asset = await FixedAsset.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    })
      .populate('assetAccount', 'code name type active')
      .populate('accumulatedAccount', 'code name type active isContraAccount')
      .populate('expenseAccount', 'code name type active')
      .populate('createdBy', 'name email')
      .populate('updatedBy', 'name email')
      .lean();
    if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });

    const detail = await assetService.getAssetDetail(req.company, asset);
    res.json({
      ...detail,
      currentPeriod: currentPeriodInTimeZone(req.company.timezone),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST / — Crear activo fijo
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({ message: validationMessage(error), code: 'VALIDATION_ERROR' });
      }

      const acquisitionDate = new Date(value.acquisitionDate);
      const inServiceDate = value.inServiceDate ? new Date(value.inServiceDate) : acquisitionDate;
      if (Number.isNaN(acquisitionDate.getTime())) {
        return res.status(400).json({ message: 'Fecha de adquisición inválida.', code: 'INVALID_DATE' });
      }
      if (Number.isNaN(inServiceDate.getTime())) {
        return res.status(400).json({ message: 'Fecha de puesta en servicio inválida.', code: 'INVALID_DATE' });
      }
      if (inServiceDate < acquisitionDate) {
        return res.status(400).json({
          message: 'La fecha de puesta en servicio no puede ser anterior a la fecha de adquisición.',
          code: 'INVALID_DATE',
        });
      }

      const residualValue = value.residualValue !== undefined ? Number(value.residualValue) : 0;
      if (residualValue >= Number(value.acquisitionCost)) {
        return res.status(400).json({
          message: 'El valor residual debe ser menor que el costo de adquisición.',
          code: 'VALIDATION_ERROR',
        });
      }

      // Validar cuentas contables
      let accounts;
      try {
        accounts = await resolveAccounts(req.company._id, value);
      } catch (err) {
        return res.status(err.status || 400).json({ message: err.message, code: err.code || 'INVALID_ACCOUNT' });
      }
      if (accounts.assetAccount.type !== 'activo' || accounts.accumulatedAccount.type !== 'activo') {
        return res.status(400).json({
          message: 'Las cuentas del activo y de depreciación acumulada deben ser de tipo activo.',
          code: 'INVALID_ACCOUNT',
        });
      }

      // Código: usar el enviado o generar el siguiente AF-####
      let code = String(value.code || '').trim().toUpperCase();
      if (!code) code = await assetService.nextAssetCode(req.company._id);
      const duplicate = await FixedAsset.findOne({
        company: req.company._id,
        code,
      }).select('_id deletedAt name').lean();
      if (duplicate) {
        return res.status(409).json({
          message: `Ya existe un activo con el código ${code}${duplicate.deletedAt ? ' (eliminado)' : ''}. Usa otro código.`,
          code: 'DUPLICATE_CODE',
        });
      }

      const asset = await FixedAsset.create({
        company: req.company._id,
        code,
        name: value.name,
        description: value.description || '',
        category: value.category || 'otro',
        location: value.location || '',
        responsible: value.responsible || '',
        serialNumber: value.serialNumber || '',
        supplierName: value.supplierName || '',
        invoiceReference: value.invoiceReference || '',
        acquisitionDate,
        inServiceDate,
        acquisitionCost: Number(value.acquisitionCost),
        residualValue,
        usefulLifeMonths: Number(value.usefulLifeMonths),
        depreciationMethod: 'straight_line',
        assetAccount: value.assetAccount,
        accumulatedAccount: value.accumulatedAccount,
        expenseAccount: value.expenseAccount,
        notes: value.notes || '',
        status: 'active',
        createdBy: req.user._id,
        updatedBy: req.user._id,
      });

      log('info', `[${String(req.company._id).slice(-6)}] Activo ${asset.code} creado por ${req.user.email}`);
      const saved = await FixedAsset.findById(asset._id).lean();
      res.status(201).json(assetService.enrichAsset(saved, null, [], currentPeriodInTimeZone(req.company.timezone)));
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({ message: 'Ya existe un activo con ese código.', code: 'DUPLICATE_CODE' });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// PATCH /:id — Actualizar activo
// ═══════════════════════════════════════════════════
router.patch(
  '/:id',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const asset = await FixedAsset.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({ message: validationMessage(error), code: 'VALIDATION_ERROR' });
      }

      const depreciationCount = await FixedAssetDepreciation.countDocuments({
        company: req.company._id,
        asset: asset._id,
      });
      const lockedFields = [
        'acquisitionDate', 'inServiceDate', 'acquisitionCost', 'residualValue',
        'usefulLifeMonths', 'assetAccount', 'accumulatedAccount', 'expenseAccount',
      ];
      if (depreciationCount > 0) {
        const changed = lockedFields.filter((f) => {
          if (value[f] === undefined) return false;
          if (f === 'acquisitionDate' || f === 'inServiceDate') {
            return new Date(value[f]).getTime() !== new Date(asset[f]).getTime();
          }
          if (['assetAccount', 'accumulatedAccount', 'expenseAccount'].includes(f)) {
            return String(value[f]) !== String(asset[f]);
          }
          return Number(value[f]) !== Number(asset[f]);
        });
        if (changed.length > 0) {
          return res.status(400).json({
            message: 'El activo ya tiene depreciaciones contabilizadas. Solo puedes editar datos descriptivos; los valores contables y fechas están bloqueados.',
            code: 'ASSET_LOCKED',
          });
        }
      }

      // Código duplicado
      if (value.code !== undefined) {
        const code = String(value.code || '').trim().toUpperCase();
        if (code) {
          const duplicate = await FixedAsset.findOne({
            company: req.company._id,
            code,
            _id: { $ne: asset._id },
          }).select('_id').lean();
          if (duplicate) {
            return res.status(409).json({ message: `Ya existe un activo con el código ${code}.`, code: 'DUPLICATE_CODE' });
          }
          asset.code = code;
        }
      }

      // Cuentas
      const accountUpdate = {};
      for (const key of ['assetAccount', 'accumulatedAccount', 'expenseAccount']) {
        if (value[key] !== undefined) accountUpdate[key] = value[key];
      }
      if (Object.keys(accountUpdate).length > 0) {
        try {
          const current = {
            assetAccount: asset.assetAccount,
            accumulatedAccount: asset.accumulatedAccount,
            expenseAccount: asset.expenseAccount,
            ...accountUpdate,
          };
          const accounts = await resolveAccounts(req.company._id, current);
          if (accounts.assetAccount && accounts.assetAccount.type !== 'activo') {
            return res.status(400).json({ message: 'La cuenta del activo debe ser de tipo activo.', code: 'INVALID_ACCOUNT' });
          }
          if (accounts.accumulatedAccount && accounts.accumulatedAccount.type !== 'activo') {
            return res.status(400).json({ message: 'La cuenta de depreciación acumulada debe ser de tipo activo.', code: 'INVALID_ACCOUNT' });
          }
        } catch (err) {
          return res.status(err.status || 400).json({ message: err.message, code: err.code || 'INVALID_ACCOUNT' });
        }
        Object.assign(asset, accountUpdate);
      }

      const simpleFields = [
        'name', 'description', 'category', 'location', 'responsible',
        'serialNumber', 'supplierName', 'invoiceReference', 'notes',
      ];
      for (const field of simpleFields) {
        if (value[field] !== undefined) asset[field] = value[field];
      }
      if (value.acquisitionDate !== undefined) asset.acquisitionDate = new Date(value.acquisitionDate);
      if (value.inServiceDate !== undefined) asset.inServiceDate = new Date(value.inServiceDate);
      if (value.acquisitionCost !== undefined) asset.acquisitionCost = Number(value.acquisitionCost);
      if (value.residualValue !== undefined) asset.residualValue = Number(value.residualValue);
      if (value.usefulLifeMonths !== undefined) asset.usefulLifeMonths = Number(value.usefulLifeMonths);

      if (Number(asset.residualValue) >= Number(asset.acquisitionCost)) {
        return res.status(400).json({
          message: 'El valor residual debe ser menor que el costo de adquisición.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (new Date(asset.inServiceDate) < new Date(asset.acquisitionDate)) {
        return res.status(400).json({
          message: 'La fecha de puesta en servicio no puede ser anterior a la fecha de adquisición.',
          code: 'INVALID_DATE',
        });
      }

      asset.updatedBy = req.user._id;
      await asset.save();

      const saved = await FixedAsset.findById(asset._id).lean();
      const accMap = await assetService.accumulatedByAsset(req.company._id, [asset._id]);
      const postedMap = await assetService.postedPeriodsByAsset(req.company._id, [asset._id]);
      res.json(assetService.enrichAsset(
        saved,
        accMap.get(String(asset._id)) || null,
        postedMap.get(String(asset._id)) || [],
        currentPeriodInTimeZone(req.company.timezone)
      ));
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/depreciate — Contabilizar depreciación de un período
// ═══════════════════════════════════════════════════
router.post(
  '/:id/depreciate',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = periodSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({ message: validationMessage(error), code: 'VALIDATION_ERROR' });
      }
      const asset = await FixedAsset.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      }).lean();
      if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });

      const { depreciation, journalEntry } = await assetService.postDepreciation({
        company: req.company,
        asset,
        period: value.period,
        userId: req.user._id,
      });

      res.status(201).json({
        message: `Depreciación de ${value.period} contabilizada por ${depreciation.amount.toFixed(2)} USD (asiento ${journalEntry.number}).`,
        depreciation,
        journalEntry,
      });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/dispose — Dar de baja un activo
// ═══════════════════════════════════════════════════
router.post(
  '/:id/dispose',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = disposeSchema.validate(req.body || {}, { abortEarly: false });
      if (error) {
        return res.status(400).json({ message: validationMessage(error), code: 'VALIDATION_ERROR' });
      }
      const asset = await FixedAsset.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });
      if (asset.status === 'disposed') {
        return res.status(400).json({ message: 'El activo ya está dado de baja.', code: 'ALREADY_DISPOSED' });
      }

      const disposalDate = value.disposalDate ? new Date(value.disposalDate) : new Date();
      if (Number.isNaN(disposalDate.getTime())) {
        return res.status(400).json({ message: 'Fecha de baja inválida.', code: 'INVALID_DATE' });
      }
      if (disposalDate < new Date(asset.inServiceDate)) {
        return res.status(400).json({
          message: 'La fecha de baja no puede ser anterior a la fecha de puesta en servicio.',
          code: 'INVALID_DATE',
        });
      }

      asset.status = 'disposed';
      asset.disposalDate = disposalDate;
      asset.disposalValue = value.disposalValue !== null && value.disposalValue !== undefined
        ? Number(value.disposalValue)
        : 0;
      asset.disposalReason = value.disposalReason || '';
      asset.updatedBy = req.user._id;
      await asset.save();

      log('warn', `[${String(req.company._id).slice(-6)}] Activo ${asset.code} dado de baja por ${req.user.email}`);
      res.json({ message: `El activo ${asset.code} fue dado de baja.`, asset });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/reactivate — Reactivar activo dado de baja
// ═══════════════════════════════════════════════════
router.post(
  '/:id/reactivate',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const asset = await FixedAsset.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });
      if (asset.status !== 'disposed') {
        return res.status(400).json({ message: 'El activo ya está activo.', code: 'NOT_DISPOSED' });
      }
      asset.status = 'active';
      asset.disposalDate = undefined;
      asset.disposalValue = undefined;
      asset.disposalReason = '';
      asset.updatedBy = req.user._id;
      await asset.save();
      res.json({ message: `El activo ${asset.code} fue reactivado.`, asset });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Eliminar activo (solo sin depreciaciones)
// ═══════════════════════════════════════════════════
router.delete(
  '/:id',
  validateId,
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const asset = await FixedAsset.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!asset) return res.status(404).json({ message: 'Activo fijo no encontrado.', code: 'ASSET_NOT_FOUND' });

      const depreciationCount = await FixedAssetDepreciation.countDocuments({
        company: req.company._id,
        asset: asset._id,
      });
      if (depreciationCount > 0) {
        return res.status(400).json({
          message: 'No se puede eliminar un activo con depreciaciones contabilizadas. Puedes darlo de baja.',
          code: 'ASSET_HAS_DEPRECIATIONS',
        });
      }

      // Si existe algún asiento huérfano de depreciación, limpiarlo
      await JournalEntry.deleteMany({
        company: req.company._id,
        sourceType: 'depreciation',
        sourceId: asset._id,
        status: { $ne: 'posted' },
      }).catch(() => {});

      asset.deletedAt = new Date();
      asset.deletedBy = req.user._id;
      asset.updatedBy = req.user._id;
      await asset.save();

      log('warn', `[${String(req.company._id).slice(-6)}] Activo ${asset.code} eliminado por ${req.user.email}`);
      res.json({ message: 'Activo fijo eliminado.', id: asset._id });
    } catch (error) { next(error); }
  }
);

module.exports = router;
