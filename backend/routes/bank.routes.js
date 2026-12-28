const express = require('express');
const router = express.Router();
const multer = require('multer');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Joi = require('joi');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const BankMovement = require('../models/BankMovement');
const Invoice = require('../models/Invoice');
const { normalizeEndDate } = require('../utils/query');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

router.use(protect);
router.use(requireCompany);

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [bank] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

const parseBool = (val) => val === true || val === 'true' || val === '1';

// Parseo robusto de monto: quita $, comas de miles, maneja negativos
const parseAmount = (raw) => {
  if (raw === null || raw === undefined) return NaN;
  const cleaned = String(raw)
    .trim()
    .replace(/\s/g, '')
    .replace(/\$/g, '')
    .replace(/,/g, '');
  const num = Number(cleaned);
  return Number.isNaN(num) ? NaN : num;
};

// Parseo de fecha que intenta múltiples formatos
const parseDate = (raw) => {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  // DD/MM/YYYY o DD-MM-YYYY
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  // Fallback
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
};

// Enriquece un movimiento para la respuesta (compat con frontend)
const enrichMovement = (m) => {
  const matches = m.matchedInvoices || [];
  const matchedTotal = matches.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const amount = Number(m.amount || 0);
  const pending = Math.max(0, amount - matchedTotal);
  const isFull = matches.length > 0 && matchedTotal >= amount - 0.01;
  const isPartial = matchedTotal > 0.01 && !isFull;
  return {
    ...m,
    // Recalcular estado real (no confiar solo en campos persistidos)
    reconciled: isFull,
    partiallyReconciled: isPartial,
    // Compat: expone el primer match como `matchedInvoice` (singular)
    matchedInvoice: matches[0]?.invoice || null,
    matchedTotal: Number(matchedTotal.toFixed(2)),
    pendingAmount: Number(pending.toFixed(2)),
  };
};

// ─── Validaciones Joi ───────────────────────────────
const createMovementSchema = Joi.object({
  date: Joi.date().default(() => new Date()),
  description: Joi.string().min(1).max(500).required(),
  amount: Joi.number().min(0.01).required(),
  type: Joi.string().valid('credit', 'debit').optional(),
  reference: Joi.string().allow('').max(100).optional(),
  category: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
});

const updateMovementSchema = Joi.object({
  date: Joi.date().optional(),
  description: Joi.string().min(1).max(500).optional(),
  amount: Joi.number().min(0.01).optional(),
  type: Joi.string().valid('credit', 'debit').optional(),
  reference: Joi.string().allow('').max(100).optional(),
  category: Joi.string().allow('').max(100).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
}).min(1);

const matchSchema = Joi.object({
  invoiceId: Joi.string().required(),
  amount: Joi.number().positive().optional(),
});

// ─── Helpers de pagos en factura ────────────────────
const addInvoicePaymentFromMovement = async (inv, mov, amount, userId) => {
  const pending = Math.max(
    0,
    Number((Number(inv.total || 0) - Number(inv.paidAmount || 0)).toFixed(2))
  );
  if (amount > pending + 0.01) {
    const err = new Error(
      `El monto ($${amount.toFixed(2)}) excede lo pendiente de la factura ${inv.number || ''} ($${pending.toFixed(2)})`
    );
    err.status = 400;
    throw err;
  }
  inv.addPayment(amount, 'transfer', mov.reference || null, userId, {
    date: mov.date,
    notes: `Conciliación bancaria · movimiento ${mov._id}`,
    bankMovement: mov._id,
  });
  inv.updatedBy = userId;
  await inv.save();
};

const revertInvoicePaymentsForMovement = async (invoiceId, companyId, movementId, userId) => {
  const inv = await Invoice.findOne({ _id: invoiceId, company: companyId });
  if (!inv) return false;
  const history = inv.paymentHistory || [];
  const remaining = history.filter(
    (p) => String(p.bankMovement || '') !== String(movementId)
  );
  if (remaining.length === history.length) return false;
  inv.paymentHistory = remaining;
  inv.paidAmount = Number(
    remaining.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)
  );
  inv.updatedBy = userId;
  await inv.save();
  return true;
};

const restoreInvoicePaymentsForMovement = async (invoiceId, companyId, mov, amount, userId) => {
  if (!amount || amount <= 0) return false;
  const inv = await Invoice.findOne({ _id: invoiceId, company: companyId });
  if (!inv) return false;
  await addInvoicePaymentFromMovement(inv, mov, amount, userId);
  return true;
};

