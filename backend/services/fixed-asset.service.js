const mongoose = require('mongoose');

const Account = require('../models/Account');
const JournalEntry = require('../models/JournalEntry');
const Sequence = require('../models/Sequence');
const FixedAsset = require('../models/FixedAsset');
const FixedAssetDepreciation = require('../models/FixedAssetDepreciation');
const { currentPeriodInTimeZone, pad2 } = require('./tax-calendar.service');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [fixed-assets] ${msg}`);
};

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

// ─── Períodos (YYYY-MM) ───────────────────────────────
function periodFromDate(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

function periodIndex(period) {
  const [y, m] = String(period).split('-').map(Number);
  return y * 12 + (m - 1);
}

function indexToPeriod(index) {
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${y}-${pad2(m)}`;
}

/** Último día del período (UTC, 23:59:59.999). */
function periodEndDate(period) {
  const [y, m] = String(period).split('-').map(Number);
  return new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
}

function startPeriodOf(asset) {
  return periodFromDate(asset.inServiceDate || asset.acquisitionDate);
}

function endPeriodOf(asset) {
  const start = startPeriodOf(asset);
  const months = Number(asset.usefulLifeMonths || 0);
  if (!PERIOD_RE.test(start) || months <= 0) return '';
  return indexToPeriod(periodIndex(start) + months - 1);
}

function isValidPeriod(period) {
  return PERIOD_RE.test(String(period || ''));
}

// ─── Cálculo de depreciación (línea recta mensual) ────
function depreciableBase(asset) {
  return round2(Math.max(0, Number(asset.acquisitionCost || 0) - Number(asset.residualValue || 0)));
}

function monthlyAmount(asset) {
  const months = Number(asset.usefulLifeMonths || 0);
  if (months <= 0) return 0;
  return round2(depreciableBase(asset) / months);
}

/**
 * Monto planificado para un período. La última cuota absorbe el ajuste
 * de redondeo para que la suma total sea exactamente la base depreciable.
 */
function plannedAmountForPeriod(asset, period) {
  if (!isValidPeriod(period)) return 0;
  const months = Number(asset.usefulLifeMonths || 0);
  if (months <= 0) return 0;
  const start = startPeriodOf(asset);
  if (!isValidPeriod(start)) return 0;

  const offset = periodIndex(period) - periodIndex(start);
  if (offset < 0 || offset >= months) return 0;

  const base = depreciableBase(asset);
  const monthly = round2(base / months);
  if (offset === months - 1) {
    return Math.max(0, round2(base - monthly * (months - 1)));
  }
  return Math.min(monthly, base);
}

/**
 * Construye la tabla de depreciación del activo combinando el plan
 * con los registros efectivamente contabilizados.
 */
function buildSchedule(asset, postedList = []) {
  const months = Number(asset.usefulLifeMonths || 0);
  const start = startPeriodOf(asset);
  if (months <= 0 || !isValidPeriod(start)) return [];

  const postedByPeriod = new Map(postedList.map((p) => [p.period, p]));
  const startIdx = periodIndex(start);
  const cost = Number(asset.acquisitionCost || 0);

  let accumulated = 0;
  const rows = [];
  for (let i = 0; i < months; i += 1) {
    const period = indexToPeriod(startIdx + i);
    const planned = plannedAmountForPeriod(asset, period);
    const record = postedByPeriod.get(period);
    const amount = record ? round2(record.amount) : planned;
    const opening = round2(accumulated);
    accumulated = round2(accumulated + amount);
    rows.push({
      period,
      date: periodEndDate(period),
      opening,
      amount,
      accumulated,
      bookValue: round2(Math.max(0, cost - accumulated)),
      plannedAmount: planned,
      status: record ? 'posted' : 'pending',
      depreciationId: record?._id || null,
      journalEntry: record?.journalEntry || null,
      postedAt: record?.createdAt || null,
    });
  }
  return rows;
}

/**
 * Devuelve el siguiente período pendiente de depreciar (o null si ya
 * completó su vida útil / no ha iniciado).
 */
function nextPendingPeriod(asset, postedPeriods = [], todayPeriod = '') {
  const start = startPeriodOf(asset);
  const end = endPeriodOf(asset);
  if (!isValidPeriod(start) || !isValidPeriod(end)) return null;
  if (asset.status === 'disposed') return null;
  const posted = new Set(postedPeriods);
  const startIdx = periodIndex(start);
  const endIdx = periodIndex(end);
  for (let idx = startIdx; idx <= endIdx; idx += 1) {
    const p = indexToPeriod(idx);
    if (posted.has(p)) continue;
    if (todayPeriod && periodIndex(p) > periodIndex(todayPeriod)) {
      // El período aún no llega; lo devolvemos igual como referencia si
      // todos los anteriores ya están contabilizados.
      return p;
    }
    return p;
  }
  return null;
}

