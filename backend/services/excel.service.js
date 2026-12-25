const XLSX = require('xlsx');
const { CREATOR_NAME, CREATOR_COMPANY, CREATOR_META } = require('../utils/branding');

// ═══════════════════════════════════════════════════
// Constantes
// ═══════════════════════════════════════════════════
const MAX_SHEET_NAME_LENGTH = 31;
const FORBIDDEN_SHEET_CHARS = /[\\/?*[\]:]/g;
const RESERVED_SHEET_NAMES = ['History'];
const MAX_CELL_STRING_LENGTH = 32767; // Límite de Excel
const MAX_ROWS_SAFE = 100000; // Límite razonable para memoria

// Patrones de formula injection
// Si un string empieza con =, +, -, @, tab, CR, LF → Excel lo interpreta como fórmula
const FORMULA_INJECTION_CHARS = /^[=+\-@\t\r\n]/;

// Formatos numéricos comunes
const NUM_FMTS = {
  CURRENCY: '"$"#,##0.00',
  CURRENCY_NO_CENTS: '"$"#,##0',
  NUMBER: '#,##0.00',
  INTEGER: '#,##0',
  PERCENT: '0.00%',
  DATE: 'dd/mm/yyyy',
  DATETIME: 'dd/mm/yyyy hh:mm',
  TEXT: '@',
};

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [excel] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Validaciones
// ═══════════════════════════════════════════════════

/**
 * Valida y sanitiza el nombre de la hoja.
 * - Máx 31 caracteres
 * - Sin caracteres prohibidos
 * - No vacío
 * - No reservado
 * - Auto truncamiento con aviso
 */
function sanitizeSheetName(name, fallback = 'Reporte') {
  let safe = String(name || fallback)
    .trim()
    .replace(FORBIDDEN_SHEET_CHARS, '_');

  if (safe.length === 0) safe = fallback;
  if (safe.length > MAX_SHEET_NAME_LENGTH) {
    log('warn', `Nombre de hoja "${safe.slice(0, 30)}..." excede 31 chars. Truncado.`);
    safe = safe.slice(0, MAX_SHEET_NAME_LENGTH);
  }
  if (RESERVED_SHEET_NAMES.includes(safe)) {
    safe = `${safe}_1`;
  }
  return safe;
}

/**
 * 🔧 FIX 1: valida la estructura de `data`.
 */
function validateData(data, { allowEmpty = false } = {}) {
  if (!Array.isArray(data)) {
    throw new TypeError(
      `data debe ser un array, recibido: ${data === null ? 'null' : typeof data}`
    );
  }
  if (data.length === 0) {
    if (allowEmpty) return;
    throw new Error('data está vacío. No hay datos para exportar.');
  }
  if (data.length > MAX_ROWS_SAFE) {
    log(
      'warn',
      `data tiene ${data.length} filas (>${MAX_ROWS_SAFE}). El archivo puede ser muy grande.`
    );
  }
  // Verificar que todos los elementos sean objetos
  const firstInvalid = data.findIndex((row) => row === null || typeof row !== 'object');
  if (firstInvalid >= 0) {
    throw new TypeError(
      `La fila ${firstInvalid} de data no es un objeto: ${JSON.stringify(data[firstInvalid])}`
    );
  }
}

/**
 * 🔧 FIX 10 + 23 + 24: sanitiza un valor de celda.
 * - Formula injection: si empieza con =/+/-/@/tab/CR/LF y es string → prefijo con '
 * - Truncado: corta a 32767 chars (límite Excel)
 * - NBSP y caracteres de control: normalizados
 */
function sanitizeCellValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : '';
  }
  if (typeof value === 'boolean') return value;
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : value;
  }
  if (typeof value !== 'string') {
    // object, array → serializar
    value = String(value);
  }

  // Formula injection protection
  if (FORMULA_INJECTION_CHARS.test(value)) {
    value = `'${value}`;
  }

  // Normalizar caracteres problemáticos
  value = value
    .replace(/\u00A0/g, ' ') // NBSP → espacio normal
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // control chars

  // Truncar
  if (value.length > MAX_CELL_STRING_LENGTH) {
    value = value.slice(0, MAX_CELL_STRING_LENGTH - 3) + '...';
  }

  return value;
}

// ═══════════════════════════════════════════════════
// Cálculo de anchos
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 4: calcula anchos de columna basados en contenido.
 * Excel `wch` = width in characters.
 * Rango razonable: 10-50 chars.
 */
function autoColumnWidths(data, keys) {
  return keys.map((key) => {
    let maxLen = String(key).length;
    for (const row of data) {
      const val = row[key];
      if (val === null || val === undefined) continue;
      const len = String(val).length;
      if (len > maxLen) maxLen = len;
    }
    // Ancho = maxLen + padding, con mínimo 10 y máximo 50
    const width = Math.min(Math.max(maxLen + 2, 10), 50);
    return { wch: width };
  });
}