// ─── GET /summary — Totales de conciliación ──────────
router.get('/summary', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const match = { company: req.company._id, deletedAt: null };
    if (from || to) {
      match.date = {};
      if (from) match.date.$gte = new Date(from);
      if (to) match.date.$lte = normalizeEndDate(to);
    }

    const result = await BankMovement.aggregate([
      { $match: match },
      {
        $addFields: {
          __matchedTotal: {
            $sum: { $ifNull: ['$matchedInvoices.amount', []] },
          },
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                credits: { $sum: { $cond: [{ $eq: ['$type', 'credit'] }, '$amount', 0] } },
                debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amount', 0] } },
                count: { $sum: 1 },
              },
            },
          ],
          reconciled: [
            {
              $match: {
                $expr: { $gte: ['$__matchedTotal', { $subtract: ['$amount', 0.01] }] },
              },
            },
            {
              $group: {
                _id: null,
                credits: { $sum: { $cond: [{ $eq: ['$type', 'credit'] }, '$amount', 0] } },
                debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amount', 0] } },
                count: { $sum: 1 },
              },
            },
          ],
          partial: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $gt: ['$__matchedTotal', 0.01] },
                    { $lt: ['$__matchedTotal', { $subtract: ['$amount', 0.01] }] },
                  ],
                },
              },
            },
            {
              $group: {
                _id: null,
                credits: { $sum: { $cond: [{ $eq: ['$type', 'credit'] }, '$amount', 0] } },
                debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amount', 0] } },
                count: { $sum: 1 },
              },
            },
          ],
          pending: [
            { $match: { $expr: { $lte: ['$__matchedTotal', 0.01] } } },
            {
              $group: {
                _id: null,
                credits: { $sum: { $cond: [{ $eq: ['$type', 'credit'] }, '$amount', 0] } },
                debits: { $sum: { $cond: [{ $eq: ['$type', 'debit'] }, '$amount', 0] } },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]);

    const empty = { credits: 0, debits: 0, count: 0 };
    const t = result[0]?.totals?.[0] || empty;
    const r = result[0]?.reconciled?.[0] || empty;
    const pa = result[0]?.partial?.[0] || empty;
    const p = result[0]?.pending?.[0] || empty;
    const toBucket = (b) => ({
      credits: Number((b.credits || 0).toFixed(2)),
      debits: Number((b.debits || 0).toFixed(2)),
      count: b.count || 0,
    });

    res.json({
      total: {
        credits: Number((t.credits || 0).toFixed(2)),
        debits: Number((t.debits || 0).toFixed(2)),
        net: Number(((t.credits || 0) - (t.debits || 0)).toFixed(2)),
        count: t.count || 0,
      },
      reconciled: toBucket(r),
      partial: toBucket(pa),
      pending: toBucket(p),
      percentageReconciled:
        t.count > 0 ? Number((((r.count || 0) / t.count) * 100).toFixed(2)) : 0,
    });
  } catch (error) { next(error); }
});

// ─── GET / — Listar con filtros ──────────────────────
router.get('/', async (req, res, next) => {
  try {
    const {
      reconciled, partial, source, from, to,
      includeDeleted, page = 1, limit = 100,
    } = req.query;

    const filter = { company: req.company._id };
    if (!parseBool(includeDeleted)) filter.deletedAt = null;
    if (reconciled !== undefined) filter.reconciled = parseBool(reconciled);
    if (partial !== undefined) filter.partiallyReconciled = parseBool(partial);
    if (source) filter.source = source;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = normalizeEndDate(to);
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(500, Math.max(1, parseInt(limit) || 100));

    const [data, total] = await Promise.all([
      BankMovement.find(filter)
        .populate('matchedInvoices.invoice', 'number total date sriStatus')
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      BankMovement.countDocuments(filter),
    ]);

    res.json({
      data: data.map(enrichMovement),
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ─── GET /:id — Obtener un movimiento ───────────────
router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const mov = await BankMovement.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).populate('matchedInvoices.invoice', 'number total date sriStatus');

    if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });
    res.json(enrichMovement(mov.toObject()));
  } catch (error) { next(error); }
});

