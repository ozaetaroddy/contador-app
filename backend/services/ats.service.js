const { create } = require('xmlbuilder2');

// ─── Constantes ──────────────────────────────────────
// Códigos SRI para `tpIdProv` (proveedor en compras)
const TP_ID_PROV = {
  RUC: '01',
  CEDULA: '02',
  PASAPORTE: '03',
  CONSUMIDOR_FINAL: '04',
  EXTERIOR: '08',
  PLACA: '09',
};

// Códigos SRI para `tpIdCliente` (cliente en ventas)
const TP_ID_CLIENTE = {
  RUC: '04',
  CEDULA: '05',
  PASAPORTE: '06',
  CONSUMIDOR_FINAL: '07',
  EXTERIOR: '08',
};

// Mapeo desde `Contact.taxType` (04-09) a códigos ATS
// `Contact` usa el estándar de factura electrónica (04=RUC), ATS usa otros
const CONTACT_TAXTYPE_TO_ATS_PROV = {
  '04': '01', // RUC → 01
  '05': '02', // Cédula → 02
  '06': '03', // Pasaporte → 03
  '07': '04', // Consumidor Final → 04
  '08': '08', // Exterior → 08
  '09': '09', // Placa → 09
};

const CONTACT_TAXTYPE_TO_ATS_CLIENTE = {
  '04': '04', // RUC → 04
  '05': '05', // Cédula → 05
  '06': '06', // Pasaporte → 06
  '07': '07', // Consumidor Final → 07
  '08': '08', // Exterior → 08
};

