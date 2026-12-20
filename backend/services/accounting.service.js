const mongoose = require('mongoose');
const Account = require('../models/Account');
const JournalEntry = require('../models/JournalEntry');
const Sequence = require('../models/Sequence');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [accounting] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Cuentas del plan NIIF PYMES por defecto ─────────
// Deben coincidir con DEFAULT_PLAN en `account.routes.js`
const ACCOUNTS = {
  CAJA: '1.1.01',
  BANCOS: '1.1.02',
  CXC: '1.1.03',           // Cuentas por cobrar clientes
  IVA_CREDITO: '1.1.04',   // IVA crédito tributario
  INVENTARIO: '1.1.05',
  CXP: '2.1.01',           // Cuentas por pagar proveedores
  IVA_DEBITO: '2.1.02',    // IVA débito fiscal
  VENTAS: '4.1.01',
  COSTO_VENTAS: '5.1.01',
  GASTOS_GENERALES: '6.1.12', // Otros gastos administrativos
};

// ─── Helpers ────────────────────────────────────────
async function findAccount(companyId, code) {
  return await Account.findOne({
    company: companyId,
    code,
    active: { $ne: false },
  });
}

/**
 * Determina la cuenta de contrapartida según el método de pago.
 * Para ventas: Caja (efectivo), Bancos (transferencia/tarjeta/cheque), CxC (crédito).
 * Para compras: Caja, Bancos o CxP.
 */
function getCounterAccountCode(paymentMethod, isSale) {
  const pm = (paymentMethod || 'cash').toLowerCase();
  if (pm === 'cash') return ACCOUNTS.CAJA;
  if (['transfer', 'card', 'check'].includes(pm)) return ACCOUNTS.BANCOS;
  // 'credit', 'other', o desconocido → cuenta por cobrar/pagar
  return isSale ? ACCOUNTS.CXC : ACCOUNTS.CXP;
}

/**
 * Verifica si ya existe un asiento para esta factura (idempotencia).
 */
async function findExistingEntry(invoice) {
  const sourceType = invoice.type === 'sale' ? 'invoice_sale' : 'invoice_purchase';
  return await JournalEntry.findOne({
    company: invoice.company,
    sourceType,
    sourceId: invoice._id,
    deletedAt: null,
  });
}

// ═══════════════════════════════════════════════════
// Asiento para factura de VENTA
// ═══════════════════════════════════════════════════
/**
 * Genera el asiento contable de una factura de venta.
 *
 * Estructura contable:
 *   Débito:   Caja/Bancos/CxC            → total
 *   Crédito:  Ventas                     → subtotal
 *   Crédito:  IVA débito fiscal          → taxTotal
 *
 * @param {Object} invoice - Documento Invoice (con populate opcional)
 * @param {ObjectId} companyId - ID de la empresa
 * @param {ObjectId} [userId] - Usuario que origina (fallback: invoice.createdBy)
 * @returns {Object|null} JournalEntry creado, o null si no se pudo contabilizar
 */
