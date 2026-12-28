// services/sri-consulta.service.js
// Consultas públicas al SRI (sin certificado digital):
//   - Datos de un contribuyente/proveedor por RUC (Catastro / ConsultaRuc).
//   - Comprobante electrónico autorizado por número de autorización / clave de acceso
//     (web service SOAP AutorizacionComprobantesOffline).
//
// Todas las respuestas y errores se normalizan con mensajes en español para el usuario.

const { XMLParser } = require('fast-xml-parser');

// ─── Endpoints oficiales del SRI ─────────────────────
const RUC_API_BASE = 'https://srienlinea.sri.gob.ec/sri-catastro-sujeto-servicio-internet/rest';
const CONSULTA_RUC_URL = `${RUC_API_BASE}/ConsultaRuc/obtenerPorNumerosRuc`;
const ESTABLECIMIENTOS_URL = `${RUC_API_BASE}/Establecimiento/consultarPorNumeroRuc`;

const WS_AUTORIZACION = {
  // Ambiente 1 = pruebas, Ambiente 2 = producción
  '1': 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
  '2': 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
};

const FETCH_TIMEOUT_MS = 20000;
const ESTABLECIMIENTOS_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

// ─── Caché en memoria (cortesía con los servicios públicos del SRI) ──
const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function clearCache() {
  cache.clear();
}