// ─── POST /import-csv — Importar extracto ────────────
router.post(
  '/import-csv',
  requireCompanyRole('admin', 'accountant'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: 'No se subió ningún archivo' });
      }

      const isCsv = (req.file.originalname || '').toLowerCase().endsWith('.csv') ||
        (req.file.mimetype || '').includes('csv');
      if (!isCsv) {
        return res.status(400).json({ message: 'El archivo debe ser CSV' });
      }

      const content = req.file.buffer.toString('utf-8');
      const lines = content.split(/\r?\n/).filter((l) => l.trim());

      if (lines.length > 5001) {
        return res.status(400).json({
          message: 'El CSV excede el máximo de 5000 filas por importación',
          code: 'CSV_TOO_LARGE',
        });
      }
      if (lines.length < 2) {
        return res.status(400).json({
          message: 'El CSV debe tener al menos una fila de datos',
        });
      }

      // Detectar si la primera fila es header
      const headerLine = lines[0].toLowerCase();
      const hasHeader =
        headerLine.includes('fecha') ||
        headerLine.includes('date') ||
        headerLine.includes('monto') ||
        headerLine.includes('amount');

      const startIdx = hasHeader ? 1 : 0;

      const importBatch = crypto.randomUUID();
      const movements = [];
      const errors = [];

      for (let i = startIdx; i < lines.length; i++) {
        const lineNum = i + 1;
        const cols = lines[i].split(/[,;]/).map((c) => c.trim());
        if (cols.length < 3) {
          errors.push({ row: lineNum, message: 'Se requieren al menos 3 columnas (fecha, descripción, monto)' });
          continue;
        }

        const [rawDate, rawDesc, rawAmount, rawRef] = cols;
        const date = parseDate(rawDate);
        const amount = parseAmount(rawAmount);

        if (!date) {
          errors.push({ row: lineNum, message: `Fecha inválida: "${rawDate}"` });
          continue;
        }
        if (Number.isNaN(amount)) {
          errors.push({ row: lineNum, message: `Monto inválido: "${rawAmount}"` });
          continue;
        }
        if (amount === 0) {
          errors.push({ row: lineNum, message: 'Monto no puede ser cero' });
          continue;
        }
        if (!rawDesc) {
          errors.push({ row: lineNum, message: 'Descripción vacía' });
          continue;
        }

        movements.push({
          company: req.company._id,
          date,
          description: rawDesc.trim().slice(0, 500),
          amount: Math.abs(amount),
          type: amount >= 0 ? 'credit' : 'debit',
          reference: (rawRef || '').trim().slice(0, 100) || undefined,
          source: 'csv',
          importBatch,
          sourceFile: req.file.originalname,
          importedAt: new Date(),
          importedBy: req.user._id,
        });
      }

      if (movements.length === 0) {
        return res.status(400).json({
          message: 'No se encontraron movimientos válidos en el CSV',
          errors,
        });
      }

      const created = await BankMovement.insertMany(movements);

      log('info', `[${shortId(importBatch)}] Importados ${created.length} movimientos (${errors.length} errores)`);

      res.status(201).json({
        message: `${created.length} movimientos importados`,
        count: created.length,
        errorCount: errors.length,
        errors,
        batchId: importBatch,
      });
    } catch (error) { next(error); }
  }
);

// ─── POST / — Crear movimiento manual ────────────────
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = createMovementSchema.validate(req.body, {
        abortEarly: false,
      });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      const mov = await BankMovement.create({
        company: req.company._id,
        date: value.date,
        description: value.description,
        amount: value.amount,
        type: value.type || 'credit',
        reference: value.reference || undefined,
        category: value.category || undefined,
        notes: value.notes || undefined,
        source: 'manual',
      });

      log('info', `[${shortId(mov._id)}] Movimiento manual creado: $${mov.amount}`);
      res.status(201).json(enrichMovement(mov.toObject()));
    } catch (error) { next(error); }
  }
);

