const { FacturacionElectronicaEC } = require('facturacion-electronica-ec');
const MongoSequenceProvider = require('./MongoSequenceProvider');
const { decryptBuffer } = require('./encryption.service');

// ═══════════════════════════════════════════════════
// Constantes
// ═══════════════════════════════════════════════════
const VALID_AMBIENTES = {
  '1': { name: 'pruebas', label: 'PRUEBAS' },
  '2': { name: 'produccion', label: 'PRODUCCIÓN' },
};

const REQUIRED_EMISOR_FIELDS = ['ruc', 'razonSocial', 'dirMatriz'];

// Días antes del vencimiento para empezar a avisar
const CERT_EXPIRY_WARNING_DAYS = 30;

// Códigos de error transitorios (red/servidor)
const TRANSIENT_ERROR_CODES = [
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN',
];

const TRANSIENT_ERROR_KEYWORDS = [
  'socket hang up', 'timeout', 'network', 'temporarily unavailable',
  'econnreset', 'etimedout',
];

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌', success: '✅' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [sri] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Validaciones exportables (usables en controllers)
// ═══════════════════════════════════════════════════

/**
 * Valida que la empresa tenga los campos mínimos para crear el cliente SRI.
 * Retorna un array de errores (vacío si todo OK).
 *
 * Uso en controller:
 *   const errors = validateCompanyForSri(company);
 *   if (errors.length) return res.status(400).json({ message: errors.join('; ') });
 */
function validateCompanyForSri(company) {
  const errors = [];

  if (!company) {
    return ['company es requerido'];
  }
  if (!company._id) {
    errors.push('company._id es requerido');
  }

  // Campos del emisor
  for (const field of REQUIRED_EMISOR_FIELDS) {
    if (!company[field] || !String(company[field]).trim()) {
      errors.push(`company.${field} es requerido`);
    }
  }

  if (company.ruc && String(company.ruc).length !== 13) {
    errors.push(`company.ruc debe tener 13 dígitos (recibido: "${company.ruc}")`);
  }

  // Certificado
  if (!company.certificado) {
    errors.push('company.certificado es requerido (debe subir el certificado primero)');
    return errors; // no podemos validar más sin certificado
  }
  if (!company.certificado.p12Encrypted) {
    errors.push('company.certificado.p12Encrypted es requerido (falta subir el .p12)');
  }
  if (!company.certificado.p12PasswordEncrypted) {
    errors.push('company.certificado.p12PasswordEncrypted es requerido');
  }

  // Ambiente
  const ambiente = company.ambienteSRI || '1';
  if (!VALID_AMBIENTES[ambiente]) {
    errors.push(
      `company.ambienteSRI inválido: "${ambiente}". Debe ser '1' (pruebas) o '2' (producción)`
    );
  }

  // Vencimiento del certificado
  if (company.certificado.expiresAt) {
    const expiresAt = new Date(company.certificado.expiresAt);
    if (!isNaN(expiresAt.getTime())) {
      const daysRemaining = Math.floor((expiresAt - Date.now()) / (1000 * 60 * 60 * 24));
      if (daysRemaining < 0) {
        errors.push(
          `El certificado está VENCIDO desde hace ${Math.abs(daysRemaining)} días ` +
          `(${expiresAt.toISOString().slice(0, 10)}). Renueva antes de emitir.`
        );
      }
    }
  }

  return errors;
}

/**
 * Verifica el estado de vencimiento del certificado.
 * Retorna { isExpired, isExpiring, daysRemaining, expiresAt } o null si no hay fecha.
 *
 * Uso en controller/frontend:
 *   const status = checkCertificateExpiry(company);
 *   if (status?.isExpiring) mostrarAlerta(`Vence en ${status.daysRemaining} días`);
 */
function checkCertificateExpiry(company) {
  const expiresAt = company?.certificado?.expiresAt;
  if (!expiresAt) return null;

  const d = new Date(expiresAt);
  if (isNaN(d.getTime())) return null;

  const daysRemaining = Math.floor((d - Date.now()) / (1000 * 60 * 60 * 24));

  return {
    isExpired: daysRemaining < 0,
    isExpiring: daysRemaining >= 0 && daysRemaining < CERT_EXPIRY_WARNING_DAYS,
    daysRemaining,
    expiresAt: d,
  };
}