// ─── Consultas auxiliares ─────────────────────────────
async function accumulatedByAsset(companyId, assetIds = null) {
  const match = { company: new mongoose.Types.ObjectId(companyId) };
  if (Array.isArray(assetIds)) {
    match.asset = { $in: assetIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }
  const rows = await FixedAssetDepreciation.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$asset',
        accumulated: { $sum: '$amount' },
        count: { $sum: 1 },
        lastPeriod: { $max: '$period' },
      },
    },
  ]);
  const map = new Map();
  for (const r of rows) {
    map.set(String(r._id), {
      accumulated: round2(r.accumulated || 0),
      count: r.count || 0,
      lastPeriod: r.lastPeriod || null,
    });
  }
  return map;
}

async function postedPeriodsByAsset(companyId, assetIds = []) {
  if (!assetIds.length) return new Map();
  const rows = await FixedAssetDepreciation.find({
    company: companyId,
    asset: { $in: assetIds },
  })
    .select('asset period')
    .lean();
  const map = new Map();
  for (const r of rows) {
    const key = String(r.asset);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r.period);
  }
  return map;
}

/** Enriquecer un activo con acumulados, valor neto y próximo período. */
function enrichAsset(asset, accInfo = null, postedPeriods = [], todayPeriod = '') {
  const base = depreciableBase(asset);
  const accumulated = round2(accInfo?.accumulated || 0);
  const cost = Number(asset.acquisitionCost || 0);
  const bookValue = round2(Math.max(0, cost - accumulated));
  const monthly = monthlyAmount(asset);
  const fullyDepreciated = asset.status === 'active' && accumulated >= base - 0.005;
  return {
    ...asset,
    startPeriod: startPeriodOf(asset),
    endPeriod: endPeriodOf(asset),
    depreciableBase: base,
    monthlyDepreciation: monthly,
    accumulatedDepreciation: accumulated,
    bookValue,
    progress: base > 0 ? Math.min(100, round2((accumulated / base) * 100)) : 0,
    fullyDepreciated,
    lastDepreciatedPeriod: accInfo?.lastPeriod || null,
    depreciationCount: accInfo?.count || 0,
    nextPendingPeriod: fullyDepreciated
      ? null
      : nextPendingPeriod(asset, postedPeriods, todayPeriod),
  };
}

/** Detalle completo de un activo con su tabla de depreciación. */
async function getAssetDetail(company, asset) {
  const companyId = company._id || company;
  const [depreciations, accMap] = await Promise.all([
    FixedAssetDepreciation.find({ company: companyId, asset: asset._id })
      .sort({ period: 1 })
      .populate('journalEntry', 'number date description status')
      .populate('createdBy', 'name email')
      .lean(),
    accumulatedByAsset(companyId, [asset._id]),
  ]);

  const schedule = buildSchedule(asset, depreciations);
  const todayPeriod = currentPeriodInTimeZone(company.timezone);
  const summary = enrichAsset(
    asset,
    accMap.get(String(asset._id)) || null,
    depreciations.map((d) => d.period),
    todayPeriod
  );

  return {
    ...summary,
    schedule,
    depreciations,
  };
}