// ─── POST /:id/match — Conciliar con factura(s) ──────
// Body: { invoiceId, amount? }
//   - Sin amount: concilia el pendiente total (o lo que quede en la factura)
//   - Con amount: concilia parcialmente
router.post(
  '/:id/match',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const { error, value } = matchSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }
      const invoiceId = value.invoiceId;
      if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
        return res.status(400).json({ message: 'invoiceId inválido' });
      }

      const mov = await BankMovement.findOne({
        _id: id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });

      const inv = await Invoice.findOne({
        _id: invoiceId,
        company: req.company._id,
        deletedAt: null,
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
      if (inv.status === 'cancelled' || inv.sriStatus !== 'authorized') {
        return res.status(400).json({
          message: 'Solo se pueden conciliar facturas autorizadas por el SRI.',
          code: 'INVOICE_NOT_AUTHORIZED',
        });
      }

      // Validar que el tipo de factura sea compatible con el movimiento
      if (mov.type === 'credit' && inv.type !== 'sale') {
        return res.status(400).json({
          message: 'Un depósito (credit) solo se puede conciliar con facturas de venta',
        });
      }
      if (mov.type === 'debit' && inv.type !== 'purchase') {
        return res.status(400).json({
          message: 'Un retiro (debit) solo se puede conciliar con facturas de compra',
        });
      }

      const pendingMov = mov.pendingAmount();
      const pendingInv = Math.max(
        0,
        Number((Number(inv.total || 0) - Number(inv.paidAmount || 0)).toFixed(2))
      );
      if (pendingMov <= 0.01) {
        return res.status(400).json({
          message: 'El movimiento ya está conciliado en su totalidad',
          code: 'MOVEMENT_ALREADY_RECONCILED',
        });
      }
      if (pendingInv <= 0.01) {
        return res.status(400).json({
          message: 'La factura ya está pagada en su totalidad',
          code: 'INVOICE_ALREADY_PAID',
        });
      }

      // Determinar monto a conciliar
      let matchAmount;
      if (value.amount !== undefined && value.amount !== null) {
        matchAmount = Number(value.amount);
        if (!Number.isFinite(matchAmount) || matchAmount <= 0) {
          return res.status(400).json({ message: 'Monto a conciliar inválido' });
        }
      } else {
        matchAmount = Math.min(pendingMov, pendingInv);
      }
      matchAmount = Number(matchAmount.toFixed(2));

      if (matchAmount > pendingMov + 0.01) {
        return res.status(400).json({
          message: `El monto a conciliar ($${matchAmount}) excede lo pendiente del movimiento ($${pendingMov.toFixed(2)})`,
        });
      }
      if (matchAmount > pendingInv + 0.01) {
        return res.status(400).json({
          message: `El monto a conciliar ($${matchAmount}) excede lo pendiente de la factura ($${pendingInv.toFixed(2)})`,
        });
      }

      const prevMatches = (mov.matchedInvoices || []).map((m) => ({
        invoice: m.invoice,
        invoiceNumber: m.invoiceNumber,
        amount: m.amount,
        matchedAt: m.matchedAt,
      }));

      // Usar el método del modelo (valida y actualiza)
      try {
        mov.addMatch(inv, matchAmount, req.user._id);
        await mov.save();
      } catch (err) {
        return res.status(400).json({ message: err.message });
      }

      // Registrar el pago en la factura; si falla, revertir el match
      try {
        await addInvoicePaymentFromMovement(inv, mov, matchAmount, req.user._id);
      } catch (payErr) {
        mov.matchedInvoices = prevMatches;
        try {
          await mov.save();
        } catch (rollbackErr) {
          log('error', `Rollback de match falló para movimiento ${mov._id}: ${rollbackErr.message}`);
        }
        if (payErr.status === 400) {
          return res.status(400).json({ message: payErr.message });
        }
        throw payErr;
      }

      log('info', `[${shortId(mov._id)}] Match: ${mov.number || mov._id} ↔ ${inv.number} ($${matchAmount})`);

      // Recargar con populate
      const populated = await BankMovement.findById(mov._id)
        .populate('matchedInvoices.invoice', 'number total date sriStatus');
      res.json(enrichMovement(populated.toObject()));
    } catch (error) { next(error); }
  }
);