/**
 * Determina si un error del SRI es transitorio (red/servidor) vs permanente.
 *
 * Uso en controller:
 *   if (isTransientSriError(err)) {
 *     return res.status(502).json({ message: 'Error temporal del SRI', canRetry: true });
 *   }
 *   return res.status(400).json({ message: 'El SRI rechazó la factura', canRetry: false });
 */
function isTransientSriError(err) {
  if (!err) return false;

  const msg = String(err.message || '').toLowerCase();
  const code = String(err.code || '');

  // Errores de red
  if (TRANSIENT_ERROR_CODES.some((t) => code.includes(t))) return true;
  if (TRANSIENT_ERROR_KEYWORDS.some((t) => msg.includes(t))) return true;

  // HTTP 5xx (SRI server error, no client error)
  if (err.response?.status >= 500 && err.response?.status < 600) return true;

  return false;
}

// ═══════════════════════════════════════════════════
// Clasificación de errores de emisión
// ═══════════════════════════════════════════════════

const VALIDATION_ERROR_CODES = new Set([
  'VALIDATION',
  'XML_BUILD',
  'XML_STRUCTURE',
  'CONFIGURATION',
]);

/**
 * Traduce un error lanzado por la librería SRI a una respuesta HTTP clara.
 * Distingue errores de datos/firma (no reintentar sin corregir) de errores
 * de comunicación (reintentables).
 */
function describeSriEmissionError(err) {
  const code = err?.code || null;
  const detail = err?.message || 'Error desconocido';
  const extra = {};
  if (err?.claveAcceso) extra.claveAcceso = err.claveAcceso;
  if (err?.xmlFirmado) extra.xmlFirmado = err.xmlFirmado;

  if (VALIDATION_ERROR_CODES.has(code)) {
    return {
      status: 400,
      message: `Los datos del comprobante no son válidos para el SRI: ${detail}`,
      detail,
      code,
      retryable: true,
      ...extra,
    };
  }

  if (code === 'SIGNING') {
    return {
      status: 400,
      message: `No se pudo firmar el comprobante con el certificado configurado: ${detail}`,
      detail,
      code,
      retryable: true,
      ...extra,
    };
  }

  if (code === 'SRI_COMMUNICATION') {
    return {
      status: 502,
      message: 'Error al comunicarse con el SRI. Se puede reintentar.',
      detail,
      code,
      retryable: true,
      ...extra,
    };
  }

  return {
    status: 502,
    message: 'No se pudo emitir el comprobante. Se puede reintentar.',
    detail,
    code,
    retryable: true,
    ...extra,
  };
}

// ═══════════════════════════════════════════════════
// Cliente SRI
// ═══════════════════════════════════════════════════

/**
 * Crea una instancia de FacturacionElectronicaEC para una empresa.
 *
 * @param {Object} company - Documento Company con certificado configurado
 * @returns {FacturacionElectronicaEC}
 * @throws {Error} Si faltan datos o el certificado está vencido
 */
/**
 * Extrae el secuencial (9 dígitos) del número de comprobante
 * `EST-PE-000000000` (p. ej. "001-001-000000003" → "000000003").
 */
function secuencialFromNumber(number) {
  const match = String(number || '').trim().match(/^\d{3}-\d{3}-(\d{9})$/);
  return match ? match[1] : null;
}

/**
 * Envuelve el SequenceProvider de Mongo para que la emisión use el
 * secuencial que ya tiene asignado el documento (su `number`) en lugar de
 * consumir uno nuevo. Solo si la librería reintenta internamente por
 * Error 70 se recurre al secuencial siguiente del proveedor base.
 */
