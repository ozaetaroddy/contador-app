const express = require('express');
const router = express.Router();
const multer = require('multer');
const crypto = require('crypto');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const BankMovement = require('../models/BankMovement');
const Invoice = require('../models/Invoice');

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
  const matchedTotal = (m.matchedInvoices || []).reduce(
    (s, x) => s + (Number(x.amount) || 0),
    0
  );
  const pending = Math.max(0, Number(m.amount || 0) - matchedTotal);
  return {
    ...m,
    // Compat: expone el primer match como `matchedInvoice` (singular)
    matchedInvoice: m.matchedInvoices?.[0]?.invoice || null,
    matchedTotal: Number(matchedTotal.toFixed(2)),
    pendingAmount: Number(pending.toFixed(2)),
  };
};

// ─── GET /summary — Totales de conciliación ──────────
router.get('/summary', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const match = { company: req.company._id, deletedAt: null };
    if (from || to) {
      match.date = {};
      if (from) match.date.$gte = new Date(from);
      if (to) match.date.$lte = new Date(to);
    }

    const result = await BankMovement.aggregate([
      { $match: match },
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
            { $match: { reconciled: true } },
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
            { $match: { reconciled: false } },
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
    const p = result[0]?.pending?.[0] || empty;

    res.json({
      total: {
        credits: Number((t.credits || 0).toFixed(2)),
        debits: Number((t.debits || 0).toFixed(2)),
        net: Number(((t.credits || 0) - (t.debits || 0)).toFixed(2)),
        count: t.count || 0,
      },
      reconciled: {
        credits: Number((r.credits || 0).toFixed(2)),
        debits: Number((r.debits || 0).toFixed(2)),
        count: r.count || 0,
      },
      pending: {
        credits: Number((p.credits || 0).toFixed(2)),
        debits: Number((p.debits || 0).toFixed(2)),
        count: p.count || 0,
      },
      percentageReconciled:
        t.count > 0 ? Number(((r.count / t.count) * 100).toFixed(2)) : 0,
    });
  } catch (error) { next(error); }
});

// ─── GET / — Listar con filtros ──────────────────────
router.get('/', async (req, res, next) => {
  try {
    const {
      reconciled, source, from, to, warehouse,
      includeDeleted, page = 1, limit = 100,
    } = req.query;

    const filter = { company: req.company._id };
    if (!parseBool(includeDeleted)) filter.deletedAt = null;
    if (reconciled !== undefined) filter.reconciled = parseBool(reconciled);
    if (source) filter.source = source;
    if (warehouse) filter.warehouse = warehouse;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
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

      const { invoiceId, amount } = req.body;
      if (!invoiceId || !mongoose.Types.ObjectId.isValid(invoiceId)) {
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
      });
      if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });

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

      // Verificar que no esté ya conciliado con la misma factura
      const already = (mov.matchedInvoices || []).find(
        (m) => m.invoice.toString() === invoiceId
      );
      if (already) {
        return res.status(400).json({
          message: 'Ese movimiento ya está conciliado con esa factura',
        });
      }

      // Determinar monto a conciliar
      let matchAmount;
      if (amount !== undefined && amount !== null) {
        matchAmount = Number(amount);
        if (isNaN(matchAmount) || matchAmount <= 0) {
          return res.status(400).json({ message: 'Monto a conciliar inválido' });
        }
      } else {
        // Sin monto: conciliar el pendiente del movimiento (o el total de la factura, el menor)
        const pendingMov = mov.pendingAmount();
        const pendingInv = Number(inv.total || 0);
        matchAmount = Math.min(pendingMov, pendingInv);
      }

      if (matchAmount > mov.pendingAmount() + 0.01) {
        return res.status(400).json({
          message: `El monto a conciliar ($${matchAmount}) excede lo pendiente del movimiento ($${mov.pendingAmount().toFixed(2)})`,
        });
      }

      // Usar el método del modelo (valida y actualiza)
      try {
        mov.addMatch(inv, matchAmount, req.user._id);
      } catch (err) {
        return res.status(400).json({ message: err.message });
      }

      await mov.save();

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

      mov.matchedInvoices = [];
      mov.reconciledBy = undefined;
      mov.reconciledAt = undefined;
      await mov.save();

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

      const before = mov.matchedInvoices.length;
      mov.matchedInvoices = mov.matchedInvoices.filter(
        (m) => m.invoice.toString() !== req.params.invoiceId
      );
      if (mov.matchedInvoices.length === before) {
        return res.status(404).json({
          message: 'Esa factura no estaba conciliada con este movimiento',
        });
      }
      await mov.save();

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
      dateMin.setDate(dateMin.getDate() - 30);
      const dateMax = new Date(mov.date);
      dateMax.setDate(dateMax.getDate() + 30);

      const candidates = await Invoice.find({
        company: req.company._id,
        type: targetType,
        status: { $nin: ['paid', 'cancelled'] },
        date: { $gte: dateMin, $lte: dateMax },
      }).limit(50).lean();

      // Puntuar
      const scored = candidates
        .map((inv) => {
          let score = 0;
          const diff = Math.abs((inv.total || 0) - pendingMov);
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

          return { invoice: inv, score, amountDiff: Number(diff.toFixed(2)) };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      res.json({
        suggestions: scored.map((s) => ({
          invoiceId: s.invoice._id,
          number: s.invoice.number,
          total: s.invoice.total,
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

      const allowed = ['date', 'description', 'amount', 'type', 'reference', 'category', 'notes'];
      allowed.forEach((key) => {
        if (req.body[key] !== undefined) mov[key] = req.body[key];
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

      if (mov.reconciled) {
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

      // No permitir deshacer si alguno está conciliado
      const reconciled = movements.filter((m) => m.reconciled);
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