async function createSaleEntry(invoice, companyId, userId = null) {
  try {
    // 1. Idempotencia: si ya existe, devolver el existente
    const existing = await findExistingEntry(invoice);
    if (existing) {
      log('info', `Asiento ya existe para factura venta ${invoice.number}: ${existing.number} (status: ${existing.status})`);
      return existing;
    }

    // 2. Validaciones básicas
    if (!invoice.total || invoice.total <= 0) {
      log('warn', `Factura venta ${invoice.number} sin monto (total=${invoice.total}). No se crea asiento.`);
      return null;
    }
    if (!invoice.date) {
      log('warn', `Factura venta ${invoice.number} sin fecha. No se crea asiento.`);
      return null;
    }

    // 3. Buscar cuentas
    const counterCode = getCounterAccountCode(invoice.paymentMethod, true);
    const [counter, ventas, ivaDebito] = await Promise.all([
      findAccount(companyId, counterCode),
      findAccount(companyId, ACCOUNTS.VENTAS),
      findAccount(companyId, ACCOUNTS.IVA_DEBITO),
    ]);

    // 4. Validar cuentas faltantes
    const missing = [];
    if (!counter) missing.push(`${counterCode} (${counterCode === ACCOUNTS.CXC ? 'Cuentas por cobrar' : counterCode === ACCOUNTS.CAJA ? 'Caja' : 'Bancos'})`);
    if (!ventas) missing.push(`${ACCOUNTS.VENTAS} (Ventas)`);
    if (!ivaDebito) missing.push(`${ACCOUNTS.IVA_DEBITO} (IVA débito fiscal)`);

    if (missing.length > 0) {
      log('warn', `Asiento venta ${invoice.number} omitido. Cuentas faltantes: ${missing.join(', ')}. Carga el plan NIIF en /api/accounts/seed`);
      return null;
    }

    // 5. Construir líneas (filtrando montos 0)
    const lines = [];
    const total = Number(invoice.total.toFixed(2));
    const subtotal = Number((invoice.subtotal || 0).toFixed(2));
    const taxTotal = Number((invoice.taxTotal || 0).toFixed(2));

    // Débito: contrapartida (Caja/Bancos/CxC)
    lines.push({
      account: counter._id,
      accountCode: counter.code,
      accountName: counter.name,
      debit: total,
      credit: 0,
    });

    // Crédito: Ventas (solo si > 0)
    if (subtotal > 0) {
      lines.push({
        account: ventas._id,
        accountCode: ventas.code,
        accountName: ventas.name,
        debit: 0,
        credit: subtotal,
      });
    }

    // Crédito: IVA débito (solo si > 0)
    if (taxTotal > 0) {
      lines.push({
        account: ivaDebito._id,
        accountCode: ivaDebito.code,
        accountName: ivaDebito.name,
        debit: 0,
        credit: taxTotal,
      });
    }

    // 6. Validar balance antes de crear (defensa contra bugs)
    const totalDebit = Number(lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
    const totalCredit = Number(lines.reduce((s, l) => s + l.credit, 0).toFixed(2));

    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      const msg = `Asiento desbalanceado para factura ${invoice.number}: débito $${totalDebit} ≠ crédito $${totalCredit}`;
      log('error', msg);
      throw new Error(msg);
    }

    // 7. Secuencial
    const seq = await Sequence.nextFor(
      { _id: companyId },
      'ASIENTO',
      { userId }
    );
    const number = seq.format(); // "AST-000001"

    // 8. Crear asiento con status: 'posted' (CRÍTICO para que aparezca en reportes)
    const actor = userId || invoice.createdBy || null;
    const entry = await JournalEntry.create({
      company: companyId,
      number,
      date: invoice.date,
      description: `Factura de venta ${invoice.number}`,
      reference: invoice.number,
      lines,
      totalDebit,
      totalCredit,
      autoGenerated: true,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      sourceNumber: invoice.number,
      // 🔧 FIX 1: CRÍTICO - sin esto, el asiento queda en draft y NO aparece en reportes
      status: 'posted',
      postedAt: new Date(),
      postedBy: actor,
      createdBy: actor,
      tags: ['auto', 'sale', 'invoice'],
    });

    log(
      'info',
      `[${shortId(entry._id)}] Asiento ${number} creado · Venta ${invoice.number} · $${totalDebit}`
    );
    return entry;
  } catch (error) {
    log('error', `Error creando asiento venta para factura ${invoice.number}: ${error.message}`);
    throw error;
  }
}

// ═══════════════════════════════════════════════════
// Asiento para factura de COMPRA
// ═══════════════════════════════════════════════════
/**
 * Genera el asiento contable de una factura de compra.
 *
 * Estructura contable:
 *   Débito:   Costo de ventas / Inventario  → subtotal
 *   Débito:   IVA crédito tributario        → taxTotal
 *   Crédito:  Caja/Bancos/CxP               → total
 *
 * @param {Object} invoice - Documento Invoice
 * @param {ObjectId} companyId
 * @param {ObjectId} [userId]
 * @returns {Object|null}
 */