function createDocumentSequenceProvider(baseProvider, fixedSecuencial) {
  if (!fixedSecuencial) return baseProvider;
  let firstCall = true;
  let usedBase = false;
  return {
    async next(establecimiento, puntoEmision, documentType) {
      if (firstCall) {
        firstCall = false;
        log(
          'info',
          `Usando secuencial del documento ${fixedSecuencial} para ${documentType}`
        );
        return fixedSecuencial;
      }
      usedBase = true;
      return baseProvider.next(establecimiento, puntoEmision, documentType);
    },
    async rollback(establecimiento, puntoEmision, documentType) {
      // El secuencial fijo no se consumió del contador; no hay que devolverlo.
      if (!usedBase || typeof baseProvider.rollback !== 'function') return;
      return baseProvider.rollback(establecimiento, puntoEmision, documentType);
    },
    async peek(...args) {
      return typeof baseProvider.peek === 'function'
        ? baseProvider.peek(...args)
        : null;
    },
    async getCurrent(...args) {
      return typeof baseProvider.getCurrent === 'function'
        ? baseProvider.getCurrent(...args)
        : null;
    },
  };
}

function createSriClient(company, options = {}) {
  // 1. Validaciones
  const errors = validateCompanyForSri(company);
  if (errors.length > 0) {
    throw new Error(
      `No se puede crear cliente SRI:\n  - ${errors.join('\n  - ')}`
    );
  }

  // 2. Desencriptar certificado
  let p12Buffer, p12Password;
  try {
    p12Buffer = decryptBuffer(company.certificado.p12Encrypted);
    p12Password = decryptBuffer(company.certificado.p12PasswordEncrypted).toString('utf8');
  } catch (err) {
    throw new Error(
      `No se pudo desencriptar el certificado de ${company.ruc}: ${err.message}. ` +
      `Verifica que ENCRYPTION_KEY no haya cambiado.`
    );
  }

  // 3. Ambiente
  const ambiente = company.ambienteSRI || '1';
  const ambienteMeta = VALID_AMBIENTES[ambiente];

  if (ambiente === '2') {
    log(
      'warn',
      `[${company.ruc}] ⚠️  AMBIENTE DE PRODUCCIÓN · Las emisiones son REALES y válidas ante el SRI`
    );
  }

  // 4. Advisory de vencimiento (ya validado que no está vencido en validateCompanyForSri)
  const certStatus = checkCertificateExpiry(company);
  if (certStatus?.isExpiring) {
    log(
      'warn',
      `[${company.ruc}] Certificado próximo a vencer: ${certStatus.daysRemaining} días ` +
      `(${certStatus.expiresAt.toISOString().slice(0, 10)})`
    );
  }

  // 5. Sequence provider (usa companyId, no userId). Si el controller ya
  // asignó un número al documento, la emisión debe usar su secuencial.
  const baseSequenceProvider = new MongoSequenceProvider(company._id);
  const sequenceProvider = createDocumentSequenceProvider(
    baseSequenceProvider,
    options.secuencial
  );

  // 6. Configurar emisor
  const emisor = {
    ruc: String(company.ruc),
    razonSocial: company.razonSocial,
    nombreComercial: company.nombreComercial || company.razonSocial,
    dirMatriz: company.dirMatriz,
    establecimiento: company.establecimiento || '001',
    puntoEmision: company.puntoEmision || '001',
    direccionEstablecimiento: company.direccionEstablecimiento || company.dirMatriz,
    obligadoContabilidad: company.obligadoContabilidad !== false,
    ambiente,
  };

  // Campos opcionales de SRI (importantes si aplican)
  if (company.agenteRetencion) {
    emisor.agenteRetencion = String(company.agenteRetencion);
  }
  if (company.contribuyenteEspecial) {
    emisor.contribuyenteEspecial = String(company.contribuyenteEspecial);
  }
  if (company.regimen && company.regimen !== 'general') {
    emisor.regimen = company.regimen;
  }

  // 7. Instanciar cliente
  try {
    const client = new FacturacionElectronicaEC({
      emisor,
      p12: p12Buffer,
      p12Password,
      sequenceProvider,
    });

    // Metadata adjunta para debugging/auditoría
    client._meta = {
      companyId: String(company._id),
      ruc: company.ruc,
      ambiente,
      ambienteName: ambienteMeta.name,
      ambienteLabel: ambienteMeta.label,
      sequenceProvider,
      p12Size: p12Buffer.length,
      createdAt: new Date(),
    };

    log(
      'success',
      `[${company.ruc}] Cliente SRI creado · ambiente=${ambienteMeta.label} · p12=${p12Buffer.length} bytes`
    );

    return client;
  } catch (err) {
    throw new Error(
      `Error instanciando FacturacionElectronicaEC para ${company.ruc}: ${err.message}`
    );
  }
}

