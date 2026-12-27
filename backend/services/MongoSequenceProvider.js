const mongoose = require('mongoose');
const Sequence = require('../models/Sequence');

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [sequence-provider] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Tipos de documento válidos (deben coincidir con Sequence.js)
// ═══════════════════════════════════════════════════
const VALID_DOCUMENT_TYPES = new Set([
  'FACTURA',
  'COMPRA',
  'RETENCION',
  'NOTA_CREDITO',
  'NOTA_DEBITO',
  'GUIA_REMISION',
  'ASIENTO',
  'COMPROBANTE_EGRESO',
  'COMPROBANTE_INGRESO',
]);

// La librería SRI usa los nombres de esquema (p. ej. COMPROBANTE_RETENCION)
// mientras que Sequence usa nombres internos (RETENCION). Mapeamos ambos.
const DOCUMENT_TYPE_ALIASES = {
  COMPROBANTE_RETENCION: 'RETENCION',
  COMPROBANTE_RETENCIONES: 'RETENCION',
  RETENCIONES: 'RETENCION',
};

function normalizeDocumentType(documentType) {
  const raw = String(documentType || '').trim().toUpperCase();
  return DOCUMENT_TYPE_ALIASES[raw] || raw;
}

// ═══════════════════════════════════════════════════
// Provider
// ═══════════════════════════════════════════════════
class MongoSequenceProvider {
  /**
   * @param {ObjectId|string} companyId - ID de la empresa (antes llamado `userId`).
   *   El nombre `userId` se mantiene por compatibilidad con `sri.service.js`
   *   que instancia `new MongoSequenceProvider(company._id)`.
   */
  constructor(companyId) {
    if (!companyId) {
      throw new Error('MongoSequenceProvider requiere un companyId');
    }
    this.companyId = companyId;
    // Alias legacy para compatibilidad externa
    this.userId = companyId;
  }

  // ─────────────────────────────────────────────────
  // next() — Método requerido por la librería `facturacion-electronica-ec`
  // ─────────────────────────────────────────────────
  /**
   * Incrementa y devuelve el siguiente secuencial como string de 9 dígitos.
   *
   * 🔧 FIX: usa `Sequence.nextFor()` del modelo, que:
   *   - Usa `company` (no `user`) → no corrompe entre empresas
   *   - Respeta el índice único `{ company, documentType, establecimiento, puntoEmision }`
   *   - Registra `lastUsedAt` y `lastUsedBy`
   *   - Valida `documentType` contra el enum
   *   - Normaliza `establecimiento`/`puntoEmision` (padded a 3 dígitos)
   *   - Para documentos internos (asientos, etc.) fuerza '000'/'000'
   *
   * @param {string} establecimiento - Ej: '001' (3 dígitos)
   * @param {string} puntoEmision - Ej: '001' (3 dígitos)
   * @param {string} documentType - Ej: 'FACTURA', 'NOTA_CREDITO', etc.
   * @returns {Promise<string>} Secuencial padded a 9 dígitos ('000000001')
   */
  async next(establecimiento, puntoEmision, documentType) {
    // ─── Validaciones ──────────────────────────────
    documentType = normalizeDocumentType(documentType);
    if (!documentType || !VALID_DOCUMENT_TYPES.has(documentType)) {
      throw new Error(
        `Tipo de documento inválido para secuencial: "${documentType}". ` +
        `Permitidos: ${Array.from(VALID_DOCUMENT_TYPES).join(', ')}`
      );
    }

    // Normalizar establecimiento/puntoEmision a string con padding
    // (la librería puede pasar '1' o '01' en lugar de '001')
    const estab = String(establecimiento || '001').padStart(3, '0').slice(-3);
    const pe = String(puntoEmision || '001').padStart(3, '0').slice(-3);

    // ─── Obtener siguiente secuencial atómicamente ─
    try {
      // Construir el "company stub" que espera Sequence.nextFor()
      // nextFor() lee company._id, company.establecimiento, company.puntoEmision
      const companyForSequence = {
        _id: this.companyId,
        establecimiento: estab,
        puntoEmision: pe,
      };

      // 🔧 Delegamos en Sequence.nextFor() — atómico, seguro, auditable
      const seq = await Sequence.nextFor(companyForSequence, documentType, {
        // Pasamos los valores ya normalizados explícitamente
        establecimiento: estab,
        puntoEmision: pe,
        // userId: null porque esto lo invoca la librería SRI (no un usuario directo)
        // Si quisiéramos trazabilidad del usuario que emite, habría que pasarlo
        // por el constructor. Por ahora, queda null.
        userId: null,
      });

      // ─── Retornar 9 dígitos padded ───────────────
      // La librería `facturacion-electronica-ec` espera el secuencial sin formato,
      // solo 9 dígitos con ceros a la izquierda.
      // El modelo Sequence ya hizo `$inc` atómico, así que `seq.value` es el correcto.
      const padded = String(seq.value).padStart(9, '0');

      log(
        'info',
        `next(${documentType}) · company=${String(this.companyId).slice(-6)} · ` +
        `${estab}-${pe} → ${padded}`
      );

      return padded;
    } catch (error) {
      // ─── Manejo de errores con contexto ──────────
      log(
        'error',
        `Error obteniendo secuencial · doc=${documentType} · ` +
        `estab=${estab} · PE=${pe} · ${error.message}`
      );

      // Errores específicos de MongoDB
      if (error.code === 11000) {
        throw new Error(
          `Conflicto de secuencial (duplicate key) para ${documentType}. ` +
          `Esto puede ocurrir si hay múltiples instancias emitiendo simultáneamente. ` +
          `Reintenta la operación.`
        );
      }

      if (error.name === 'ValidationError') {
        throw new Error(
          `Error de validación del secuencial: ${error.message}. ` +
          `Verifica que la empresa y el tipo de documento sean válidos.`
        );
      }

      // Re-lanzar con contexto
      throw error;
    }
  }

