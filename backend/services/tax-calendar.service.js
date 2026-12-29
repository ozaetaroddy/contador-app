const TaxObligation = require('../models/TaxObligation');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [tax-calendar] ${msg}`);
};

// ─── Reglas del calendario tributario SRI (Ecuador) ──
// El día de vencimiento de las obligaciones mensuales depende del
// noveno dígito del RUC:
//   1-2 → 10 | 3-4 → 12 | 5-6 → 14 | 7-8 → 16 | 9 → 18 | 0 → 20
// Son plazos referenciales: el SRI puede publicar extensiones o
// calendarios especiales; el usuario puede ajustar la fecha o marcar
// la obligación como "No aplica".
const DUE_DAY_BY_DIGIT = {
  0: 20,
  1: 10,
  2: 10,
  3: 12,
  4: 12,
  5: 14,
  6: 14,
  7: 16,
  8: 16,
  9: 18,
};

const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_TIMEZONE = 'America/Guayaquil';

const pad2 = (n) => String(n).padStart(2, '0');
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

function lastDayOfMonthUTC(year, monthIndex0) {
  // monthIndex0: 0 = enero … 11 = diciembre
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * Obtiene el dígito verificador de vencimiento a partir del RUC.
 * @returns {{ ruc:string, digit:number|null, dueDay:number, personalized:boolean }}
 */
function getRucInfo(company) {
  const ruc = String(company?.ruc || '').replace(/\D/g, '');
  const digit = ruc.length === 13 ? Number(ruc[8]) : null;
  const dueDay = Number.isInteger(digit) ? DUE_DAY_BY_DIGIT[digit] : 20;
  return { ruc, digit: Number.isInteger(digit) ? digit : null, dueDay, personalized: Number.isInteger(digit) };
}

/**
 * Fecha de vencimiento (UTC) de una obligación mensual cuyo período es
 * `month` (1-12) del año `year`. Vence el mes siguiente, el día que
 * corresponde según el RUC.
 */
function monthlyDueDate(year, month, dueDay) {
  const dueMonthIndex0 = month; // mes siguiente (0-indexed): enero(1) → febrero(1)
  const lastDay = lastDayOfMonthUTC(year, dueMonthIndex0);
  const day = Math.min(dueDay, lastDay);
  return new Date(Date.UTC(year, dueMonthIndex0, day));
}

/**
 * Fecha de vencimiento (UTC) de una obligación anual en `month` (1-12).
 */
function annualDueDate(year, month, dueDay) {
  const monthIndex0 = month - 1;
  const lastDay = lastDayOfMonthUTC(year, monthIndex0);
  const day = Math.min(dueDay, lastDay);
  return new Date(Date.UTC(year, monthIndex0, day));
}

/**
 * Construye las obligaciones automáticas de un año según el RUC y
 * el régimen de la empresa.
 */
function buildAutoObligations(company, year) {
  const { dueDay } = getRucInfo(company);
  const regimen = company?.regimen || 'general';
  const list = [];
  const y = Number(year);

  if (regimen === 'general') {
    const isAgent = Boolean(String(company?.agenteRetencion || '').trim());
    const filesAts = isAgent || company?.obligadoContabilidad !== false;

    for (let month = 1; month <= 12; month += 1) {
      const period = `${y}-${pad2(month)}`;
      const monthName = MONTH_NAMES[month - 1];
      const dueDate = monthlyDueDate(y, month, dueDay);

      list.push({
        code: `IVA-${period}`,
        type: 'iva',
        period,
        formNumber: '104',
        title: `IVA mensual · ${cap(monthName)} ${y}`,
        description: `Declaración mensual del IVA (Formulario 104) del período ${monthName} ${y}.`,
        dueDate,
      });

      if (filesAts) {
        list.push({
          code: `ATS-${period}`,
          type: 'ats',
          period,
          formNumber: 'ATS',
          title: `Anexo Transaccional Simplificado (ATS) · ${cap(monthName)} ${y}`,
          description: `Envío mensual del ATS con las ventas, compras y retenciones del período ${monthName} ${y}.`,
          dueDate,
        });
      }

      if (isAgent) {
        list.push({
          code: `RET-${period}`,
          type: 'retencion',
          period,
          formNumber: '103',
          title: `Retenciones en la fuente · ${cap(monthName)} ${y}`,
          description: `Declaración mensual de retenciones en la fuente (Formulario 103) del período ${monthName} ${y}.`,
          dueDate,
        });
      }
    }

    list.push({
      code: `RENTA-${y}`,
      type: 'renta',
      period: `${y}`,
      formNumber: '101',
      title: `Impuesto a la Renta · ejercicio ${y}`,
      description: `Declaración anual del impuesto a la renta de sociedades (Formulario 101) del ejercicio fiscal ${y}, presentada en ${y + 1}.`,
      dueDate: annualDueDate(y + 1, 4, dueDay),
    });
  } else if (regimen === 'rimpe_emprendedor') {
    // IVA semestral: primer semestre vence en julio; segundo semestre en enero del año siguiente.
    list.push({
      code: `IVA-${y}-S1`,
      type: 'iva',
      period: `${y}-S1`,
      formNumber: '104',
      title: `IVA semestral · Enero–Junio ${y}`,
      description: `Declaración semestral del IVA del primer semestre de ${y} (RIMPE Emprendedor).`,
      dueDate: annualDueDate(y, 7, dueDay),
    });
    list.push({
      code: `IVA-${y}-S2`,
      type: 'iva',
      period: `${y}-S2`,
      formNumber: '104',
      title: `IVA semestral · Julio–Diciembre ${y}`,
      description: `Declaración semestral del IVA del segundo semestre de ${y} (RIMPE Emprendedor).`,
      dueDate: annualDueDate(y + 1, 1, dueDay),
    });
    list.push({
      code: `RENTA-${y}`,
      type: 'rimpe',
      period: `${y}`,
      formNumber: 'RIMPE',
      title: `Impuesto a la Renta RIMPE · ejercicio ${y}`,
      description: `Declaración anual del impuesto a la renta del Régimen RIMPE Emprendedor correspondiente al ejercicio ${y}, presentada en ${y + 1}.`,
      dueDate: annualDueDate(y + 1, 3, dueDay),
    });
  } else if (regimen === 'rimpe_negocio_popular') {
    list.push({
      code: `RIMPE-${y}`,
      type: 'rimpe',
      period: `${y}`,
      formNumber: 'RIMPE',
      title: `Cuota RIMPE Negocio Popular · ejercicio ${y}`,
      description: `Pago anual del impuesto del Régimen RIMPE Negocio Popular correspondiente al ejercicio ${y}, con vencimiento referencial en ${y + 1}.`,
      dueDate: annualDueDate(y + 1, 3, dueDay),
    });
  } else if (regimen === 'rise') {
    for (let month = 1; month <= 12; month += 1) {
      const period = `${y}-${pad2(month)}`;
      const monthName = MONTH_NAMES[month - 1];
      list.push({
        code: `RISE-${period}`,
        type: 'otro',
        period,
        formNumber: 'RISE',
        title: `Cuota RISE · ${cap(monthName)} ${y}`,
        description: `Cuota mensual del Régimen Simplificado RISE correspondiente a ${monthName} ${y}.`,
        dueDate: monthlyDueDate(y, month, dueDay),
      });
    }
  }

  return list.map((o) => ({
    ...o,
    year: y,
    status: 'pending',
    custom: false,
    autoGenerated: true,
  }));
}

/**
 * Crea (sin duplicar) las obligaciones automáticas del año para la empresa.
 * No sobrescribe estados, fechas ni notas ya guardadas por el usuario.
 */
async function ensureYear(company, year) {
  const y = Number(year);
  if (!company?._id || !Number.isInteger(y) || y < 2000 || y > 2100) return 0;
  const autos = buildAutoObligations(company, y);
  if (autos.length === 0) return 0;

  const ops = autos.map((o) => ({
    updateOne: {
      filter: { company: company._id, code: o.code },
      update: {
        $setOnInsert: {
          company: company._id,
          ...o,
        },
      },
      upsert: true,
    },
  }));

  try {
    const result = await TaxObligation.bulkWrite(ops, { ordered: false });
    return (result.upsertedCount || 0) + (result.modifiedCount || 0);
  } catch (err) {
    // Carreras con el índice único: si otra solicitud ya insertó, ignoramos.
    if (err?.code === 11000 || err?.writeErrors?.some((e) => e.code === 11000)) {
      log('warn', `Inserción concurrente de obligaciones ${y} para empresa ${String(company._id).slice(-6)}`);
      return 0;
    }
    throw err;
  }
}

/**
 * Fecha de "hoy" (medianoche UTC) en la zona horaria de la empresa.
 */
function todayInTimeZone(timezone = DEFAULT_TIMEZONE) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const [y, m, d] = fmt.format(new Date()).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  } catch {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}

/** Período actual YYYY-MM en la zona horaria de la empresa. */
function currentPeriodInTimeZone(timezone = DEFAULT_TIMEZONE) {
  const today = todayInTimeZone(timezone);
  return `${today.getUTCFullYear()}-${pad2(today.getUTCMonth() + 1)}`;
}

function daysBetween(from, to) {
  return Math.round((to.getTime() - from.getTime()) / 86400000);
}

/**
 * Resumen de obligaciones (conteos, vencidas y próximas).
 */
function buildSummary(obligations = [], company) {
  const today = todayInTimeZone(company?.timezone);
  const counts = {
    total: obligations.length,
    pending: 0,
    filed: 0,
    paid: 0,
    notApplicable: 0,
    overdue: 0,
    dueSoon: 0,
  };
  let next = null;

  for (const o of obligations) {
    if (o.status === 'pending') counts.pending += 1;
    else if (o.status === 'filed') counts.filed += 1;
    else if (o.status === 'paid') counts.paid += 1;
    else if (o.status === 'not_applicable') counts.notApplicable += 1;

    if (o.status !== 'pending') continue;
    const due = new Date(o.dueDate);
    if (Number.isNaN(due.getTime())) continue;
    if (due < today) {
      counts.overdue += 1;
      continue;
    }
    const diff = daysBetween(today, due);
    if (diff <= 7) counts.dueSoon += 1;
    if (!next || due < new Date(next.dueDate)) next = o;
  }

  return { today, counts, next };
}

/**
 * Obligaciones vencidas y próximas a vencer para el widget del dashboard.
 */
async function getUpcoming(company, { days = 45 } = {}) {
  const today = todayInTimeZone(company?.timezone);
  const currentYear = today.getUTCFullYear();
  const safeDays = Math.min(365, Math.max(1, parseInt(days, 10) || 45));

  // Aseguramos el año en curso y el anterior: obligaciones de diciembre
  // del año pasado (IVA/ATS) y la renta del ejercicio anterior vencen en
  // el año en curso.
  const years = [currentYear - 1, currentYear];
  for (const y of years) {
    await ensureYear(company, y);
  }

  const horizon = new Date(today.getTime() + safeDays * 86400000);
  const yearStart = new Date(Date.UTC(currentYear, 0, 1));
  const baseFilter = {
    company: company._id,
    status: 'pending',
    dueDate: { $gte: yearStart },
  };

  const [overdue, upcoming] = await Promise.all([
    TaxObligation.find({ ...baseFilter, dueDate: { $lt: today } })
      .sort({ dueDate: -1 })
      .limit(4)
      .lean(),
    TaxObligation.find({ ...baseFilter, dueDate: { $gte: today, $lte: horizon } })
      .sort({ dueDate: 1 })
      .limit(8)
      .lean(),
  ]);

  const allPending = await TaxObligation.find({
    company: company._id,
    status: 'pending',
    dueDate: { $gte: yearStart },
  })
    .select('dueDate')
    .lean();

  let overdueTotal = 0;
  let upcomingTotal = 0;
  for (const o of allPending) {
    const due = new Date(o.dueDate);
    if (due < today) overdueTotal += 1;
    else if (due <= horizon) upcomingTotal += 1;
  }

  const rucInfo = getRucInfo(company);
  return {
    today,
    days: safeDays,
    ruc: { digit: rucInfo.digit, dueDay: rucInfo.dueDay, personalized: rucInfo.personalized },
    counts: { overdue: overdueTotal, upcoming: upcomingTotal },
    overdue,
    upcoming,
    next: upcoming[0] || null,
  };
}

module.exports = {
  DUE_DAY_BY_DIGIT,
  MONTH_NAMES,
  PERIOD_RE,
  DEFAULT_TIMEZONE,
  getRucInfo,
  monthlyDueDate,
  annualDueDate,
  buildAutoObligations,
  ensureYear,
  todayInTimeZone,
  currentPeriodInTimeZone,
  buildSummary,
  getUpcoming,
  pad2,
};
