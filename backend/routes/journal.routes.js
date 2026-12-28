const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const JournalEntry = require('../models/JournalEntry');
const Account = require('../models/Account');
const Sequence = require('../models/Sequence');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [journal] ${msg}`);
};
const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limit ──────────────────────────────────────
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 300,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiadas creaciones de asientos. Espera 1 hora.', code: 'RATE_LIMIT_CREATE' },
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

// ─── Schemas Joi ────────────────────────────────────
// 🔧 FIX 18 + 19: cada línea debe tener débito O crédito (no ambos, no ninguno)
const lineSchema = Joi.object({
  account: Joi.string().required(),
  debit: Joi.number().min(0).default(0),
  credit: Joi.number().min(0).default(0),
  memo: Joi.string().allow('').max(300).optional(),
}).custom((line, helpers) => {
  const d = Number(line.debit) || 0;
  const c = Number(line.credit) || 0;
  if (d > 0 && c > 0) {
    return helpers.error('any.custom', { message: 'La línea no puede tener débito y crédito a la vez' });
  }
  if (d === 0 && c === 0) {
    return helpers.error('any.custom', { message: 'La línea debe tener débito o crédito mayor a cero' });
  }
  return line;
});

// 🔧 FIX 24 + 25: maxlength en description y reference
const baseFields = {
  date: Joi.date().required(),
  description: Joi.string().min(3).max(500).required(),
  reference: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  lines: Joi.array().items(lineSchema).min(2).max(200).required(),
  // 🔧 FIX 26: campos de origen
  sourceType: Joi.string()
    .valid(
      'invoice_sale', 'invoice_purchase', 'credit_note', 'debit_note',
      'retention', 'remission_guide', 'payroll',
      'adjustment', 'opening', 'closing', 'manual'
    )
    .default('manual'),
  sourceId: Joi.string().optional(),
  sourceNumber: Joi.string().allow('').max(50).optional(),
  // 🔧 FIX 27: campos del modelo
  isAdjustment: Joi.boolean().optional(),
  attachmentUrl: Joi.string().allow('').max(500).optional(),
  tags: Joi.array().items(Joi.string().max(50)).optional(),
};

const createSchema = Joi.object(baseFields);

const updateSchema = Joi.object({
  date: Joi.date().optional(),
  description: Joi.string().min(3).max(500).optional(),
  reference: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  lines: Joi.array().items(lineSchema).min(2).max(200).optional(),
  isAdjustment: Joi.boolean().optional(),
  attachmentUrl: Joi.string().allow('').max(500).optional(),
  tags: Joi.array().items(Joi.string().max(50)).optional(),
}).min(1);

// ─── Helpers ────────────────────────────────────────
const calculateTotals = (lines) => {
  let totalDebit = 0;
  let totalCredit = 0;
  lines.forEach((l) => {
    totalDebit += Number(l.debit || 0);
    totalCredit += Number(l.credit || 0);
  });
  return {
    totalDebit: Number(totalDebit.toFixed(2)),
    totalCredit: Number(totalCredit.toFixed(2)),
  };
};

// 🔧 FIX 5 + 6 + 7: validar cuentas (pertenecen a company, existen, son postables, son ObjectId válidos)
const resolveAccounts = async (lines, companyId) => {
  // Validar todos los IDs primero
  for (const l of lines) {
    if (!mongoose.Types.ObjectId.isValid(l.account)) {
      throw new Error(`ID de cuenta inválido: ${l.account}`);
    }
  }

  const ids = lines.map((l) => l.account);
  const accounts = await Account.find({
    _id: { $in: ids },
    company: companyId,
  });

  const accMap = new Map(accounts.map((a) => [a._id.toString(), a]));

  // Verificar que TODAS las cuentas existan y pertenezcan a la empresa
  const missing = [];
  const notPostable = [];
  for (const l of lines) {
    const acc = accMap.get(l.account);
    if (!acc) {
      missing.push(l.account);
      continue;
    }
    if (acc.isPostable === false) {
      notPostable.push(`${acc.code} - ${acc.name}`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Las siguientes cuentas no existen o no pertenecen a esta empresa: ${missing.join(', ')}`
    );
  }
  if (notPostable.length > 0) {
    throw new Error(
      `Las siguientes cuentas son de grupo (no postables): ${notPostable.join(', ')}. Usa cuentas de detalle (nivel 3+).`
    );
  }

  // Devolver líneas enriquecidas
  return lines.map((l) => {
    const acc = accMap.get(l.account);
    return {
      account: acc._id,
      accountCode: acc.code,
      accountName: acc.name,
      debit: Number(l.debit || 0),
      credit: Number(l.credit || 0),
      memo: l.memo,
    };
  });
};