// ─── POST /:id/unmatch — Desmarcar TODO ──────────────
router.post(
  '/:id/unmatch',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const mov = await BankMovement.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });

      const originalMatches = (mov.matchedInvoices || []).map((m) => ({
        invoice: m.invoice,
        invoiceNumber: m.invoiceNumber,
        amount: m.amount,
        matchedAt: m.matchedAt,
      }));
      const amountByInvoice = new Map();
      for (const m of originalMatches) {
        const key = String(m.invoice);
        const prev = amountByInvoice.get(key) || 0;
        amountByInvoice.set(key, Number((prev + (Number(m.amount) || 0)).toFixed(2)));
      }

      const revertedInvoices = [];
      try {
        for (const [invId, amount] of amountByInvoice.entries()) {
          const changed = await revertInvoicePaymentsForMovement(
            invId,
            req.company._id,
            mov._id,
            req.user._id
          );
          if (changed) revertedInvoices.push([invId, amount]);
        }
      } catch (revertErr) {
        for (const [invId, amount] of revertedInvoices) {
          try {
            await restoreInvoicePaymentsForMovement(
              invId,
              req.company._id,
              mov,
              amount,
              req.user._id
            );
          } catch (restoreErr) {
            log(
              'error',
              `Rollback de pago falló para factura ${invId}: ${restoreErr.message}`
            );
          }
        }
        throw revertErr;
      }

      mov.matchedInvoices = [];
      mov.reconciledBy = undefined;
      mov.reconciledAt = undefined;
      try {
        await mov.save();
      } catch (saveErr) {
        mov.matchedInvoices = originalMatches;
        for (const [invId, amount] of revertedInvoices) {
          try {
            await restoreInvoicePaymentsForMovement(
              invId,
              req.company._id,
              mov,
              amount,
              req.user._id
            );
          } catch (restoreErr) {
            log(
              'error',
              `Rollback de pago falló para factura ${invId}: ${restoreErr.message}`
            );
          }
        }
        throw saveErr;
      }

      log('info', `[${shortId(mov._id)}] Unmatch total`);
      const populated = await BankMovement.findById(mov._id)
        .populate('matchedInvoices.invoice', 'number total date');
      res.json(enrichMovement(populated.toObject()));
    } catch (error) { next(error); }
  }
);

// ─── POST /:id/unmatch/:invoiceId — Desmarcar UNA ────
router.post(
  '/:id/unmatch/:invoiceId',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID del movimiento inválido' });
      }
      if (!mongoose.Types.ObjectId.isValid(req.params.invoiceId)) {
        return res.status(400).json({ message: 'ID de factura inválido' });
      }

      const mov = await BankMovement.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });

      const toRemove = (mov.matchedInvoices || []).filter(
        (m) => m.invoice.toString() === req.params.invoiceId
      );
      if (toRemove.length === 0) {
        return res.status(404).json({
          message: 'Esa factura no estaba conciliada con este movimiento',
        });
      }
      const removedAmount = Number(
        toRemove.reduce((s, m) => s + (Number(m.amount) || 0), 0).toFixed(2)
      );

      await revertInvoicePaymentsForMovement(
        req.params.invoiceId,
        req.company._id,
        mov._id,
        req.user._id
      );

      mov.matchedInvoices = mov.matchedInvoices.filter(
        (m) => m.invoice.toString() !== req.params.invoiceId
      );
      try {
        await mov.save();
      } catch (saveErr) {
        // Revertir el pago en la factura si no se pudo guardar el movimiento
        try {
          await restoreInvoicePaymentsForMovement(
            req.params.invoiceId,
            req.company._id,
            mov,
            removedAmount,
            req.user._id
          );
        } catch (restoreErr) {
          log('error', `Rollback de pago falló para factura ${req.params.invoiceId}: ${restoreErr.message}`);
        }
        throw saveErr;
      }

      log('info', `[${shortId(mov._id)}] Unmatch de factura ${req.params.invoiceId}`);
      const populated = await BankMovement.findById(mov._id)
        .populate('matchedInvoices.invoice', 'number total date');
      res.json(enrichMovement(populated.toObject()));
    } catch (error) { next(error); }
  }
);

