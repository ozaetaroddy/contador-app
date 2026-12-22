// utils/sri-tax.js
// Helpers compartidos para impuestos y formas de pago del SRI (Ecuador).
// Centraliza la tabla de códigos de porcentaje de IVA para evitar valores
// hardcodeados en los controladores.

const IVA_CODES = {
  0: '0',   // 0%
  5: '5',   // 5%
  8: '8',   // 8%
  12: '2',  // 12%
  14: '3',  // 14%
  15: '4',  // 15%
};

const IVA_LABELS = {
  '0': '0%',
  '2': '12%',
  '3': '14%',
  '4': '15%',
  '5': '5%',
  '6': 'No objeto de IVA',
  '7': 'Exento de IVA',
  '8': '8%',
};

function normalizeTaxRate(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Devuelve el código de porcentaje de IVA del SRI para una tarifa numérica.
 * Si se pasa un código explícito válido, se respeta.
 */
function getIvaCodigoPorcentaje(taxRate, explicitCode) {
  if (explicitCode !== undefined && explicitCode !== null && String(explicitCode).trim() !== '') {
    const code = String(explicitCode).trim();
    if (IVA_LABELS[code]) return code;
  }
  const rate = normalizeTaxRate(taxRate);
  if (IVA_CODES[rate] !== undefined) return IVA_CODES[rate];
  // Fallback: usar la tarifa conocida más cercana (evita códigos inválidos)
  const closest = Object.keys(IVA_CODES)
    .map(Number)
    .sort((a, b) => Math.abs(a - rate) - Math.abs(b - rate))[0];
  return IVA_CODES[closest];
}

function lineBase(item) {
  const line = Number(item.quantity || 0) * Number(item.unitPrice || 0);
  const disc = Number(item.discount || 0);
  return Math.max(0, line - disc);
}

/**
 * Agrupa los totales de impuestos por código de porcentaje a partir de los ítems.
 * Devuelve el formato que espera el SRI en `totalConImpuestos`.
 */
function buildTaxTotalsFromItems(items = []) {
  const groups = new Map();

  for (const item of items) {
    const base = lineBase(item);
    const rate = normalizeTaxRate(item.taxRate);
    const code = getIvaCodigoPorcentaje(rate, item.taxCode);
    const current = groups.get(code) || { base: 0, tax: 0, rate };
    current.base += base;
    current.tax += base * (rate / 100);
    groups.set(code, current);
  }

  return Array.from(groups.entries()).map(([code, g]) => ({
    codigo: '2',
    codigoPorcentaje: code,
    tarifa: g.rate,
    baseImponible: Number(g.base.toFixed(2)),
    valor: Number(g.tax.toFixed(2)),
  }));
}

function getPaymentMethodCode(paymentMethod) {
  switch (String(paymentMethod || '').toLowerCase()) {
    case 'transfer':
      return '20';
    case 'card':
      return '19';
    case 'check':
      return '21';
    case 'credit':
    case 'other':
    case 'cash':
    default:
      return '01';
  }
}

module.exports = {
  IVA_CODES,
  IVA_LABELS,
  normalizeTaxRate,
  getIvaCodigoPorcentaje,
  lineBase,
  buildTaxTotalsFromItems,
  getPaymentMethodCode,
};