async function createPurchaseEntry(invoice, companyId, userId = null) {
  try {
    // 1. Idempotencia
    const existing = await findExistingEntry(invoice);
    if (existing) {
      log('info', `Asiento ya existe para factura compra ${invoice.number}: ${existing.number} (status: ${existing.status})`);
      return existing;
    }

    // 2. Validaciones
    if (!invoice.total || invoice.total <= 0) {
      log('warn', `Factura compra ${invoice.number} sin monto (total=${invoice.total}). No se crea asiento.`);
      return null;
    }
    if (!invoice.date) {
      log('warn', `Factura compra ${invoice.number} sin fecha. No se crea asiento.`);
      return null;
    }

    // 3. Determinar cuenta de débito (costo vs inventario)
    //    Por defecto usa Costo de ventas (5.1.01).
    //    Si la compra incluye productos con `trackStock`, podría usarse Inventario (1.1.05),
    //    pero requiere consultar productos. Por simplicidad, usamos Costo de ventas siempre.
    const counterCode = getCounterAccountCode(invoice.paymentMethod, false);
    const [counter, costo, ivaCredito] = await Promise.all([
      findAccount(companyId, counterCode),
      findAccount(companyId, ACCOUNTS.COSTO_VENTAS),
      findAccount(companyId, ACCOUNTS.IVA_CREDITO),
    ]);

    // 4. Validar cuentas faltantes
    const missing = [];
    if (!counter) missing.push(`${counterCode} (${counterCode === ACCOUNTS.CXP ? 'Cuentas por pagar' : counterCode === ACCOUNTS.CAJA ? 'Caja' : 'Bancos'})`);
    if (!costo) missing.push(`${ACCOUNTS.COSTO_VENTAS} (Costo de ventas)`);
    if (!ivaCredito) missing.push(`${ACCOUNTS.IVA_CREDITO} (IVA crédito tributario)`);

    if (missing.length > 0) {
      log('warn', `Asiento compra ${invoice.number} omitido. Cuentas faltantes: ${missing.join(', ')}`);
      return null;
    }

    // 5. Construir líneas
    const lines = [];
    const total = Number(invoice.total.toFixed(2));
    const subtotal = Number((invoice.subtotal || 0).toFixed(2));
    const taxTotal = Number((invoice.taxTotal || 0).toFixed(2));

    if (subtotal > 0) {
      lines.push({
        account: costo._id,
        accountCode: costo.code,
        accountName: costo.name,
        debit: subtotal,
        credit: 0,
      });
    }

    if (taxTotal > 0) {
      lines.push({
        account: ivaCredito._id,
        accountCode: ivaCredito.code,
        accountName: ivaCredito.name,
        debit: taxTotal,
        credit: 0,
      });
    }

    lines.push({
      account: counter._id,
      accountCode: counter.code,
      accountName: counter.name,
      debit: 0,
      credit: total,
    });

    // 6. Validar balance
    const totalDebit = Number(lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
    const totalCredit = Number(lines.reduce((s, l) => s + l.credit, 0).toFixed(2));

    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      const msg = `Asiento desbalanceado para factura ${invoice.number}: débito $${totalDebit} ≠ crédito $${totalCredit}`;
      log('error', msg);
      throw new Error(msg);
    }

    // 7. Secuencial
    const seq = await Sequence.nextFor(
      { _id: companyId },
      'ASIENTO',
      { userId }
    );
    const number = seq.format();

    // 8. Crear asiento
    const actor = userId || invoice.createdBy || null;
    const entry = await JournalEntry.create({
      company: companyId,
      number,
      date: invoice.date,
      description: `Factura de compra ${invoice.number}`,
      reference: invoice.number,
      lines,
      totalDebit,
      totalCredit,
      autoGenerated: true,
      sourceType: 'invoice_purchase',
      sourceId: invoice._id,
      sourceNumber: invoice.number,
      status: 'posted',
      postedAt: new Date(),
      postedBy: actor,
      createdBy: actor,
      tags: ['auto', 'purchase', 'invoice'],
    });

    log(
      'info',
      `[${shortId(entry._id)}] Asiento ${number} creado · Compra ${invoice.number} · $${totalDebit}`
    );
    return entry;
  } catch (error) {
    log('error', `Error creando asiento compra para factura ${invoice.number}: ${error.message}`);
    throw error;
  }
}