// ─── Código secuencial del activo ─────────────────────
async function nextAssetCode(companyId) {
  const assets = await FixedAsset.find({
    company: companyId,
    code: { $regex: /^AF-\d+$/ },
  })
    .select('code')
    .lean();
  let max = 0;
  for (const a of assets) {
    const n = parseInt(String(a.code).replace(/^AF-/, ''), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `AF-${String(max + 1).padStart(4, '0')}`;
}

// ─── Contabilización de la depreciación ───────────────
async function postDepreciation({ company, asset, period, userId }) {
  if (!asset) throw httpError(404, 'Activo fijo no encontrado.', 'ASSET_NOT_FOUND');
  const companyId = company._id || company;

  if (!isValidPeriod(period)) {
    throw httpError(400, 'El período debe tener el formato YYYY-MM (ej. 2026-01).', 'INVALID_PERIOD');
  }

  const startPeriod = startPeriodOf(asset);
  const endPeriod = endPeriodOf(asset);
  if (periodIndex(period) < periodIndex(startPeriod)) {
    throw httpError(400, `La depreciación de este activo inicia en ${startPeriod}.`, 'PERIOD_BEFORE_START');
  }
  if (periodIndex(period) > periodIndex(endPeriod)) {
    throw httpError(400, `La vida útil del activo finalizó en ${endPeriod}.`, 'PERIOD_AFTER_END');
  }
  const todayPeriod = currentPeriodInTimeZone(company.timezone);
  if (periodIndex(period) > periodIndex(todayPeriod)) {
    throw httpError(400, 'No se puede depreciar un período futuro.', 'FUTURE_PERIOD');
  }
  if (asset.status === 'disposed') {
    throw httpError(400, 'El activo está dado de baja; no admite nuevas depreciaciones.', 'ASSET_DISPOSED');
  }

  const amount = plannedAmountForPeriod(asset, period);
  if (amount <= 0) {
    throw httpError(400, 'El activo ya no tiene saldo por depreciar.', 'FULLY_DEPRECIATED');
  }

  const existing = await FixedAssetDepreciation.findOne({
    company: companyId,
    asset: asset._id,
    period,
  }).lean();
  if (existing) {
    throw httpError(409, `El período ${period} ya fue depreciado para este activo.`, 'ALREADY_DEPRECIATED');
  }
  const existingEntry = await JournalEntry.findOne({
    company: companyId,
    sourceType: 'depreciation',
    sourceId: asset._id,
    reference: period,
    deletedAt: null,
  }).lean();
  if (existingEntry) {
    throw httpError(409, `Ya existe un asiento de depreciación para ${period} (${existingEntry.number}).`, 'ALREADY_POSTED');
  }

  // Cuentas contables
  const accounts = await Account.find({
    _id: { $in: [asset.assetAccount, asset.accumulatedAccount, asset.expenseAccount] },
    company: companyId,
    active: { $ne: false },
  }).lean();
  const byId = new Map(accounts.map((a) => [String(a._id), a]));
  const expense = byId.get(String(asset.expenseAccount));
  const accumulatedAcc = byId.get(String(asset.accumulatedAccount));
  if (!expense || !accumulatedAcc) {
    throw httpError(
      400,
      'Las cuentas contables del activo no existen o están inactivas. Actualiza el activo antes de depreciar.',
      'ACCOUNTS_MISSING'
    );
  }

  // Acumulado previo
  const accMap = await accumulatedByAsset(companyId, [asset._id]);
  const accumulatedBefore = round2(accMap.get(String(asset._id))?.accumulated || 0);
  const base = depreciableBase(asset);
  if (accumulatedBefore >= base - 0.005) {
    throw httpError(400, 'El activo ya está totalmente depreciado.', 'FULLY_DEPRECIATED');
  }

  const accumulatedAfter = round2(Math.min(base, accumulatedBefore + amount));
  const bookValue = round2(Math.max(0, Number(asset.acquisitionCost) - accumulatedAfter));
  const date = periodEndDate(period);

  // Número de asiento y creación
  const companyRef = company._id ? company : { _id: companyId };
  const seq = await Sequence.nextFor(companyRef, 'ASIENTO', { userId });
  const entryNumber = seq.format();

  const memoPeriod = `Depreciación ${period}`;
  let journalEntry;
  try {
    journalEntry = await JournalEntry.create({
      company: companyId,
      number: entryNumber,
      date,
      description: `Depreciación ${period} — ${asset.name} (${asset.code})`,
      reference: period,
      notes: `Depreciación mensual en línea recta del activo fijo ${asset.code}.`,
      lines: [
        {
          account: expense._id,
          accountCode: expense.code,
          accountName: expense.name,
          debit: amount,
          credit: 0,
          memo: `${memoPeriod} · ${asset.name}`,
        },
        {
          account: accumulatedAcc._id,
          accountCode: accumulatedAcc.code,
          accountName: accumulatedAcc.name,
          debit: 0,
          credit: amount,
          memo: `${memoPeriod} · ${asset.code}`,
        },
      ],
      totalDebit: amount,
      totalCredit: amount,
      autoGenerated: true,
      sourceType: 'depreciation',
      sourceId: asset._id,
      sourceNumber: asset.code,
      isAdjustment: true,
      status: 'posted',
      postedAt: new Date(),
      postedBy: userId,
      createdBy: userId,
    });
  } catch (err) {
    log('error', `No se pudo crear asiento de depreciación ${asset.code} ${period}: ${err.message}`);
    throw err;
  }

  let depreciation;
  try {
    depreciation = await FixedAssetDepreciation.create({
      company: companyId,
      asset: asset._id,
      period,
      date,
      amount,
      accumulated: accumulatedAfter,
      bookValue,
      journalEntry: journalEntry._id,
      createdBy: userId,
    });
  } catch (err) {
    // Revertir el asiento si no se pudo registrar la depreciación
    await JournalEntry.deleteOne({ _id: journalEntry._id }).catch(() => {});
    if (err?.code === 11000) {
      throw httpError(409, `El período ${period} ya fue depreciado para este activo.`, 'ALREADY_DEPRECIATED');
    }
    throw err;
  }

  log('info', `Depreciación ${asset.code} ${period}: $${amount} → asiento ${entryNumber}`);
  return { depreciation, journalEntry };
}

/**
 * Deprecia en lote todos los activos activos que correspondan al período.
 */
async function depreciateBatch({ company, period, userId, assetIds = null }) {
  const companyId = company._id || company;
  if (!isValidPeriod(period)) {
    throw httpError(400, 'El período debe tener el formato YYYY-MM (ej. 2026-01).', 'INVALID_PERIOD');
  }
  const todayPeriod = currentPeriodInTimeZone(company.timezone);
  if (periodIndex(period) > periodIndex(todayPeriod)) {
    throw httpError(400, 'No se puede depreciar un período futuro.', 'FUTURE_PERIOD');
  }

  const filter = { company: companyId, deletedAt: null, status: 'active' };
  if (Array.isArray(assetIds) && assetIds.length > 0) {
    filter._id = { $in: assetIds };
  }
  const assets = await FixedAsset.find(filter).sort({ code: 1 });

  const existing = await FixedAssetDepreciation.find({
    company: companyId,
    period,
    asset: { $in: assets.map((a) => a._id) },
  })
    .select('asset')
    .lean();
  const alreadySet = new Set(existing.map((e) => String(e.asset)));

  const results = [];
  let postedCount = 0;
  let skippedCount = 0;
  let errorCount = 0;
  let totalAmount = 0;

  for (const asset of assets) {
    const baseResult = { asset: asset._id, code: asset.code, name: asset.name };

    if (alreadySet.has(String(asset._id))) {
      skippedCount += 1;
      results.push({ ...baseResult, status: 'skipped', amount: 0, message: 'Ya depreciado en este período' });
      continue;
    }

    const startPeriod = startPeriodOf(asset);
    const endPeriod = endPeriodOf(asset);
    if (periodIndex(period) < periodIndex(startPeriod)) {
      skippedCount += 1;
      results.push({ ...baseResult, status: 'skipped', amount: 0, message: `Aún no inicia (inicia en ${startPeriod})` });
      continue;
    }
    if (periodIndex(period) > periodIndex(endPeriod)) {
      skippedCount += 1;
      results.push({ ...baseResult, status: 'skipped', amount: 0, message: 'Vida útil completada' });
      continue;
    }
    const planned = plannedAmountForPeriod(asset, period);
    if (planned <= 0) {
      skippedCount += 1;
      results.push({ ...baseResult, status: 'skipped', amount: 0, message: 'Sin saldo por depreciar' });
      continue;
    }

    try {
      const { depreciation, journalEntry } = await postDepreciation({
        company,
        asset,
        period,
        userId,
      });
      postedCount += 1;
      totalAmount = round2(totalAmount + depreciation.amount);
      results.push({
        ...baseResult,
        status: 'posted',
        amount: depreciation.amount,
        accumulated: depreciation.accumulated,
        bookValue: depreciation.bookValue,
        depreciationId: depreciation._id,
        journalEntryId: journalEntry._id,
        journalEntryNumber: journalEntry.number,
      });
    } catch (err) {
      errorCount += 1;
      results.push({
        ...baseResult,
        status: 'error',
        amount: 0,
        message: err.message || 'Error al depreciar',
      });
    }
  }

  return {
    period,
    total: assets.length,
    postedCount,
    skippedCount,
    errorCount,
    totalAmount,
    results,
  };
}

module.exports = {
  PERIOD_RE,
  round2,
  httpError,
  periodFromDate,
  periodIndex,
  indexToPeriod,
  periodEndDate,
  startPeriodOf,
  endPeriodOf,
  isValidPeriod,
  depreciableBase,
  monthlyAmount,
  plannedAmountForPeriod,
  buildSchedule,
  nextPendingPeriod,
  accumulatedByAsset,
  postedPeriodsByAsset,
  enrichAsset,
  getAssetDetail,
  nextAssetCode,
  postDepreciation,
  depreciateBatch,
};
