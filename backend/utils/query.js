// utils/query.js
// Validación y normalización de parámetros de consulta reutilizables.

/**
 * Valida `from`/`to` y devuelve el rango de fechas para filtrar por `date`.
 * Acepta fechas ISO 8601 válidas. Devuelve `{ range }` o `{ error }`.
 */
// Si la fecha viene como YYYY-MM-DD (sin hora), devuelve el final del día UTC
// para que el filtro $lte incluya todos los registros de esa fecha.
const normalizeEndDate = (value) => {
  const raw = String(value ?? '').trim();
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return d;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    d.setUTCHours(23, 59, 59, 999);
  }
  return d;
};

const parseDateRange = (from, to) => {
  const range = {};

  if (from) {
    const d = new Date(from);
    if (Number.isNaN(d.getTime())) {
      return { error: 'Fecha "from" inválida' };
    }
    range.$gte = d;
  }

  if (to) {
    const d = normalizeEndDate(to);
    if (Number.isNaN(d.getTime())) {
      return { error: 'Fecha "to" inválida' };
    }
    // Si solo se envió la fecha (YYYY-MM-DD), incluir todo el día.
    range.$lte = d;
  }

  if (range.$gte && range.$lte && range.$gte > range.$lte) {
    return { error: 'La fecha "from" no puede ser posterior a "to"' };
  }

  return { range };
};

module.exports = { parseDateRange, normalizeEndDate };