// ═══════════════════════════════════════════════════
// Helper interno: ejecuta emisión con logging
// ═══════════════════════════════════════════════════

/**
 * ⚠️ NO se hace retry aquí. Razón crítica:
 *
 * Cada `emitir*` de la librería consume un secuencial del `SequenceProvider`.
 * Si hacemos retry después de un fallo:
 * - El primer intento consumió el secuencial N
 * - El retry consumiría N+1
 * - Si el primer intento SÍ llegó al SRI (pero la respuesta se perdió):
 *   → 2 facturas autorizadas con números distintos → inconsistencia contable
 *
 * El controller (`factura.controller.js`) maneja correctamente los reintentos
 * marcando `sriStatus: 'sent'` antes de llamar, y permitiendo "retry de sent stale"
 * tras N minutos. El secuencial NO se reutiliza.
 */
async function _emit(sriClient, method, data, label) {
  if (!sriClient) throw new Error('sriClient es requerido');
  if (typeof sriClient[method] !== 'function') {
    throw new Error(`Método "${method}" no disponible en sriClient`);
  }
  if (!data) throw new Error(`${label}: payload es requerido`);

  const ruc = sriClient._meta?.ruc || sriClient.emisor?.ruc || 'unknown';
  const startTime = Date.now();

  log('info', `[${ruc}] Iniciando ${label}...`);

  try {
    const result = await sriClient[method](data);
    const duration = Date.now() - startTime;
    const estado = result?.estado || 'DESCONOCIDO';
    const clave = result?.claveAcceso
      ? `${result.claveAcceso.slice(0, 12)}...`
      : 'sin clave';

    log(
      'success',
      `[${ruc}] ${label} completada · estado=${estado} · clave=${clave} · ${duration}ms`
    );

    return result;
  } catch (err) {
    const duration = Date.now() - startTime;
    const isTransient = isTransientSriError(err);

    log(
      'error',
      `[${ruc}] ${label} falló · ${duration}ms · transient=${isTransient} · ${err.message}`
    );

    // Enriquecer el error con contexto útil para el controller
    err.sriContext = {
      label,
      ruc,
      method,
      durationMs: duration,
      isTransient,
      timestamp: new Date(),
    };

    throw err;
  }
}

// ═══════════════════════════════════════════════════
// API pública (wrappers compatibles con código actual)
// ═══════════════════════════════════════════════════

async function emitirFactura(sriClient, facturaData) {
  return await _emit(sriClient, 'emitirFactura', facturaData, 'Emisión FACTURA');
}

async function emitirRetencion(sriClient, retentionData) {
  return await _emit(sriClient, 'emitirRetencion', retentionData, 'Emisión RETENCIÓN');
}

async function emitirNotaCredito(sriClient, notaData) {
  return await _emit(sriClient, 'emitirNotaCredito', notaData, 'Emisión NOTA DE CRÉDITO');
}

async function emitirGuiaRemision(sriClient, guiaData) {
  return await _emit(sriClient, 'emitirGuiaRemision', guiaData, 'Emisión GUÍA DE REMISIÓN');
}

async function emitirNotaDebito(sriClient, notaData) {
  return await _emit(sriClient, 'emitirNotaDebito', notaData, 'Emisión NOTA DE DÉBITO');
}

// ═══════════════════════════════════════════════════
// Exports
// ═══════════════════════════════════════════════════
module.exports = {
  // Cliente y emisiones (compat con código existente)
  createSriClient,
  secuencialFromNumber,
  createDocumentSequenceProvider,
  emitirFactura,
  emitirRetencion,
  emitirNotaCredito,
  emitirGuiaRemision,
  emitirNotaDebito,

  // Helpers exportados para controllers/tests
  validateCompanyForSri,
  checkCertificateExpiry,
  isTransientSriError,
  describeSriEmissionError,

  // Constantes
  VALID_AMBIENTES,
};