// ─── POST /:id/suggest — Sugerir facturas ────────────
router.post(
  '/:id/suggest',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const mov = await BankMovement.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      }).lean();
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });

      const pendingMov = mov.amount - (mov.matchedInvoices || []).reduce(
        (s, m) => s + (m.amount || 0), 0
      );
      if (pendingMov <= 0) {
        return res.json({ suggestions: [] });
      }

      // Buscar facturas candidatas del mismo tipo
      const targetType = mov.type === 'credit' ? 'sale' : 'purchase';
      const dateMin = new Date(mov.date);
      dateMin.setUTCDate(dateMin.getUTCDate() - 30);
      const dateMax = new Date(mov.date);
      dateMax.setUTCDate(dateMax.getUTCDate() + 30);

      const candidates = await Invoice.find({
        company: req.company._id,
        type: targetType,
        deletedAt: null,
        status: { $nin: ['paid', 'cancelled', 'returned'] },
        sriStatus: 'authorized',
        date: { $gte: dateMin, $lte: dateMax },
      }).limit(50).lean();

      // Puntuar usando el saldo pendiente real de cada factura
      const scored = candidates
        .map((inv) => {
          const invPending = Number(
            (
              Number(inv.total || 0) - Number(inv.paidAmount || 0)
            ).toFixed(2)
          );
          if (invPending <= 0.01) return null;

          let score = 0;
          const diff = Math.abs(invPending - pendingMov);
          const diffPct = pendingMov > 0 ? (diff / pendingMov) * 100 : 100;

          if (diff < 0.01) score += 60;                    // monto exacto
          else if (diffPct < 1) score += 40;               // ±1%
          else if (diffPct < 5) score += 20;               // ±5%
          else if (diffPct > 50) return null;              // muy lejos, descartar

          const dayDiff = Math.abs(
            (new Date(inv.date).getTime() - new Date(mov.date).getTime()) / (1000 * 60 * 60 * 24)
          );
          if (dayDiff <= 1) score += 20;
          else if (dayDiff <= 7) score += 10;
          else if (dayDiff <= 30) score += 5;

          return {
            invoice: inv,
            pending: invPending,
            score,
            amountDiff: Number(diff.toFixed(2)),
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      res.json({
        suggestions: scored.map((s) => ({
          invoiceId: s.invoice._id,
          number: s.invoice.number,
          total: s.invoice.total,
          pendingAmount: s.pending,
          date: s.invoice.date,
          status: s.invoice.status,
          score: s.score,
          amountDiff: s.amountDiff,
        })),
      });
    } catch (error) { next(error); }
  }
);

// ─── PUT /:id — Editar movimiento manual ─────────────
router.put(
  '/:id',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const mov = await BankMovement.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });
      if (mov.source !== 'manual') {
        return res.status(400).json({
          message: 'Solo se pueden editar movimientos manuales (no importados)',
        });
      }
      if (mov.reconciled || mov.partiallyReconciled || (mov.matchedInvoices || []).length > 0) {
        return res.status(400).json({
          message: 'No se puede editar un movimiento conciliado. Desmarca la conciliación primero.',
          code: 'MOVEMENT_RECONCILED',
        });
      }

      const { error, value } = updateMovementSchema.validate(req.body, {
        abortEarly: false,
      });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      const allowed = ['date', 'description', 'amount', 'type', 'reference', 'category', 'notes'];
      allowed.forEach((key) => {
        if (value[key] !== undefined) mov[key] = value[key];
      });

      await mov.save();
      log('info', `[${shortId(mov._id)}] Movimiento manual actualizado`);
      res.json(enrichMovement(mov.toObject()));
    } catch (error) { next(error); }
  }
);

// ─── DELETE /:id — Soft delete ───────────────────────
router.delete(
  '/:id',
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }
      const mov = await BankMovement.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });

      if (
        mov.reconciled ||
        mov.partiallyReconciled ||
        (mov.matchedInvoices || []).length > 0
      ) {
        return res.status(400).json({
          message: 'Desmarca la conciliación antes de eliminar el movimiento',
        });
      }

      mov.deletedAt = new Date();
      mov.deletedBy = req.user._id;
      await mov.save();

      log('info', `[${shortId(mov._id)}] Movimiento eliminado (soft)`);
      res.json({ message: 'Movimiento eliminado' });
    } catch (error) { next(error); }
  }
);

// ─── DELETE /batch/:batchId — Deshacer import ────────
router.delete(
  '/batch/:batchId',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { batchId } = req.params;
      if (!batchId) return res.status(400).json({ message: 'batchId requerido' });

      // Verificar que existan movimientos en ese lote
      const movements = await BankMovement.find({
        company: req.company._id,
        importBatch: batchId,
        deletedAt: null,
      });

      if (movements.length === 0) {
        return res.status(404).json({ message: 'No hay movimientos en ese lote' });
      }

      // No permitir deshacer si alguno está conciliado (total o parcialmente)
      const reconciled = movements.filter(
        (m) => m.reconciled || m.partiallyReconciled || (m.matchedInvoices || []).length > 0
      );
      if (reconciled.length > 0) {
        return res.status(400).json({
          message: `${reconciled.length} movimiento(s) del lote están conciliados. Desmárcalos primero.`,
        });
      }

      await BankMovement.updateMany(
        { _id: { $in: movements.map((m) => m._id) } },
        {
          $set: {
            deletedAt: new Date(),
            deletedBy: req.user._id,
          },
        }
      );

      log('info', `[${shortId(batchId)}] Lote deshecho: ${movements.length} movimientos`);
      res.json({ message: `${movements.length} movimientos eliminados del lote` });
    } catch (error) { next(error); }
  }
);

module.exports = router;