  // ─────────────────────────────────────────────────
  // peek() — Preview SIN incrementar
  // ─────────────────────────────────────────────────
  /**
   * 🔧 NUEVO: consulta el siguiente secuencial SIN incrementarlo.
   * Útil para previsualizar en UI ("vas a crear la factura #000000123").
   *
   * @returns {Promise<{ current: number, next: number, nextFormatted: string }>}
   */
  async peek(establecimiento, puntoEmision, documentType) {
    documentType = normalizeDocumentType(documentType);
    if (!documentType || !VALID_DOCUMENT_TYPES.has(documentType)) {
      throw new Error(`Tipo de documento inválido: "${documentType}"`);
    }

    const estab = String(establecimiento || '001').padStart(3, '0').slice(-3);
    const pe = String(puntoEmision || '001').padStart(3, '0').slice(-3);

    const companyForSequence = {
      _id: this.companyId,
      establecimiento: estab,
      puntoEmision: pe,
    };

    const result = await Sequence.peek(companyForSequence, documentType, {
      establecimiento: estab,
      puntoEmision: pe,
    });

    return {
      current: result.current,
      next: result.next,
      nextFormatted: String(result.next).padStart(9, '0'),
      nextFullNumber: result.nextFormatted, // '001-001-000000123'
    };
  }

  // ─────────────────────────────────────────────────
  // rollback() — Revertir un secuencial (uso excepcional)
  // ─────────────────────────────────────────────────
  /**
   * 🔧 NUEVO: revierte el último incremento. SOLO usar si la emisión falló
   * DESPUÉS de consumir el secuencial pero ANTES de que el SRI lo acepte.
   *
   * ⚠️ ADVERTENCIA: uso peligroso. Si el SRI ya aceptó el comprobante,
   * revertir el secuencial causará que el próximo comprobante tenga un
   * número duplicado → rechazo del SRI.
   *
   * Solo usar en caso de error técnico ANTES de enviar al SRI.
   */
  async rollback(establecimiento, puntoEmision, documentType) {
    documentType = normalizeDocumentType(documentType);
    if (!documentType || !VALID_DOCUMENT_TYPES.has(documentType)) {
      throw new Error(`Tipo de documento inválido: "${documentType}"`);
    }

    const estab = String(establecimiento || '001').padStart(3, '0').slice(-3);
    const pe = String(puntoEmision || '001').padStart(3, '0').slice(-3);

    const result = await Sequence.findOneAndUpdate(
      {
        company: this.companyId,
        documentType,
        establecimiento: estab,
        puntoEmision: pe,
        deletedAt: null,
      },
      { $inc: { value: -1 } },
      { new: true }
    );

    if (!result) {
      log('warn', `rollback: no se encontró secuencial para revertir · doc=${documentType}`);
      return null;
    }

    if (result.value < 0) {
      // Prevenir secuenciales negativos
      result.value = 0;
      await result.save();
      log('warn', `rollback: valor negativo corregido a 0 · doc=${documentType}`);
    }

    log('warn', `rollback ejecutado · doc=${documentType} → value=${result.value}`);
    return result.value;
  }

  // ─────────────────────────────────────────────────
  // getCurrent() — Consulta el valor actual
  // ─────────────────────────────────────────────────
  /**
   * Devuelve el valor actual sin incrementar (o 0 si no existe).
   */
  async getCurrent(establecimiento, puntoEmision, documentType) {
    documentType = normalizeDocumentType(documentType);
    if (!documentType || !VALID_DOCUMENT_TYPES.has(documentType)) {
      throw new Error(`Tipo de documento inválido: "${documentType}"`);
    }

    const estab = String(establecimiento || '001').padStart(3, '0').slice(-3);
    const pe = String(puntoEmision || '001').padStart(3, '0').slice(-3);

    const seq = await Sequence.findOne({
      company: this.companyId,
      documentType,
      establecimiento: estab,
      puntoEmision: pe,
      deletedAt: null,
    }).lean();

    return seq?.value || 0;
  }
}

// ═══════════════════════════════════════════════════
// Export
// ═══════════════════════════════════════════════════
module.exports = MongoSequenceProvider;