// ─── Error normalizado ───────────────────────────────
class SriConsultaError extends Error {
  constructor(message, { status = 502, code = 'SRI_ERROR', details = null } = {}) {
    super(message);
    this.name = 'SriConsultaError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ─── Helpers generales ───────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`[sri-consulta] ${prefix} ${msg}`);
};

function toArray(value) {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function toNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(String(value).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

function round2(value) {
  return Number((Number(value) || 0).toFixed(2));
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Catastro devuelve direcciones tipo "PICHINCHA / QUITO / IÑAQUITO / CALLE ..."
const PROVINCIAS_EC = {
  AZUAY: '01',
  BOLIVAR: '02',
  CANAR: '03',
  CARCHI: '04',
  COTOPAXI: '05',
  CHIMBORAZO: '06',
  'EL ORO': '07',
  ESMERALDAS: '08',
  GUAYAS: '09',
  IMBABURA: '10',
  LOJA: '11',
  'LOS RIOS': '12',
  MANABI: '13',
  'MORONA SANTIAGO': '14',
  NAPO: '15',
  PASTAZA: '16',
  PICHINCHA: '17',
  TUNGURAHUA: '18',
  'ZAMORA CHINCHIPE': '19',
  GALAPAGOS: '20',
  SUCUMBIOS: '21',
  ORELLANA: '22',
  'SANTO DOMINGO DE LOS TSACHILAS': '23',
  'SANTA ELENA': '24',
};

function findNode(obj, key) {
  if (obj == null || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  for (const value of Object.values(obj)) {
    const found = findNode(value, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

function parseMensajes(mensajesNode) {
  if (!mensajesNode || typeof mensajesNode !== 'object') return [];
  const list = toArray(mensajesNode.mensaje);
  return list
    .map((m) => {
      const msg = m && typeof m === 'object' ? m : { mensaje: String(m || '') };
      return {
        identificador: String(msg.identificador ?? ''),
        mensaje: String(msg.mensaje ?? ''),
        informacionAdicional: String(msg.informacionAdicional ?? ''),
        tipo: String(msg.tipo ?? ''),
      };
    })
    .filter((m) => m.mensaje || m.identificador);
}

async function fetchWithTimeout(url, { timeoutMs = FETCH_TIMEOUT_MS, ...options } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'ContadorApp/1.0 (consulta publica SRI)',
        Accept: 'application/json, text/xml, */*',
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new SriConsultaError(
        'El SRI tardó demasiado en responder. Intenta nuevamente en unos segundos.',
        { status: 504, code: 'SRI_TIMEOUT' }
      );
    }
    throw new SriConsultaError(
      'No se pudo conectar con el SRI. Verifica tu conexión e intenta nuevamente.',
      { status: 502, code: 'SRI_NETWORK_ERROR' }
    );
  } finally {
    clearTimeout(timer);
  }
}

// ─── Normalización de entradas ───────────────────────
function normalizeRuc(input) {
  const ruc = String(input || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(ruc)) {
    throw new SriConsultaError('Ingresa un RUC válido de 13 dígitos.', {
      status: 400,
      code: 'INVALID_RUC',
    });
  }
  return ruc;
}

const PROVINCIAS_CEDULA = new Set([
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
  '11', '12', '13', '14', '15', '16', '17', '18', '19', '20',
  '21', '22', '23', '24', '30',
]);

// Valida una cédula ecuatoriana (10 dígitos, módulo 10).
function isValidCedulaEC(cedula) {
  if (!/^\d{10}$/.test(cedula)) return false;
  if (!PROVINCIAS_CEDULA.has(cedula.slice(0, 2))) return false;
  if (Number(cedula[2]) >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let mult = Number(cedula[i]) * (i % 2 === 0 ? 2 : 1);
    if (mult > 9) mult -= 9;
    suma += mult;
  }
  const residuo = suma % 10;
  const esperado = residuo === 0 ? 0 : 10 - residuo;
  return Number(cedula[9]) === esperado;
}

/**
 * Acepta una cédula (10 dígitos) o un RUC (13 dígitos) y devuelve los datos
 * necesarios para consultar el catastro del SRI. Para una cédula se usa el RUC
 * asociado de persona natural (cédula + 001), ya que el catastro del SRI
 * consulta por RUC.
 */
function normalizeIdentificacion(input) {
  const digits = String(input || '').replace(/\D/g, '');
  if (/^\d{13}$/.test(digits)) {
    return { tipo: '04', identificacion: digits, ruc: digits };
  }
  if (/^\d{10}$/.test(digits)) {
    if (!isValidCedulaEC(digits)) {
      throw new SriConsultaError('Ingresa una cédula válida de 10 dígitos.', {
        status: 400,
        code: 'INVALID_CEDULA',
      });
    }
    return { tipo: '05', identificacion: digits, ruc: `${digits}001` };
  }
  throw new SriConsultaError(
    'Ingresa una cédula de 10 dígitos o un RUC de 13 dígitos para consultar el SRI.',
    { status: 400, code: 'INVALID_IDENTIFICACION' }
  );
}

async function consultarIdentificacionSRI(input) {
  const info = normalizeIdentificacion(input);
  try {
    const data = await consultarRucSRI(info.ruc);
    return {
      ...data,
      ruc: info.ruc,
      identificacion: info.identificacion,
      tipoIdentificacion: info.tipo,
    };
  } catch (err) {
    if (
      info.tipo === '05' &&
      err instanceof SriConsultaError &&
      err.code === 'RUC_NOT_FOUND'
    ) {
      throw new SriConsultaError(
        `No se encontraron datos en el SRI para la cédula ${info.identificacion}. Verifica que el número sea correcto.`,
        { status: 404, code: 'CEDULA_NOT_FOUND' }
      );
    }
    throw err;
  }
}

function normalizeClaveAcceso(input) {
  const clave = String(input || '').replace(/\D/g, '');
  if (!/^\d{49}$/.test(clave)) {
    throw new SriConsultaError(
      'El número de autorización o clave de acceso debe tener 49 dígitos.',
      { status: 400, code: 'INVALID_CLAVE' }
    );
  }
  return clave;
}

// ─── Parseo de fechas del SRI ────────────────────────
function parseSriDate(value) {
  if (!value) return null;
  const str = String(value).trim();
  let m = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

// ─── Mapeo de datos de RUC ───────────────────────────
function mapearDatosRuc(contribuyente, establecimientos = []) {
  if (!contribuyente) {
    throw new SriConsultaError('El SRI no devolvió datos para ese RUC.', {
      status: 404,
      code: 'RUC_NOT_FOUND',
    });
  }

  const listaEstablecimientos = toArray(establecimientos);
  const matriz =
    listaEstablecimientos.find((e) => String(e?.matriz || '').toUpperCase() === 'SI') ||
    listaEstablecimientos.find((e) => String(e?.numeroEstablecimiento || '') === '001') ||
    listaEstablecimientos[0] ||
    null;

  const direccion = matriz?.direccionCompleta || null;
  const partesDireccion = direccion
    ? String(direccion)
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  const [provinciaNombre = '', canton = '', parroquia = '', ...restoCalle] = partesDireccion;
  const provincia = PROVINCIAS_EC[normalizeText(provinciaNombre)] || '';

  const regimen = contribuyente.regimen || '';
  const regimenNorm = normalizeText(regimen);
  const isRimpe = /RIMPE|EMPRENDEDOR|POPULAR/.test(regimenNorm);
  let rimpeType = 'ninguno';
  if (isRimpe) {
    rimpeType = /POPULAR/.test(regimenNorm) ? 'negocio_popular' : 'emprendedor';
  }

  return {
    ruc: String(contribuyente.numeroRuc || ''),
    razonSocial: contribuyente.razonSocial || '',
    nombreComercial: matriz?.nombreFantasiaComercial || '',
    direccion,
    estado: contribuyente.estadoContribuyenteRuc || null,
    actividadEconomica: contribuyente.actividadEconomicaPrincipal || null,
    tipoContribuyente: contribuyente.tipoContribuyente || null,
    regimen: contribuyente.regimen || null,
    obligadoContabilidad: contribuyente.obligadoLlevarContabilidad === 'SI',
    agenteRetencion: contribuyente.agenteRetencion === 'SI',
    contribuyenteEspecial: contribuyente.contribuyenteEspecial === 'SI',
    isRimpe,
    rimpeType,
    representanteLegal: contribuyente.representantesLegales?.[0]?.nombre || null,
    provincia,
    canton,
    parroquia,
    calle: restoCalle.join(' / ') || '',
    fechaInicioActividades:
      contribuyente.informacionFechasContribuyente?.fechaInicioActividades || null,
    motivoCancelacionSuspension: contribuyente.motivoCancelacionSuspension || null,
  };
}

// ─── Consulta de RUC al SRI ──────────────────────────
async function consultarRucSRI(rucInput) {
  const ruc = normalizeRuc(rucInput);
  const cacheKey = `ruc:${ruc}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const url = `${CONSULTA_RUC_URL}?&ruc=${encodeURIComponent(ruc)}`;
  const res = await fetchWithTimeout(url, {
    headers: { Accept: 'application/json' },
  });

  if (res.status === 204 || res.status === 404) {
    throw new SriConsultaError(
      `No se encontraron datos en el SRI para el RUC ${ruc}. Verifica que el número sea correcto.`,
      { status: 404, code: 'RUC_NOT_FOUND' }
    );
  }

  if (!res.ok) {
    throw new SriConsultaError(
      `El servicio de consulta de RUC del SRI respondió con error (HTTP ${res.status}). Intenta nuevamente.`,
      { status: 502, code: 'SRI_HTTP_ERROR' }
    );
  }

  let payload;
  try {
    payload = await res.json();
  } catch {
    throw new SriConsultaError(
      'El SRI devolvió una respuesta inesperada al consultar el RUC.',
      { status: 502, code: 'SRI_BAD_RESPONSE' }
    );
  }

  const contribuyente = toArray(payload?.contribuyentes)[0];
  if (!contribuyente) {
    throw new SriConsultaError(
      `No se encontraron datos en el SRI para el RUC ${ruc}. Verifica que el número sea correcto.`,
      { status: 404, code: 'RUC_NOT_FOUND' }
    );
  }

  // Establecimientos (matriz): es información complementaria. Si falla, seguimos
  // con los datos básicos del contribuyente.
  let establecimientos = [];
  try {
    const resEst = await fetchWithTimeout(
      `${ESTABLECIMIENTOS_URL}?numeroRuc=${encodeURIComponent(ruc)}`,
      { headers: { Accept: 'application/json' }, timeoutMs: ESTABLECIMIENTOS_TIMEOUT_MS }
    );
    if (resEst.ok) {
      const dataEst = await resEst.json();
      establecimientos = Array.isArray(dataEst) ? dataEst : toArray(dataEst);
    }
  } catch (err) {
    log('warn', `No se pudieron obtener establecimientos para RUC ${ruc}: ${err.message}`);
  }

  const mapped = mapearDatosRuc(contribuyente, establecimientos);
  setCached(cacheKey, mapped);
  return mapped;
}

// ─── Parseo de XML de comprobantes ───────────────────
const COMPROBANTE_PARSER = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (_name, jpath) =>
    /(^|\.)detalles\.detalle$/.test(jpath) ||
    /(^|\.)impuestos\.impuesto$/.test(jpath) ||
    /(^|\.)totalConImpuestos\.totalImpuesto$/.test(jpath) ||
    /(^|\.)pagos\.pago$/.test(jpath),
});

const SOAP_PARSER = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  removeNSPrefix: true,
  isArray: (_name, jpath) =>
    /(^|\.)autorizaciones\.autorizacion$/.test(jpath) ||
    /(^|\.)mensajes\.mensaje$/.test(jpath),
});

const IVA_RATE_BY_CODIGO_PORCENTAJE = {
  '0': 0,
  '1': 0,
  '2': 12,
  '3': 14,
  '4': 15,
  '5': 5,
  '6': 8,
};

function getIvaRateFromImpuestos(impuestos) {
  const list = toArray(impuestos);
  const iva = list.find((imp) => String(imp?.codigo) === '2') || list[0] || null;
  if (!iva) return 0;

  const tarifa = toNumber(iva.tarifa, NaN);
  if (Number.isFinite(tarifa)) return Math.max(0, Math.min(100, tarifa));

  const mapped = IVA_RATE_BY_CODIGO_PORCENTAJE[String(iva.codigoPorcentaje)];
  return Number.isFinite(mapped) ? mapped : 0;
}

function mapFormaPagoSRI(codigo) {
  const code = String(codigo || '').trim();
  if (['02', '21'].includes(code)) return 'check';
  if (['03', '09', '10', '17', '20'].includes(code)) return 'transfer';
  if (['04', '05', '16', '18', '19'].includes(code)) return 'card';
  if (['11', '12'].includes(code)) return 'credit';
  if (['07', '08', '13', '14', '15', '22'].includes(code)) return 'other';
  return 'cash';
}

/**
 * Parsear el XML de un comprobante autorizado (factura / liquidación de compra).
 * Devuelve una estructura normalizada lista para precargar una compra.
 */
function parsearComprobanteXml(xmlString) {
  if (!xmlString || typeof xmlString !== 'string') {
    throw new SriConsultaError('El comprobante del SRI no contiene XML.', {
      status: 502,
      code: 'SRI_XML_INVALID',
    });
  }

  let parsed;
  try {
    parsed = COMPROBANTE_PARSER.parse(xmlString);
  } catch {
    throw new SriConsultaError(
      'No se pudo interpretar el XML del comprobante devuelto por el SRI.',
      { status: 502, code: 'SRI_XML_INVALID' }
    );
  }

  const tipoKey = Object.keys(parsed || {}).find((key) =>
    ['factura', 'liquidacionCompra', 'notaCredito', 'notaDebito', 'comprobanteRetencion', 'guiaRemision'].includes(key)
  );

  if (!tipoKey) {
    throw new SriConsultaError(
      'El XML del comprobante devuelto por el SRI no tiene el formato esperado.',
      { status: 502, code: 'SRI_XML_INVALID' }
    );
  }

  if (!['factura', 'liquidacionCompra'].includes(tipoKey)) {
    const etiquetas = {
      notaCredito: 'nota de crédito',
      notaDebito: 'nota de débito',
      comprobanteRetencion: 'comprobante de retención',
      guiaRemision: 'guía de remisión',
    };
    throw new SriConsultaError(
      `El comprobante consultado es una ${etiquetas[tipoKey] || tipoKey} y no una factura de compra.`,
      { status: 422, code: 'SRI_NOT_INVOICE' }
    );
  }

  const root = parsed[tipoKey];
  const infoTributaria = root?.infoTributaria;
  const infoFactura = root?.infoFactura || root?.infoLiquidacionCompra || {};

  if (!infoTributaria || !infoFactura) {
    throw new SriConsultaError(
      'El XML del comprobante devuelto por el SRI está incompleto.',
      { status: 502, code: 'SRI_XML_INVALID' }
    );
  }

  const detalles = toArray(root?.detalles?.detalle);
  const items = detalles.map((d) => ({
    productCode: String(d?.codigoPrincipal || d?.codigoAuxiliar || '').trim(),
    description: String(d?.descripcion || 'Producto').trim(),
    unit: 'Unidad',
    quantity: toNumber(d?.cantidad, 1),
    unitPrice: toNumber(d?.precioUnitario, 0),
    discount: toNumber(d?.descuento, 0),
    taxRate: getIvaRateFromImpuestos(d?.impuestos?.impuesto),
  }));

  const totalConImpuestos = toArray(infoFactura?.totalConImpuestos?.totalImpuesto);
  const ivaTotal = totalConImpuestos
    .filter((t) => String(t?.codigo) === '2')
    .reduce((sum, t) => sum + toNumber(t?.valor, 0), 0);

  const subtotal = toNumber(
    infoFactura.totalSinImpuestos,
    items.reduce((sum, it) => sum + it.quantity * it.unitPrice - it.discount, 0)
  );
  const descuento = toNumber(infoFactura.totalDescuento, 0);
  const total = toNumber(infoFactura.importeTotal, subtotal - descuento + ivaTotal);

  const establecimiento = String(
    infoTributaria.establecimiento || infoTributaria.estab || ''
  ).trim();
  const puntoEmision = String(
    infoTributaria.puntoEmision || infoTributaria.ptoEmi || ''
  ).trim();
  const secuencial = String(infoTributaria.secuencial || '').trim();
  const numero = [establecimiento, puntoEmision, secuencial].filter(Boolean).join('-');

  const pagos = toArray(infoFactura?.pagos?.pago);
  const primerPago = pagos[0] || {};

  const emisor = {
    ruc: String(infoTributaria.ruc || '').trim(),
    razonSocial: String(infoTributaria.razonSocial || '').trim(),
    nombreComercial: String(infoTributaria.nombreComercial || '').trim(),
    dirMatriz: String(infoTributaria.dirMatriz || '').trim(),
  };

  return {
    tipo: 'factura',
    numero,
    fechaEmision: parseSriDate(infoFactura.fechaEmision),
    subtotal: round2(subtotal),
    descuento: round2(descuento),
    iva: round2(ivaTotal),
    total: round2(total),
    moneda: /^DOLAR(ES)?$/i.test(String(infoFactura.moneda || '').trim())
      ? 'USD'
      : infoFactura.moneda || 'USD',
    formaPago: mapFormaPagoSRI(primerPago.formaPago),
    emisor,
    comprador: {
      tipoIdentificacion: infoFactura.tipoIdentificacionComprador || null,
      identificacion: infoFactura.identificacionComprador || null,
      razonSocial: infoFactura.razonSocialComprador || null,
      direccion: infoFactura.direccionComprador || null,
    },
    items,
  };
}

/**
 * Parsear la respuesta SOAP de AutorizacionComprobantesOffline.
 */
function parsearRespuestaAutorizacion(xmlString) {
  let parsed;
  try {
    parsed = SOAP_PARSER.parse(xmlString);
  } catch {
    throw new SriConsultaError(
      'El SRI devolvió una respuesta que no se pudo interpretar.',
      { status: 502, code: 'SRI_BAD_RESPONSE' }
    );
  }

  let autorizacion = findNode(parsed, 'autorizacion');
  if (Array.isArray(autorizacion)) autorizacion = autorizacion[0];

  const claveConsultada = findNode(parsed, 'claveAccesoConsultada');

  if (!autorizacion || typeof autorizacion !== 'object') {
    return {
      encontrado: false,
      claveAcceso: claveConsultada ? String(claveConsultada) : null,
      estado: null,
      numeroAutorizacion: null,
      fechaAutorizacion: null,
      comprobante: null,
      mensajes: parseMensajes(findNode(parsed, 'mensajes')),
    };
  }

  return {
    encontrado: true,
    claveAcceso: claveConsultada ? String(claveConsultada) : null,
    estado: autorizacion.estado ? String(autorizacion.estado) : null,
    numeroAutorizacion: autorizacion.numeroAutorizacion
      ? String(autorizacion.numeroAutorizacion)
      : null,
    fechaAutorizacion: autorizacion.fechaAutorizacion
      ? String(autorizacion.fechaAutorizacion)
      : null,
    comprobante:
      typeof autorizacion.comprobante === 'string'
        ? autorizacion.comprobante
        : autorizacion.comprobante
        ? String(autorizacion.comprobante)
        : null,
    mensajes: parseMensajes(autorizacion.mensajes),
  };
}

// ─── Consulta de comprobante autorizado ──────────────
function buildAutorizacionEnvelope(claveAcceso) {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:ec="http://ec.gob.sri.ws.autorizacion">' +
    '<soapenv:Header/>' +
    '<soapenv:Body>' +
    '<ec:autorizacionComprobante>' +
    `<claveAccesoComprobante>${claveAcceso}</claveAccesoComprobante>` +
    '</ec:autorizacionComprobante>' +
    '</soapenv:Body>' +
    '</soapenv:Envelope>'
  );
}

async function consultarComprobanteSRI(claveInput) {
  const clave = normalizeClaveAcceso(claveInput);
  const cacheKey = `comp:${clave}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  // La posición 24 de la clave de acceso (índice 23) indica el ambiente:
  // 1 = pruebas, 2 = producción.
  const ambiente = clave[23] === '1' ? '1' : '2';
  const endpoint = WS_AUTORIZACION[ambiente];

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: '',
      Accept: 'text/xml',
    },
    body: buildAutorizacionEnvelope(clave),
  });

  if (!res.ok) {
    throw new SriConsultaError(
      `El servicio de consulta del SRI respondió con error (HTTP ${res.status}). Intenta nuevamente.`,
      { status: 502, code: 'SRI_HTTP_ERROR' }
    );
  }

  const responseXml = await res.text();
  const auth = parsearRespuestaAutorizacion(responseXml);

  if (!auth.encontrado || !auth.estado) {
    throw new SriConsultaError(
      'El SRI no devolvió información para esa clave de acceso. Verifica que el número de autorización sea correcto.',
      { status: 404, code: 'SRI_NOT_FOUND' }
    );
  }

  if (auth.estado !== 'AUTORIZADO') {
    const detalle = auth.mensajes
      .map((m) => [m.mensaje, m.informacionAdicional].filter(Boolean).join(': '))
      .filter(Boolean)
      .join(' | ');
    throw new SriConsultaError(
      `El comprobante no está autorizado por el SRI (estado: ${auth.estado}).${detalle ? ` ${detalle}` : ''}`,
      {
        status: 422,
        code: 'SRI_NOT_AUTHORIZED',
        details: { estado: auth.estado, mensajes: auth.mensajes },
      }
    );
  }

  if (!auth.comprobante) {
    throw new SriConsultaError(
      'El SRI no devolvió el XML del comprobante autorizado.',
      { status: 502, code: 'SRI_XML_MISSING' }
    );
  }

  const comprobante = parsearComprobanteXml(auth.comprobante);

  // Enriquecer con datos del proveedor desde el catastro público (mejor esfuerzo).
  let proveedor = null;
  if (comprobante.emisor?.ruc) {
    try {
      proveedor = await consultarRucSRI(comprobante.emisor.ruc);
    } catch (err) {
      log('warn', `Sin datos de RUC para ${comprobante.emisor.ruc}: ${err.message}`);
      proveedor = {
        ruc: comprobante.emisor.ruc,
        razonSocial: comprobante.emisor.razonSocial,
        nombreComercial: comprobante.emisor.nombreComercial || '',
        direccion: comprobante.emisor.dirMatriz || '',
        estado: null,
        isRimpe: false,
        rimpeType: 'ninguno',
        agenteRetencion: false,
        contribuyenteEspecial: false,
        obligadoContabilidad: false,
        provincia: '',
        canton: '',
        parroquia: '',
      };
    }
  }

  const result = {
    estado: auth.estado,
    ambiente,
    claveAcceso: auth.numeroAutorizacion || auth.claveAcceso || clave,
    numeroAutorizacion: auth.numeroAutorizacion || auth.claveAcceso || clave,
    fechaAutorizacion: auth.fechaAutorizacion || null,
    comprobante,
    proveedor,
  };

  setCached(cacheKey, result);
  return result;
}

module.exports = {
  SriConsultaError,
  normalizeRuc,
  normalizeIdentificacion,
  isValidCedulaEC,
  normalizeClaveAcceso,
  parseSriDate,
  mapearDatosRuc,
  parsearComprobanteXml,
  parsearRespuestaAutorizacion,
  consultarRucSRI,
  consultarIdentificacionSRI,
  consultarComprobanteSRI,
  clearCache,
};