// ═══════════════════════════════════════════════════
// Conversión de filas a sheet
// ═══════════════════════════════════════════════════
/**
 * Construye un worksheet a partir de data + configuración de columnas.
 */
function buildSheet(data, options = {}) {
  const {
    columns = null,        // [{ key, header, width, numFmt, type }] o null (auto)
    totals = [],           // keys a sumar en fila de totales
    freezeHeader = true,   // congelar fila de header
    autofilter = true,     // filtro en rango de datos
    includeHeaders = true, // si incluir fila de headers
  } = options;

  // Determinar columnas
  let colConfigs;
  if (columns && Array.isArray(columns)) {
    colConfigs = columns;
  } else {
    // Auto-detectar keys del primer elemento
    const firstRow = data[0];
    const keys = Object.keys(firstRow);
    colConfigs = keys.map((key) => ({
      key,
      header: key,
      width: null,     // se calcula auto
      numFmt: null,
      type: null,
    }));
  }

  // Validar que todas las columnas referenciadas existan en data
  // (no es error, solo info)
  const keys = colConfigs.map((c) => c.key);

  // Construir array de arrays (rows)
  const rows = [];

  // Header row
  if (includeHeaders) {
    rows.push(colConfigs.map((c) => c.header ?? c.key));
  }

  // Data rows
  for (const row of data) {
    rows.push(colConfigs.map((c) => sanitizeCellValue(row[c.key])));
  }

  // Totals row (opcional)
  if (totals.length > 0) {
    const totalsRow = colConfigs.map((c, idx) => {
      if (idx === 0) return 'TOTAL';
      if (!totals.includes(c.key)) return '';
      let sum = 0;
      for (const row of data) {
        const val = Number(row[c.key]);
        if (Number.isFinite(val)) sum += val;
      }
      return Number(sum.toFixed(2));
    });
    rows.push(totalsRow);
  }

  // Crear worksheet desde arrays
  // 🔧 FIX 19: cellDates: true para que Date objects se serialicen como date
  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });

  // Aplicar anchos de columna
  if (colConfigs.some((c) => c.width)) {
    ws['!cols'] = colConfigs.map((c) => ({
      wch: c.width || autoColumnWidths(data, [c.key])[0].wch,
    }));
  } else {
    ws['!cols'] = autoColumnWidths(data, keys);
  }

  // Aplicar número formats por columna
  const numFmtCols = colConfigs
    .map((c, idx) => ({ idx, numFmt: c.numFmt }))
    .filter((x) => x.numFmt);

  if (numFmtCols.length > 0) {
    const headerOffset = includeHeaders ? 1 : 0;
    for (let r = headerOffset; r < rows.length; r++) {
      for (const { idx, numFmt } of numFmtCols) {
        const addr = XLSX.utils.encode_cell({ r, c: idx });
        if (ws[addr]) {
          // Forzar tipo number si es numFmt numérico
          if (typeof ws[addr].v === 'number') {
            ws[addr].z = numFmt;
          }
          // Fechas: forzar type 'd' y numFmt
          if (ws[addr].v instanceof Date) {
            ws[addr].t = 'd';
            ws[addr].z = numFmt;
          }
        }
      }
    }
  }

  // 🔧 FIX 5: congelar header
  if (freezeHeader && includeHeaders) {
    ws['!views'] = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2' }];
  }

  // 🔧 FIX 6: autofilter en rango de datos
  if (autofilter && data.length > 0) {
    const ref = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: rows.length - 1, c: colConfigs.length - 1 },
    });
    ws['!autofilter'] = { ref };
  }

  return ws;
}

// ═══════════════════════════════════════════════════
// Generador principal (compatible con firma vieja)
// ═══════════════════════════════════════════════════
/**
 * Genera un Buffer de Excel a partir de un array de objetos.
 *
 * @param {Array<Object>} data - Datos a exportar
 * @param {string} [sheetName='Reporte'] - Nombre de la hoja
 * @param {Object} [options] - Opciones avanzadas
 * @param {Array} [options.columns] - Config de columnas
 * @param {Array<string>} [options.totals] - Keys a sumar
 * @param {Object} [options.metadata] - { title, subject, creator, company }
 * @param {boolean} [options.compact=true] - Compresión
 * @returns {Buffer}
 */