// 🔧 FIX 1 + 2: usar Sequence.nextFor + format()
const generateEntryNumber = async (company) => {
  const seq = await Sequence.nextFor(company, 'ASIENTO', {
    // userId se agrega en el llamador si lo tienes
  });
  return seq.format(); // "AST-000001"
};

// ═══════════════════════════════════════════════════
// GET /trial-balance — Balance de comprobación
// ═══════════════════════════════════════════════════
// 🔧 FIX 16: nuevo endpoint
router.get('/trial-balance', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const fromDate = from ? new Date(from) : new Date(new Date().getFullYear(), 0, 1);
    const toDate = to ? new Date(to) : new Date();
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      return res.status(400).json({ message: 'Fechas inválidas' });
    }

    const balances = await JournalEntry.aggregate([
      {
        $match: {
          company: new mongoose.Types.ObjectId(req.company._id),
          status: 'posted',
          deletedAt: null,
          date: { $gte: fromDate, $lte: toDate },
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
          balance: { $round: [{ $subtract: ['$debit', '$credit'] }, 2] },
        },
      },
      { $sort: { code: 1 } },
    ]);

    const totalDebit = balances.reduce((s, b) => s + b.debit, 0);
    const totalCredit = balances.reduce((s, b) => s + b.credit, 0);

    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      period: { from: fromDate, to: toDate },
      accounts: balances,
      totals: {
        debit: Number(totalDebit.toFixed(2)),
        credit: Number(totalCredit.toFixed(2)),
        isBalanced: Math.abs(totalDebit - totalCredit) < 0.01,
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /ledger/:accountId — Libro mayor de una cuenta
// ═══════════════════════════════════════════════════
// 🔧 FIX 17: nuevo endpoint
router.get('/ledger/:accountId', validateId('accountId'), async (req, res, next) => {
  try {
    const account = await Account.findOne({
      _id: req.params.accountId,
      company: req.company._id,
    }).lean();
    if (!account) return res.status(404).json({ message: 'Cuenta no encontrada' });

    const { from, to, page = 1, limit = 100 } = req.query;
    const fromDate = from ? new Date(from) : new Date(new Date().getFullYear(), 0, 1);
    const toDate = to ? new Date(to) : new Date();

    const match = {
      company: new mongoose.Types.ObjectId(req.company._id),
      status: 'posted',
      deletedAt: null,
      date: { $gte: fromDate, $lte: toDate },
      'lines.account': new mongoose.Types.ObjectId(req.params.accountId),
    };

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(500, Math.max(1, parseInt(limit) || 100));

    const [entries, total, agg] = await Promise.all([
      JournalEntry.aggregate([
        { $match: match },
        {
          $project: {
            number: 1,
            date: 1,
            description: 1,
            reference: 1,
            sourceType: 1,
            sourceNumber: 1,
            lines: {
              $filter: {
                input: '$lines',
                as: 'line',
                cond: { $eq: ['$$line.account', new mongoose.Types.ObjectId(req.params.accountId)] },
              },
            },
          },
        },
        { $unwind: '$lines' },
        {
          $project: {
            number: 1,
            date: 1,
            description: 1,
            reference: 1,
            sourceType: 1,
            sourceNumber: 1,
            debit: '$lines.debit',
            credit: '$lines.credit',
            memo: '$lines.memo',
          },
        },
        { $sort: { date: 1, _id: 1 } },
        { $skip: (pageNum - 1) * limitNum },
        { $limit: limitNum },
      ]),
      JournalEntry.countDocuments(match),
      JournalEntry.aggregate([
        { $match: match },
        { $unwind: '$lines' },
        { $match: { 'lines.account': new mongoose.Types.ObjectId(req.params.accountId) } },
        {
          $group: {
            _id: null,
            debit: { $sum: '$lines.debit' },
            credit: { $sum: '$lines.credit' },
          },
        },
      ]),
    ]);

    // Calcular saldo corrido
    let runningBalance = 0;
    const isDebitNature = account.nature === 'debit' && !account.isContraAccount;
    const isCreditNature = account.nature === 'credit' || account.isContraAccount;
    const movements = entries.map((e) => {
      if (isDebitNature) runningBalance += (e.debit || 0) - (e.credit || 0);
      else runningBalance += (e.credit || 0) - (e.debit || 0);
      return { ...e, runningBalance: Number(runningBalance.toFixed(2)) };
    });

    const totals = agg[0] || { debit: 0, credit: 0 };
    const balance = isDebitNature
      ? totals.debit - totals.credit
      : totals.credit - totals.debit;

    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({
      account: {
        _id: account._id,
        code: account.code,
        name: account.name,
        type: account.type,
        nature: account.nature,
        isContraAccount: account.isContraAccount,
      },
      period: { from: fromDate, to: toDate },
      movements,
      totals: {
        debit: Number((totals.debit || 0).toFixed(2)),
        credit: Number((totals.credit || 0).toFixed(2)),
        balance: Number(balance.toFixed(2)),
      },
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST / — Crear asiento (con estado 'posted' por defecto)
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  createLimiter,
  audit('Crear asiento'),
  async (req, res, next) => {
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Validar partida doble
      const totals = calculateTotals(value.lines);
      if (Math.abs(totals.totalDebit - totals.totalCredit) > 0.01) {
        return res.status(400).json({
          message: `El asiento no está balanceado: débito $${totals.totalDebit} ≠ crédito $${totals.totalCredit}`,
          code: 'UNBALANCED',
        });
      }

      // Validar cuentas y enriquecer líneas
      let enrichedLines;
      try {
        enrichedLines = await resolveAccounts(value.lines, req.company._id);
      } catch (accErr) {
        return res.status(400).json({ message: accErr.message, code: 'ACCOUNT_ERROR' });
      }

      // Validar sourceId si viene
      if (value.sourceId && !mongoose.Types.ObjectId.isValid(value.sourceId)) {
        return res.status(400).json({ message: 'sourceId inválido', code: 'INVALID_SOURCE_ID' });
      }

      // Un asiento manual no puede atribuirse a un documento automático del sistema.
      const allowedManualSources = ['manual', 'adjustment', 'opening', 'closing'];
      const manualSourceType = allowedManualSources.includes(value.sourceType)
        ? value.sourceType
        : 'manual';
      const manualSourceId =
        allowedManualSources.includes(value.sourceType) && value.sourceId
          ? value.sourceId
          : undefined;

      // Número secuencial
      const number = await generateEntryNumber(req.company);

      // 🔧 FIX 4: crear con status 'posted' por defecto (aparece en reportes)
      const entry = await JournalEntry.create({
        company: req.company._id,
        number,
        date: value.date,
        description: value.description,
        reference: value.reference,
        notes: value.notes,
        lines: enrichedLines,
        totalDebit: totals.totalDebit,
        totalCredit: totals.totalCredit,
        sourceType: manualSourceType,
        sourceId: manualSourceId,
        sourceNumber: value.sourceNumber,
        isAdjustment: value.isAdjustment || manualSourceType === 'adjustment',
        attachmentUrl: value.attachmentUrl,
        tags: value.tags,
        autoGenerated: false,
        status: 'posted', // 🔧 FIX 4 crítico
        postedAt: new Date(),
        postedBy: req.user._id,
        createdBy: req.user._id,
      });

      log(
        'info',
        `Asiento ${number} creado: $${totals.totalDebit} · ${enrichedLines.length} líneas · status=posted`
      );

      res.status(201).json(entry);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe un asiento con ese número' });
      }
      if (error.message?.includes('balanceado') || error.message?.includes('no puede')) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// GET / — Listar asientos
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const {
      from, to, status, sourceType, account,
      includeVoided, page = 1, limit = 50,
    } = req.query;

    const filter = { company: req.company._id };
    // 🔧 FIX 10: excluir eliminados/voided por defecto
    if (includeVoided !== 'true') filter.deletedAt = null;
    if (status) filter.status = status;
    if (sourceType) filter.sourceType = sourceType;
    if (account) {
      if (!mongoose.Types.ObjectId.isValid(account)) {
        return res.status(400).json({ message: 'account inválido' });
      }
      filter['lines.account'] = account;
    }
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const [data, total] = await Promise.all([
      JournalEntry.find(filter)
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      JournalEntry.countDocuments(filter),
    ]);

    res.json({
      data,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener un asiento
// ═══════════════════════════════════════════════════
// 🔧 FIX 12: nuevo endpoint
router.get('/:id', validateId(), async (req, res, next) => {
  try {
    const entry = await JournalEntry.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).populate('reversalOf', 'number date description')
      .populate('reversedBy', 'number date description')
      .populate('postedBy', 'name email')
      .populate('createdBy', 'name email');

    if (!entry) return res.status(404).json({ message: 'Asiento no encontrado' });
    res.json(entry);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// PUT /:id — Editar asiento (solo si es draft)
// ═══════════════════════════════════════════════════
// 🔧 FIX 13: nuevo endpoint + solo drafts editables
router.put(
  '/:id',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Editar asiento'),
  async (req, res, next) => {
    try {
      const entry = await JournalEntry.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!entry) return res.status(404).json({ message: 'Asiento no encontrado' });

      // 🔧 FIX 9: solo draft es editable
      const check = typeof entry.canBeEdited === 'function' ? entry.canBeEdited() : null;
      if (check && !check.canEdit) {
        return res.status(400).json({ message: check.reason, code: 'CANNOT_EDIT' });
      }
      if (entry.status === 'posted') {
        return res.status(400).json({
          message: 'El asiento está contabilizado. Debe reversarse para modificarlo.',
          code: 'POSTED_IMMUTABLE',
        });
      }
      if (entry.status === 'voided') {
        return res.status(400).json({ message: 'El asiento está anulado', code: 'VOIDED' });
      }

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Si vienen líneas, validar partida doble y cuentas
      if (value.lines) {
        const totals = calculateTotals(value.lines);
        if (Math.abs(totals.totalDebit - totals.totalCredit) > 0.01) {
          return res.status(400).json({
            message: `El asiento no está balanceado: débito $${totals.totalDebit} ≠ crédito $${totals.totalCredit}`,
            code: 'UNBALANCED',
          });
        }

        try {
          value.lines = await resolveAccounts(value.lines, req.company._id);
        } catch (accErr) {
          return res.status(400).json({ message: accErr.message, code: 'ACCOUNT_ERROR' });
        }

        entry.totalDebit = totals.totalDebit;
        entry.totalCredit = totals.totalCredit;
      }

      // Whitelist
      const allowedFields = [
        'date', 'description', 'reference', 'notes', 'lines',
        'isAdjustment', 'attachmentUrl', 'tags',
      ];
      allowedFields.forEach((f) => {
        if (value[f] !== undefined) entry[f] = value[f];
      });
      entry.updatedBy = req.user._id;
      await entry.save();

      log('info', `Asiento ${entry.number} actualizado`);
      res.json(entry);
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/post — Contabilizar un draft
// ═══════════════════════════════════════════════════
// 🔧 FIX 14: nuevo endpoint
router.post(
  '/:id/post',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Contabilizar asiento'),
  async (req, res, next) => {
    try {
      const entry = await JournalEntry.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!entry) return res.status(404).json({ message: 'Asiento no encontrado' });

      if (typeof entry.canBePosted === 'function') {
        const check = entry.canBePosted();
        if (!check.canPost) {
          return res.status(400).json({ message: check.reason, code: 'CANNOT_POST' });
        }
      } else {
        if (entry.status === 'posted') {
          return res.status(400).json({ message: 'Ya está contabilizado', code: 'ALREADY_POSTED' });
        }
        if (entry.status === 'voided') {
          return res.status(400).json({ message: 'Está anulado', code: 'VOIDED' });
        }
      }

      if (typeof entry.post === 'function') {
        entry.post(req.user._id);
      } else {
        entry.status = 'posted';
        entry.postedAt = new Date();
        entry.postedBy = req.user._id;
      }
      entry.updatedBy = req.user._id;
      await entry.save();

      log('info', `Asiento ${entry.number} contabilizado`);
      res.json({ message: 'Asiento contabilizado', entry });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/void — Anular con reversión
// ═══════════════════════════════════════════════════
// 🔧 FIX 15: nuevo endpoint con trazabilidad
router.post(
  '/:id/void',
  validateId(),
  requireCompanyRole('admin'),
  audit('Anular asiento'),
  async (req, res, next) => {
    try {
      const entry = await JournalEntry.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!entry) return res.status(404).json({ message: 'Asiento no encontrado' });

      const reason = (req.body?.reason || '').trim();
      if (!reason || reason.length < 3) {
        return res.status(400).json({
          message: 'Debes indicar un motivo para anular el asiento (mínimo 3 caracteres)',
          code: 'MISSING_REASON',
        });
      }

      if (entry.status === 'voided') {
        return res.status(400).json({ message: 'El asiento ya está anulado', code: 'ALREADY_VOIDED' });
      }
      if (entry.status !== 'posted') {
        return res.status(400).json({
          message: 'Solo se pueden anular asientos contabilizados. Elimínalo si es draft.',
          code: 'NOT_POSTED',
        });
      }

      // Usar void() del modelo si existe (devuelve datos para reversión)
      let reversalData;
      if (typeof entry.void === 'function') {
        try {
          reversalData = entry.void(reason, req.user._id);
        } catch (err) {
          return res.status(400).json({ message: err.message });
        }
      } else {
        // Fallback manual
        entry.status = 'voided';
        entry.voidReason = reason;
        entry.deletedAt = new Date();
        entry.deletedBy = req.user._id;
        reversalData = {
          company: entry.company,
          date: new Date(),
          description: `Reversión de asiento ${entry.number}: ${reason}`,
          reference: entry.number,
          reversalOf: entry._id,
          sourceType: 'adjustment',
          autoGenerated: true,
          lines: entry.lines.map((l) => ({
            account: l.account,
            accountCode: l.accountCode,
            accountName: l.accountName,
            debit: l.credit,
            credit: l.debit,
            memo: `Reversión: ${l.memo || l.accountName}`,
          })),
          totalDebit: entry.totalCredit,
          totalCredit: entry.totalDebit,
          status: 'posted',
          postedAt: new Date(),
          postedBy: req.user._id,
          createdBy: req.user._id,
        };
      }
      // Crear primero el asiento de reversión y luego persistir la anulación
      // del original. Si falla el guardado del original, se elimina la reversión.
      const reversalNumber = await generateEntryNumber(req.company);
      const reversal = await JournalEntry.create({
        ...reversalData,
        number: reversalNumber,
      });

      entry.reversedBy = reversal._id;
      entry.updatedBy = req.user._id;
      try {
        await entry.save();
      } catch (saveErr) {
        await JournalEntry.deleteOne({ _id: reversal._id }).catch(() => {});
        throw saveErr;
      }

      log(
        'warn',
        `Asiento ${entry.number} anulado · reversión ${reversalNumber} · motivo: ${reason}`
      );

      res.json({
        message: 'Asiento anulado y reversión creada',
        original: { _id: entry._id, number: entry.number, status: entry.status },
        reversal: { _id: reversal._id, number: reversal.number },
      });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Eliminar asiento (solo draft, no posted)
// ═══════════════════════════════════════════════════
// 🔧 FIX 8: delete solo para drafts (posted debe reversarse)
router.delete(
  '/:id',
  validateId(),
  requireCompanyRole('admin'),
  audit('Eliminar asiento'),
  async (req, res, next) => {
    try {
      const entry = await JournalEntry.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!entry) return res.status(404).json({ message: 'Asiento no encontrado' });

      if (entry.status === 'posted') {
        return res.status(400).json({
          message: 'No se puede eliminar un asiento contabilizado. Usa POST /:id/void para reversarlo.',
          code: 'POSTED_IMMUTABLE',
        });
      }
      if (entry.status === 'voided') {
        return res.status(400).json({
          message: 'El asiento ya está anulado',
          code: 'ALREADY_VOIDED',
        });
      }

      await entry.deleteOne();
      log('warn', `Asiento ${entry.number} eliminado (era draft)`);
      res.json({ message: 'Asiento eliminado' });
    } catch (error) { next(error); }
  }
);

module.exports = router;