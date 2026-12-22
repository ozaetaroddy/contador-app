// utils/query.js
// Validación y normalización de parámetros de consulta reutilizables.

/**
 * Valida `from`/`to` y devuelve el rango de fechas para filtrar por `date`.
 * Acepta fechas ISO 8601 válidas. Devuelve `{ range }` o `{ error }`.
 */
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
    const d = new Date(to);
    if (Number.isNaN(d.getTime())) {
      return { error: 'Fecha "to" inválida' };
    }
    range.$lte = d;
  }

  if (range.$gte && range.$lte && range.$gte > range.$lte) {
    return { error: 'La fecha "from" no puede ser posterior a "to"' };
  }

  return { range };
};

module.exports = { parseDateRange };