function generateExcel(data, sheetName = 'Reporte', options = {}) {
  const startTime = Date.now();

  try {
    // Validaciones
    validateData(data, { allowEmpty: options.allowEmpty === true });

    const safeName = sanitizeSheetName(sheetName);

    // Construir worksheet
    const ws = buildSheet(data, options);

    // Workbook
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, safeName);

    // 🔧 FIX 15: metadata del archivo
    const meta = options.metadata || {};
    wb.Props = {
      Title: meta.title || sheetName,
      Subject: meta.subject || `Reporte ${sheetName}`,
      Author: meta.creator || meta.creatorName || CREATOR_NAME,
      Company: meta.company || CREATOR_COMPANY,
      Description: meta.description || CREATOR_META,
      CreatedDate: new Date(),
    };

    // 🔧 FIX 20: opciones de escritura
    const writeOptions = {
      type: 'buffer',
      bookType: 'xlsx',
      bookSST: false,        // shared string table (más pequeño si false)
      compression: options.compact !== false, // default: comprimido
      cellDates: true,
    };

    const buffer = XLSX.write(wb, writeOptions);

    const duration = Date.now() - startTime;
    log(
      'info',
      `Excel "${safeName}" generado: ${data.length} filas × ${options.columns?.length || Object.keys(data[0] || {}).length} cols · ${buffer.length} bytes · ${duration}ms`
    );

    return buffer;
  } catch (error) {
    log('error', `Error generando Excel: ${error.message}`);
    throw error;
  }
}

// ═══════════════════════════════════════════════════
// Multi-hoja (nueva función)
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 14: genera un Excel con múltiples hojas.
 *
 * @param {Array<{ data, sheetName, options }>} sheets
 * @param {Object} [metadata]
 * @returns {Buffer}
 */
function generateExcelMultiSheet(sheets, metadata = {}) {
  const startTime = Date.now();

  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new Error('sheets debe ser un array no vacío');
  }

  const wb = XLSX.utils.book_new();

  for (const sheet of sheets) {
    if (!sheet.data || !Array.isArray(sheet.data) || sheet.data.length === 0) {
      log('warn', `Hoja "${sheet.sheetName || '(sin nombre)'}" saltada (data vacío)`);
      continue;
    }
    const safeName = sanitizeSheetName(sheet.sheetName || 'Hoja');
    const ws = buildSheet(sheet.data, sheet.options || {});
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }

  if (wb.SheetNames.length === 0) {
    throw new Error('Ninguna hoja tenía datos válidos');
  }

  wb.Props = {
    Title: metadata.title || 'Reporte',
    Subject: metadata.subject || 'Reporte multi-hoja',
    Author: metadata.creator || CREATOR_NAME,
    Company: metadata.company || CREATOR_COMPANY,
    Description: metadata.description || CREATOR_META,
    CreatedDate: new Date(),
  };

  const buffer = XLSX.write(wb, {
    type: 'buffer',
    bookType: 'xlsx',
    bookSST: false,
    compression: true,
    cellDates: true,
  });

  const duration = Date.now() - startTime;
  log(
    'info',
    `Excel multi-hoja generado: ${wb.SheetNames.length} hojas · ${buffer.length} bytes · ${duration}ms`
  );

  return buffer;
}

// ═══════════════════════════════════════════════════
// CSV (fallback)
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 17: genera CSV (UTF-8 con BOM para Excel en español).
 * Útil para reportes simples o importación en otros sistemas.
 *
 * @param {Array<Object>} data
 * @param {Object} [options]
 * @returns {string}
 */
function generateCsv(data, options = {}) {
  validateData(data, { allowEmpty: options.allowEmpty === true });

  const { columns = null, delimiter = ',', includeHeaders = true } = options;

  let colConfigs;
  if (columns && Array.isArray(columns)) {
    colConfigs = columns;
  } else {
    const keys = Object.keys(data[0]);
    colConfigs = keys.map((key) => ({ key, header: key }));
  }

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '';
    let s = String(val);
    // Escapar comillas dobles duplicándolas
    if (s.includes('"') || s.includes(delimiter) || s.includes('\n') || s.includes('\r')) {
      s = `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines = [];

  if (includeHeaders) {
    lines.push(colConfigs.map((c) => escapeCsv(c.header ?? c.key)).join(delimiter));
  }

  for (const row of data) {
    lines.push(
      colConfigs
        .map((c) => {
          const val = row[c.key];
          // Formula injection protection
          if (typeof val === 'string' && FORMULA_INJECTION_CHARS.test(val)) {
            return escapeCsv(`'${val}`);
          }
          return escapeCsv(val);
        })
        .join(delimiter)
    );
  }

  // 🔧 BOM UTF-8 para que Excel en español abra correctamente
  return '\uFEFF' + lines.join('\r\n');
}

// ═══════════════════════════════════════════════════
// Exports
// ═══════════════════════════════════════════════════
module.exports = {
  generateExcel,
  generateExcelMultiSheet,
  generateCsv,
  // Exponer helpers/constantes para testing
  NUM_FMTS,
  sanitizeSheetName,
  sanitizeCellValue,
};