// ═══════════════════════════════════════════════════
// Reversión de asiento al eliminar/cancelar factura
// ═══════════════════════════════════════════════════
/**
 * Anula el asiento de una factura creando el asiento de reversión.
 * Llamar cuando una factura se elimina o cancela.
 *
 * - Original queda con `status: 'voided'` (NO se borra, trazabilidad contable)
 * - Se crea un nuevo asiento con débitos/créditos invertidos
 * - Ambos quedan en el libro diario
 *
 * @param {Object} invoice - Documento Invoice
 * @param {ObjectId} companyId
 * @param {ObjectId} userId - Quien anula
 * @param {string} reason - Motivo (ej: "Factura eliminada")
 * @returns {Object|null} { original, reversal } o null si no había asiento
 */
async function reverseEntryForInvoice(invoice, companyId, userId, reason = 'Factura eliminada') {
  try {
    const entry = await findExistingEntry(invoice);
    if (!entry) {
      log('warn', `No hay asiento que reversar para factura ${invoice.number}`);
      return null;
    }

    if (entry.status === 'voided') {
      log('info', `Asiento ${entry.number} ya está anulado`);
      return { original: entry, reversal: null };
    }

    if (entry.status !== 'posted') {
      // Si está en draft, simplemente lo eliminamos (no amerita reversión)
      log('info', `Asiento ${entry.number} en estado "${entry.status}". Eliminando sin reversión.`);
      await entry.deleteOne();
      return { original: null, reversal: null };
    }

    // Usar el método `void()` del modelo (devuelve datos de reversión)
    let reversalData;
    if (typeof entry.void === 'function') {
      reversalData = entry.void(reason, userId);
    } else {
      // Fallback manual si el modelo no tiene el método
      entry.status = 'voided';
      entry.voidReason = reason;
      entry.deletedAt = new Date();
      entry.deletedBy = userId;
      reversalData = {
        company: entry.company,
        date: new Date(),
        description: `Reversión de asiento ${entry.number}: ${reason}`,
        reference: entry.number,
        reversalOf: entry._id,
        sourceType: 'adjustment',
        autoGenerated: true,
        lines: entry.lines.map((l) => ({
          account: l.account,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.credit,
          credit: l.debit,
          memo: `Reversión: ${l.memo || l.accountName}`,
        })),
        totalDebit: entry.totalCredit,
        totalCredit: entry.totalDebit,
        status: 'posted',
        postedAt: new Date(),
        postedBy: userId,
        createdBy: userId,
      };
    }

    entry.updatedBy = userId;
    await entry.save();

    // Crear asiento de reversión
    const seq = await Sequence.nextFor(
      { _id: companyId },
      'ASIENTO',
      { userId }
    );
    const reversalNumber = seq.format();

    const reversal = await JournalEntry.create({
      ...reversalData,
      number: reversalNumber,
      tags: ['auto', 'reversal'],
    });

    entry.reversedBy = reversal._id;
    await entry.save();

    log(
      'info',
      `Factura ${invoice.number}: asiento ${entry.number} anulado · reversión ${reversalNumber} · motivo: ${reason}`
    );

    return { original: entry, reversal };
  } catch (error) {
    log('error', `Error reversando asiento para factura ${invoice.number}: ${error.message}`);
    throw error;
  }
}

// ═══════════════════════════════════════════════════
// Helper: obtener asiento de una factura
// ═══════════════════════════════════════════════════
async function getEntryForInvoice(invoice) {
  return await findExistingEntry(invoice);
}

// ─── Exports ─────────────────────────────────────────
module.exports = {
  createSaleEntry,
  createPurchaseEntry,
  reverseEntryForInvoice,
  getEntryForInvoice,
  // Exponer constantes para uso en tests o migraciones
  ACCOUNTS,
};