// Códigos de tipo de comprobante (SRI)
const TIPO_COMPROBANTE = {
  '01': 'Factura',
  '02': 'Nota de venta',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Comprobante de retención',
  '08': 'Comprobante de venta RISE',
  '09': 'Recibo de caja',
  '10': 'Ticket',
  '11': 'Recibo de ingresos',
  '12': 'Documento del exterior',
  '13': 'Comprobante de pago del exterior',
};

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [ats] ${msg}`);
};

// ─── Helpers ────────────────────────────────────────

/**
 * 🔧 FIX 1: fecha dd/mm/yyyy UTC-safe (independiente del locale del servidor).
 * SRI exige formato dd/mm/yyyy exacto, no depende del locale.
 */
function formatSRI(date) {
  if (!date) return '';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/**
 * Extrae establecimiento, puntoEmision, secuencial de un número de comprobante.
 * Formato esperado: `001-001-000000001`
 * Si no se puede parsear, devuelve valores por defecto seguros.
 */
function parseComprobanteNumber(comprobante, defaultEstab = '001', defaultPE = '001') {
  if (!comprobante || typeof comprobante !== 'string') {
    return { estab: defaultEstab, pe: defaultPE, secuencial: '000000001' };
  }
  const parts = comprobante.split('-');
  return {
    estab: parts[0]?.padStart(3, '0') || defaultEstab,
    pe: parts[1]?.padStart(3, '0') || defaultPE,
    secuencial: parts[2]?.padStart(9, '0') || '000000001',
  };
}

/**
 * Determina `tpIdProv` para compras.
 * Prioridad: `taxType` explícito > inferencia por longitud.
 */
function getTpIdProv(doc) {
  // Si el caller pasa `taxType` (Contact.taxType 04-09), mapear
  if (doc.taxType && CONTACT_TAXTYPE_TO_ATS_PROV[doc.taxType]) {
    return CONTACT_TAXTYPE_TO_ATS_PROV[doc.taxType];
  }
  // Si el caller ya pasa el código ATS directo (01-09)
  if (doc.tpIdProv && Object.values(TP_ID_PROV).includes(doc.tpIdProv)) {
    return doc.tpIdProv;
  }
  // Fallback: inferir por longitud de `identificacion`
  const id = String(doc.identificacion || '').trim();
  if (id === '9999999999999') return TP_ID_PROV.CONSUMIDOR_FINAL;
  if (id.length === 13) return TP_ID_PROV.RUC;
  if (id.length === 10) return TP_ID_PROV.CEDULA;
  if (id.length > 0) return TP_ID_PROV.PASAPORTE;
  return TP_ID_PROV.CONSUMIDOR_FINAL;
}

/**
 * Determina `tpIdCliente` para ventas.
 */
function getTpIdCliente(doc) {
  if (doc.taxType && CONTACT_TAXTYPE_TO_ATS_CLIENTE[doc.taxType]) {
    return CONTACT_TAXTYPE_TO_ATS_CLIENTE[doc.taxType];
  }
  if (doc.tpIdCliente && Object.values(TP_ID_CLIENTE).includes(doc.tpIdCliente)) {
    return doc.tpIdCliente;
  }
  const id = String(doc.identificacion || '').trim();
  if (id === '9999999999999') return TP_ID_CLIENTE.CONSUMIDOR_FINAL;
  if (id.length === 13) return TP_ID_CLIENTE.RUC;
  if (id.length === 10) return TP_ID_CLIENTE.CEDULA;
  if (id.length > 0) return TP_ID_CLIENTE.PASAPORTE;
  return TP_ID_CLIENTE.CONSUMIDOR_FINAL;
}

/**
 * Sanitiza string para XML (quita caracteres de control, normaliza espacios).
 */
function xmlSafe(value, maxLength = 500) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') // chars de control
    .trim()
    .slice(0, maxLength);
}

/**
 * Formatea monto numérico a string con 2 decimales.
 */
function num(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0.00';
  return Math.abs(n) < 0.005 ? '0.00' : n.toFixed(2);
}

/**
 * Determina la tarifa de IVA de un documento ATS.
 * Prioriza `taxRate` explícito; si no viene, la infiere de iva / base.
 */
function inferTaxRate(doc) {
  if (doc.taxRate !== undefined && doc.taxRate !== null && doc.taxRate !== '') {
    return Number(doc.taxRate);
  }
  const base = Number(doc.base || 0);
  const iva = Number(doc.iva || 0);
  if (base > 0 && iva > 0) {
    return Math.round((iva / base) * 100 * 100) / 100;
  }
  return 0;
}

/**
 * Valida que la empresa tenga los datos mínimos requeridos para el ATS.
 */
function validateCompany(company) {
  const errors = [];
  if (!company) {
    errors.push('company es obligatoria');
    return errors;
  }
  if (!company.ruc || String(company.ruc).length !== 13) {
    errors.push('company.ruc debe tener 13 dígitos');
  }
  if (!company.razonSocial || !String(company.razonSocial).trim()) {
    errors.push('company.razonSocial es obligatoria');
  }
  return errors;
}

// ═══════════════════════════════════════════════════
// Generador principal
// ═══════════════════════════════════════════════════
/**
 * Genera el XML del Anexo Transaccional Simplificado (ATS) según el esquema del SRI.
 *
 * @param {Object} company - Documento Company (ruc, razonSocial, establecimiento, puntoEmision, ...)
 * @param {Object} data - Datos agregados:
 *   {
 *     ventas: { total: Number },
 *     compras: { total: Number },
 *     detalle: {
 *       ventas: [{ fecha, comprobante, identificacion, razonSocial, base, iva, total, autorizacion, taxType?, retIva?, retRenta? }],
 *       compras: [{ fecha, comprobante, identificacion, razonSocial, base, iva, total, autorizacion, taxType?, codSustento?, tipoComprobante?, retBien10?, retServ20?, ... }],
 *     },
 *   }
 * @param {Number} year
 * @param {Number} month
 * @returns {String} XML string
 */
function generateAtsXml(company, data, year, month) {
  // ─── Validaciones ─────────────────────────────────
  const companyErrors = validateCompany(company);
  if (companyErrors.length > 0) {
    throw new Error(`Datos de empresa inválidos para ATS: ${companyErrors.join(', ')}`);
  }
  if (!year || !month || month < 1 || month > 12) {
    throw new Error(`Período inválido: year=${year}, month=${month}`);
  }

  // Sanitizar company
  const compRuc = xmlSafe(company.ruc, 13);
  const compRazonSocial = xmlSafe(company.razonSocial, 300);
  const compEstab = xmlSafe(company.establecimiento || '001', 3) || '001';
  const compPE = xmlSafe(company.puntoEmision || '001', 3) || '001';

  // ─── Calcular totales ─────────────────────────────
  const salesDetail = data.detalle?.ventas || [];
  const purchasesDetail = data.detalle?.compras || [];

  // totalVentas = suma de ventas detalladas (o data.ventas.total si viene)
  const totalVentas = Number(
    (data.ventas?.total !== undefined
      ? Number(data.ventas.total)
      : salesDetail.reduce((s, v) => s + (Number(v.total) || 0), 0)
    ).toFixed(2)
  );

  // ─── ROOT ─────────────────────────────────────────
  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('iva', {
      xmlns: 'http://www.sri.gob.ec/ats',
      version: '1.0.0',
    });

  // ─── CABECERA ─────────────────────────────────────
  root.ele('TipoIDInformante').txt('R').up();
  root.ele('IdInformante').txt(compRuc).up();
  root.ele('razonSocial').txt(compRazonSocial).up();
  root.ele('Anio').txt(String(year)).up();
  root.ele('Mes').txt(String(month).padStart(2, '0')).up();
  root.ele('numEstabRuc').txt(compEstab).up();
  root.ele('totalVentas').txt(num(totalVentas)).up();
  root.ele('codigoOperativo').txt('IVA').up();

  // ─── COMPRAS ──────────────────────────────────────
  // Nota: los campos `establecimiento`, `puntoEmision`, `secuencial` en
  // `detalleCompras` se refieren al SUSTENTO (la factura del proveedor),
  // NO al establecimiento de la empresa que declara.
  const comprasNode = root.ele('compras');

  purchasesDetail.forEach((c, idx) => {
    try {
      const det = comprasNode.ele('detalleCompras');

      // 🔧 FIX 3: parsear el comprobante del PROVEEDOR (no usar company.establecimiento)
      const parsed = parseComprobanteNumber(c.comprobante, '001', '001');

      // 🔧 FIX 5: codSustento debe venir del documento de sustento
      const codSustento = c.codSustento || c.sustentoCodigo || '01';

      // 🔧 FIX 4: tipoComprobante del sustento
      const tipoComprobante = c.tipoComprobante || codSustento;

      const base = Number(c.base || 0);
      const iva = Number(c.iva || 0);
      const total = Number(c.total || base + iva);

      // Fecha de emisión del sustento (factura del proveedor)
      const fechaEmision = formatSRI(c.fecha);
      // Fecha de registro en el sistema del contribuyente
      // Generalmente coincide con fechaEmision, pero puede ser posterior
      // Si el caller proporciona `fechaRegistro`, usarla; si no, usar fechaEmision
      const fechaRegistro = c.fechaRegistro ? formatSRI(c.fechaRegistro) : fechaEmision;

      // Validar campos mínimos
      if (!fechaEmision) {
        log('warn', `Compra #${idx + 1} (${c.comprobante}): fechaEmision inválida, saltando`);
        det.remove();
        return;
      }
      if (!c.identificacion) {
        log('warn', `Compra #${idx + 1} (${c.comprobante}): sin identificación, saltando`);
        det.remove();
        return;
      }

      det.ele('codSustento').txt(xmlSafe(codSustento, 2)).up();
      det.ele('tpIdProv').txt(getTpIdProv(c)).up();
      det.ele('idProv').txt(xmlSafe(c.identificacion, 20)).up();
      det.ele('tipoComprobante').txt(xmlSafe(tipoComprobante, 2)).up();
      // 🔧 FIX 11: parteRel configurable (por defecto 'NO')
      det.ele('parteRel').txt(xmlSafe(c.parteRel || 'NO', 2)).up();
      det.ele('fechaRegistro').txt(fechaRegistro).up();
      // 🔧 FIX 3: establecimiento/puntoEmision/secuencial DEL PROVEEDOR
      det.ele('establecimiento').txt(parsed.estab).up();
      det.ele('puntoEmision').txt(parsed.pe).up();
      det.ele('secuencial').txt(parsed.secuencial).up();
      det.ele('autorizacion').txt(xmlSafe(c.autorizacion || '', 49)).up();
      det.ele('fechaEmision').txt(fechaEmision).up();
      det.ele('razonSocialProv').txt(xmlSafe(c.razonSocial || '', 300)).up();

      // Distinguir baseImponible / baseImpGrav / baseImpExe / baseNoGraIva.
      // Si el caller ya desglosa las bases, se respetan; si no, se infieren
      // de la tarifa efectiva (sin asumir 15% por defecto).
      const taxRate = inferTaxRate(c);
      const hasBreakdown =
        c.baseImpGrav !== undefined ||
        c.baseImpExe !== undefined ||
        c.baseNoGraIva !== undefined;

      let baseImpGrav = hasBreakdown ? Number(c.baseImpGrav || 0) : 0;
      let baseImpExe = hasBreakdown ? Number(c.baseImpExe || 0) : 0;
      let baseNoGraIva = hasBreakdown ? Number(c.baseNoGraIva || 0) : 0;

      if (!hasBreakdown) {
        if (taxRate === 0) {
          // Tarifa 0% de IVA se informa como base no gravada en el ATS
          baseNoGraIva = base;
        } else {
          baseImpGrav = base;
        }
      }

      const baseImponible =
        c.baseImponible !== undefined ? Number(c.baseImponible) : base;

      det.ele('baseNoGraIva').txt(num(baseNoGraIva)).up();
      det.ele('baseImponible').txt(num(baseImponible)).up();
      det.ele('baseImpGrav').txt(num(baseImpGrav)).up();
      det.ele('baseImpExe').txt(num(baseImpExe)).up();
      det.ele('montoIce').txt(num(c.ice || 0)).up();
      det.ele('montoIva').txt(num(iva)).up();

      // 🔧 FIX 7: retenciones aplicadas por la empresa al proveedor
      // Distribución por categoría según código SRI.
      // Si el caller proporciona los valores por categoría, usarlos.
      // Si no, se dejan en 0.00 (limitación documentada).
      det.ele('valRetBien10').txt(num(c.retBien10 || 0)).up();
      det.ele('valRetServ20').txt(num(c.retServ20 || 0)).up();
      det.ele('valorRetBienes').txt(num(c.retBienes || 0)).up();
      det.ele('valRetServ50').txt(num(c.retServ50 || 0)).up();
      det.ele('valorRetServicios').txt(num(c.retServicios || 0)).up();
      det.ele('valRetServ100').txt(num(c.retServ100 || 0)).up();

      // 🔧 FIX 11: pago al exterior configurable
      const pagoLocExt = c.pagoLocExt || '01'; // 01 = local, 02 = exterior
      det.ele('pagoLocExt').txt(xmlSafe(pagoLocExt, 2)).up();
      det.ele('paisEfecPago').txt(pagoLocExt === '01' ? 'NA' : xmlSafe(c.paisEfecPago || 'NA', 3)).up();
      det.ele('aplicConvDur').txt(xmlSafe(c.aplicConvDur || 'NA', 2)).up();
      det.ele('paisConvDur').txt(xmlSafe(c.paisConvDur || 'NA', 3)).up();

      // 🔧 FIX 2: `denoProv` NO existe en el esquema SRI → REMOVIDO
    } catch (err) {
      log('error', `Error procesando compra #${idx + 1} (${c.comprobante}): ${err.message}`);
      // Si ya se agregó el nodo parcial, intentar removerlo
      // (en la práctica, rara vez falla aquí porque usamos defaults seguros)
    }
  });

  // ─── VENTAS ───────────────────────────────────────
  const ventasNode = root.ele('ventas');

  salesDetail.forEach((v, idx) => {
    try {
      const det = ventasNode.ele('detalleVentas');

      const fechaEmision = formatSRI(v.fecha);
      if (!fechaEmision) {
        log('warn', `Venta #${idx + 1} (${v.comprobante}): fechaEmision inválida, saltando`);
        det.remove();
        return;
      }
      if (!v.identificacion) {
        log('warn', `Venta #${idx + 1} (${v.comprobante}): sin identificación, saltando`);
        det.remove();
        return;
      }

      const base = Number(v.base || 0);
      const iva = Number(v.iva || 0);
      const taxRate = inferTaxRate(v);
      const hasBreakdown =
        v.baseImpGrav !== undefined ||
        v.baseImpExe !== undefined ||
        v.baseNoGraIva !== undefined;

      let baseImpGrav = hasBreakdown ? Number(v.baseImpGrav || 0) : 0;
      let baseImpExe = hasBreakdown ? Number(v.baseImpExe || 0) : 0;
      let baseNoGraIva = hasBreakdown ? Number(v.baseNoGraIva || 0) : 0;
      if (!hasBreakdown) {
        if (taxRate === 0) {
          // Tarifa 0% de IVA se informa como base no gravada en el ATS
          baseNoGraIva = base;
        } else {
          baseImpGrav = base;
        }
      }
      const baseImponible =
        v.baseImponible !== undefined ? Number(v.baseImponible) : base;

      det.ele('tpIdCliente').txt(getTpIdCliente(v)).up();
      det.ele('idCliente').txt(xmlSafe(v.identificacion, 20)).up();
      det.ele('parteRelVtas').txt(xmlSafe(v.parteRelVtas || 'NO', 2)).up();
      // 🔧 FIX 4: tipoComprobante real
      det.ele('tipoComprobante').txt(xmlSafe(v.tipoComprobante || '01', 2)).up();
      det.ele('tipoEmision').txt('E').up(); // E = electrónica
      det.ele('numeroComprobantes').txt(String(v.numeroComprobantes || 1)).up();
      det.ele('baseNoGraIva').txt(num(baseNoGraIva)).up();
      det.ele('baseImponible').txt(num(baseImponible)).up();
      det.ele('baseImpGrav').txt(num(baseImpGrav)).up();
      det.ele('baseImpExe').txt(num(baseImpExe)).up();
      det.ele('montoIce').txt(num(v.ice || 0)).up();
      det.ele('montoIva').txt(num(iva)).up();
      // 🔧 FIX 6: retenciones recibidas de clientes (si el caller las provee)
      det.ele('valorRetIva').txt(num(v.retIva || 0)).up();
      det.ele('valorRetRenta').txt(num(v.retRenta || 0)).up();
    } catch (err) {
      log('error', `Error procesando venta #${idx + 1} (${v.comprobante}): ${err.message}`);
    }
  });

  // ─── VENTAS POR ESTABLECIMIENTO ───────────────────
  // 🔧 FIX 8: agrupar por establecimiento (extraído del comprobante)
  const salesByEstab = new Map();

  salesDetail.forEach((v) => {
    const parsed = parseComprobanteNumber(v.comprobante, compEstab, compPE);
    const estab = parsed.estab;
    if (!salesByEstab.has(estab)) {
      salesByEstab.set(estab, { total: 0, iva: 0, count: 0 });
    }
    const entry = salesByEstab.get(estab);
    entry.total += Number(v.total || 0);
    entry.iva += Number(v.iva || 0);
    entry.count++;
  });

  // Si no hay ventas detalladas, agregar el establecimiento principal con 0
  if (salesByEstab.size === 0) {
    salesByEstab.set(compEstab, { total: 0, iva: 0, count: 0 });
  }

  const ventasEstabNode = root.ele('ventasEstablecimiento');
  for (const [estab, info] of salesByEstab.entries()) {
    const ve = ventasEstabNode.ele('ventaEst');
    ve.ele('codEstab').txt(estab).up();
    ve.ele('ventasEstab').txt(num(info.total)).up();
    // 🔧 FIX 9: ivaComp = IVA de las ventas de este establecimiento
    ve.ele('ivaComp').txt(num(info.iva)).up();
  }

  // ─── Output ───────────────────────────────────────
  const xml = root.end({ prettyPrint: true });

  log(
    'info',
    `ATS ${year}-${String(month).padStart(2, '0')} generado: ${salesDetail.length} ventas, ${purchasesDetail.length} compras, totalVentas=$${num(totalVentas)}`
  );

  return xml;
}

module.exports = {
  generateAtsXml,
  // Exponer helpers para tests / usos avanzados
  formatSRI,
  parseComprobanteNumber,
  TP_ID_PROV,
  TP_ID_CLIENTE,
  TIPO_COMPROBANTE,
};