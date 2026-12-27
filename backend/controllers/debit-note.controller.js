const mongoose = require('mongoose');
const Joi = require('joi');
const {
  createSriClient,
  emitirNotaDebito,
  describeSriEmissionError,
  secuencialFromNumber,
} = require('../services/sri.service');
const { generateDebitNoteRide } = require('../services/debit-note-ride.service');
const DebitNote = require('../models/DebitNote');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');
const accounting = require('../services/accounting.service');
const {
  buildTaxTotalsFromItems,
} = require('../utils/sri-tax');
const { parseDateRange } = require('../utils/query');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [debit-note] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

const formatSRI = (date) => {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
};

const NUM_DOC_REGEX = /^\d{3}-\d{3}-\d{9}$/;

const STALE_SENT_MINUTES = 10;
const isStaleSent = (dn) => {
  if (dn.sriStatus !== 'sent') return false;
  const sentAt = dn.sentToSRIAt ? new Date(dn.sentToSRIAt) : null;
  if (!sentAt) return true;
  const elapsedMs = Date.now() - sentAt.getTime();
  return elapsedMs > STALE_SENT_MINUTES * 60 * 1000;
};

// ─── Esquemas de validación ─────────────────────────
const itemSchema = Joi.object({
  product: Joi.string().allow(null, '').optional(),
  productCode: Joi.string().allow('').max(50).optional(),
  description: Joi.string().min(1).max(300).required(),
  quantity: Joi.number().min(0.0001).required(),
  unitPrice: Joi.number().min(0).required(),
  discount: Joi.number().min(0).default(0),
  taxRate: Joi.number().min(0).max(100).default(15),
});

const createSchema = Joi.object({
  invoice: Joi.string().required(),
  reason: Joi.string()
    .valid('intereses', 'recargo', 'ajuste', 'otros')
    .required(),
  reasonDetail: Joi.string().allow('').max(500).optional(),
  date: Joi.date().optional(),
  items: Joi.array().items(itemSchema).min(1).max(200).required(),
});

const updateSchema = Joi.object({
  reason: Joi.string()
    .valid('intereses', 'recargo', 'ajuste', 'otros')
    .optional(),
  reasonDetail: Joi.string().allow('').max(500).optional(),
  date: Joi.date().optional(),
  items: Joi.array().items(itemSchema).min(1).max(200).optional(),
}).min(1);

// ─── Helpers de negocio ─────────────────────────────
const validateItemsForNote = (items) => {
  for (const item of items) {
    const lineTotal = Number(item.quantity || 0) * Number(item.unitPrice || 0);
    if (Number(item.discount || 0) > lineTotal + 0.01) {
      return `El descuento ($${item.discount}) en "${item.description}" excede el valor de la línea ($${lineTotal.toFixed(2)})`;
    }
  }
  return null;
};

const computeNoteTotal = (items) => {
  const acc = items.reduce(
    (sum, item) => {
      const line = Number(item.quantity || 0) * Number(item.unitPrice || 0);
      const disc = Number(item.discount || 0);
      sum.subtotal += line;
      sum.discountTotal += disc;
      sum.taxTotal += (line - disc) * (Number(item.taxRate || 0) / 100);
      return sum;
    },
    { subtotal: 0, discountTotal: 0, taxTotal: 0 }
  );
  return Number((acc.subtotal - acc.discountTotal + acc.taxTotal).toFixed(2));
};

const mapItems = (items) =>
  items.map((it) => ({
    product:
      it.product && mongoose.Types.ObjectId.isValid(it.product)
        ? it.product
        : undefined,
    productCode: it.productCode || '',
    description: it.description,
    quantity: it.quantity,
    unitPrice: it.unitPrice,
    discount: it.discount || 0,
    taxRate: it.taxRate,
  }));

// ─── POST / — Crear nota de débito ──────────────────
exports.create = async (req, res, next) => {
  try {
    const { error, value } = createSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const { invoice: invoiceId, reason, reasonDetail, date, items } = value;

    if (reason === 'otros' && !String(reasonDetail || '').trim()) {
      return res.status(400).json({
        message: 'El motivo "otros" requiere un detalle (reasonDetail)',
        code: 'REASON_DETAIL_REQUIRED',
      });
    }

    const itemError = validateItemsForNote(items);
    if (itemError) return res.status(400).json({ message: itemError });

    const preTotal = computeNoteTotal(items);
    if (preTotal <= 0) {
      return res.status(400).json({
        message: 'El total de la nota de débito debe ser mayor a cero',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
      return res.status(400).json({ message: 'ID de factura inválido' });
    }

    const invoice = await Invoice.findOne({
      _id: invoiceId,
      company: req.company._id,
      deletedAt: null,
    }).populate('contact', 'name tradeName taxId taxType email address phone');

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (invoice.type !== 'sale') {
      return res.status(400).json({
        message: 'Solo se pueden crear notas de débito sobre facturas de venta',
        code: 'INVOICE_NOT_SALE',
      });
    }
    if (invoice.status === 'cancelled' || invoice.sriStatus === 'cancelled') {
      return res.status(400).json({
        message: 'La factura está cancelada, no se puede debitar',
        code: 'INVOICE_CANCELLED',
      });
    }
    if (!invoice.contact) {
      return res.status(400).json({
        message: 'La factura no tiene un contacto válido asociado',
      });
    }
    if (!invoice.numeroAutorizacion) {
      log(
        'warn',
        `Creando nota de débito sobre factura sin autorización SRI: ${invoice.number}`
      );
    }

    const seq = await Sequence.nextFor(req.company, 'NOTA_DEBITO', {
      userId: req.user._id,
    });
    const number = seq.format();

    const debitNote = await DebitNote.create({
      company: req.company._id,
      number,
      sequence: seq.value,
      date: date ? new Date(date) : new Date(),
      invoice: invoice._id,
      invoiceNumber: invoice.number,
      invoiceDate: invoice.date,
      invoiceType: 'sale',
      invoiceSnapshot: {
        number: invoice.number,
        date: invoice.date,
        total: invoice.total,
        subtotal: invoice.subtotal,
        taxTotal: invoice.taxTotal,
        numeroAutorizacion: invoice.numeroAutorizacion || undefined,
      },
      contact: invoice.contact._id,
      buyerSnapshot: {
        name: invoice.contact.name,
        tradeName: invoice.contact.tradeName,
        taxId: invoice.contact.taxId,
        taxType: invoice.contact.taxType,
        email: invoice.contact.email,
        address: invoice.contact.address,
      },
      reason,
      reasonDetail: reasonDetail || '',
      items: mapItems(items),
      sriStatus: 'pending',
      createdBy: req.user._id,
    });

    await Invoice.updateOne(
      { _id: invoice._id, company: req.company._id },
      { $addToSet: { debitNotes: debitNote._id } }
    ).catch((linkErr) => {
      log('warn', `No se pudo enlazar ND ${number} a la factura: ${linkErr.message}`);
    });

    const populated = await DebitNote.findById(debitNote._id)
      .populate('contact', 'name tradeName taxId taxType')
      .populate('invoice', 'number total date');

    log(
      'info',
      `[${shortId(debitNote._id)}] Nota de débito creada: ${number} · $${debitNote.total} · motivo: ${reason}`
    );
    res.status(201).json(populated);
  } catch (error) {
    log('error', `Error creando nota de débito: ${error.message}`);
    next(error);
  }
};

// ─── GET / — Listar con filtros ─────────────────────
exports.list = async (req, res, next) => {
  try {
    const { sriStatus, from, to, contact, invoice, includeDeleted, page = 1, limit = 20 } =
      req.query;

    if (contact && !mongoose.Types.ObjectId.isValid(contact)) {
      return res.status(400).json({ message: 'ID de contacto inválido' });
    }
    if (invoice && !mongoose.Types.ObjectId.isValid(invoice)) {
      return res.status(400).json({ message: 'ID de factura inválido' });
    }

    const dateRange = parseDateRange(from, to);
    if (dateRange.error) {
      return res.status(400).json({ message: dateRange.error });
    }

    const showDeleted =
      includeDeleted === true || includeDeleted === 'true' || includeDeleted === '1';

    const filter = { company: req.company._id };
    if (!showDeleted) filter.deletedAt = null;
    if (sriStatus) filter.sriStatus = sriStatus;
    if (contact) filter.contact = contact;
    if (invoice) filter.invoice = invoice;
    if (from || to) filter.date = dateRange.range;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));

    const [data, total] = await Promise.all([
      DebitNote.find(filter)
        .populate('contact', 'name tradeName taxId')
        .populate('invoice', 'number total date')
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      DebitNote.countDocuments(filter),
    ]);

    res.json({
      data,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    next(error);
  }
};

// ─── GET /:id — Obtener una ─────────────────────────
exports.getOne = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    })
      .populate('contact')
      .populate('invoice');
    if (!dn) return res.status(404).json({ message: 'Nota de débito no encontrada' });
    res.json(dn);
  } catch (error) {
    next(error);
  }
};

// ─── PUT /:id — Actualizar nota no emitida ──────────
exports.update = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!dn) return res.status(404).json({ message: 'Nota de débito no encontrada' });

    if (dn.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede editar una nota de débito autorizada',
        code: 'DEBIT_NOTE_AUTHORIZED',
      });
    }
    if (dn.sriStatus === 'sent') {
      return res.status(400).json({
        message: 'No se puede editar una nota de débito enviada al SRI',
        code: 'DEBIT_NOTE_SENT',
      });
    }
    if (dn.sriStatus === 'cancelled') {
      return res.status(400).json({
        message: 'No se puede editar una nota de débito cancelada',
        code: 'DEBIT_NOTE_CANCELLED',
      });
    }

    const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    if (value.items) {
      const itemError = validateItemsForNote(value.items);
      if (itemError) return res.status(400).json({ message: itemError });
      const preTotal = computeNoteTotal(value.items);
      if (preTotal <= 0) {
        return res.status(400).json({
          message: 'El total de la nota de débito debe ser mayor a cero',
        });
      }
    }

    const nextReason = value.reason !== undefined ? value.reason : dn.reason;
    const nextReasonDetail =
      value.reasonDetail !== undefined ? value.reasonDetail : dn.reasonDetail;
    if (nextReason === 'otros' && !String(nextReasonDetail || '').trim()) {
      return res.status(400).json({
        message: 'El motivo "otros" requiere un detalle (reasonDetail)',
        code: 'REASON_DETAIL_REQUIRED',
      });
    }

    if (value.reason !== undefined) dn.reason = value.reason;
    if (value.reasonDetail !== undefined) dn.reasonDetail = value.reasonDetail;
    if (value.date !== undefined) dn.date = value.date;
    if (value.items !== undefined) dn.items = mapItems(value.items);
    dn.updatedBy = req.user._id;

    await dn.save();

    const populated = await DebitNote.findById(dn._id)
      .populate('contact', 'name tradeName taxId taxType')
      .populate('invoice', 'number total date');

    log('info', `[${shortId(dn._id)}] Nota de débito actualizada: ${dn.number}`);
    res.json(populated);
  } catch (error) {
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    next(error);
  }
};

// ─── POST /:id/emit — Enviar al SRI ─────────────────
exports.emitToSri = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).populate('contact', 'name taxId taxType');
    if (!dn) return res.status(404).json({ message: 'Nota de débito no encontrada' });

    const staleSent = isStaleSent(dn);
    if (dn.sriStatus === 'sent' && !staleSent) {
      return res.status(409).json({
        message: `La nota está en proceso (enviada hace ${Math.round((Date.now() - new Date(dn.sentToSRIAt).getTime()) / 60000)} min). Si el proceso falló, reintenta en ${STALE_SENT_MINUTES} min.`,
        sriStatus: dn.sriStatus,
      });
    }

    if (dn.sriStatus === 'cancelled') {
      return res.status(400).json({ message: 'No se puede emitir una nota cancelada' });
    }

    if (!staleSent) {
      const check = dn.canBeSentToSRI();
      if (!check.canSend) {
        return res.status(400).json({ message: check.reason });
      }
    }

    const contactObj = dn.contact
      ? dn.contact.toObject
        ? dn.contact.toObject()
        : dn.contact
      : {};
    const snapshotObj = dn.buyerSnapshot
      ? dn.buyerSnapshot.toObject
        ? dn.buyerSnapshot.toObject()
        : dn.buyerSnapshot
      : {};
    const buyer = { ...contactObj, ...snapshotObj };
    if (!buyer.taxId) {
      return res.status(400).json({
        message: 'El contacto no tiene RUC/Cédula registrado',
      });
    }
    if (!NUM_DOC_REGEX.test(String(dn.invoiceNumber || ''))) {
      return res.status(400).json({
        message:
          'El número de la factura modificada debe tener el formato 000-000-000000000',
      });
    }

    const company = await Company.findById(req.company._id).select(
      '+certificado.p12Encrypted +certificado.p12PasswordEncrypted'
    );
    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    const sriClient = createSriClient(company, {
      secuencial: secuencialFromNumber(dn?.number),
    });

    const base = Number(
      ((dn.subtotal || 0) - (dn.discountTotal || 0)).toFixed(2)
    );
    const total = Number((Number(dn.total) || 0).toFixed(2));

    // Payload SRI Nota de Débito
    const notaData = {
      fechaEmision: formatSRI(dn.date),
      tipoIdentificacionComprador: buyer.taxType || '05',
      razonSocialComprador: buyer.name || buyer.tradeName || buyer.taxId,
      identificacionComprador: buyer.taxId,
      codDocModificado: '01',
      numDocModificado: dn.invoiceNumber,
      fechaEmisionDocSustento: formatSRI(dn.invoiceDate),
      totalSinImpuestos: base,
      impuestos: buildTaxTotalsFromItems(dn.items).map(
        ({ codigo, codigoPorcentaje, tarifa, baseImponible, valor }) => ({
          codigo,
          codigoPorcentaje,
          tarifa,
          baseImponible,
          valor,
        })
      ),
      valorTotal: total,
      motivos: [
        {
          razon: dn.motivoSRI || 'Otros motivos',
          valor: total,
        },
      ],
    };

    // Marcar como 'sent' ANTES de la llamada al SRI
    dn.sriStatus = 'sent';
    dn.sentToSRIAt = new Date();
    dn.updatedBy = req.user._id;
    await dn.save();
    log('info', `[${shortId(dn._id)}] Enviando ${dn.number} al SRI...`);

    let result;
    try {
      result = await emitirNotaDebito(sriClient, notaData);
    } catch (sriErr) {
      log('error', `[${shortId(dn._id)}] Error técnico al emitir ${dn.number}: ${sriErr.message}`);
      const info = describeSriEmissionError(sriErr);
      dn.sriStatus = 'error';
      dn.sriMessages = [
        {
          codigo: info.code || 'TECH',
          mensaje: sriErr.message,
          tipo: 'error',
        },
      ];
      if (info.claveAcceso) dn.claveAcceso = info.claveAcceso;
      if (info.xmlFirmado) dn.xmlFirmado = info.xmlFirmado;
      dn.updatedBy = req.user._id;
      await dn.save().catch((saveErr) => {
        log('error', `No se pudo guardar estado de error de ${dn.number}: ${saveErr.message}`);
      });
      return res.status(info.status).json({
        message: info.message,
        detail: info.detail,
        code: info.code,
        retryable: info.retryable,
        sriStatus: dn.sriStatus,
      });
    }

    // Persistir resultado
    if (result?.estado === 'AUTORIZADO') {
      dn.markAsAuthorized({
        claveAcceso: result.claveAcceso,
        numeroAutorizacion: result.numeroAutorizacion,
        xmlFirmado: result.xmlFirmado,
      });
    } else {
      dn.markAsReturned(result?.mensajes || [
        { codigo: result?.estado || 'UNKNOWN', mensaje: 'Sin mensajes del SRI' },
      ]);
      if (result?.claveAcceso) dn.claveAcceso = result.claveAcceso;
      if (result?.xmlFirmado) dn.xmlFirmado = result.xmlFirmado;
    }
    dn.updatedBy = req.user._id;
    await dn.save();

    // Asiento contable automático de la nota autorizada
    let accountingWarning = null;
    if (result?.estado === 'AUTORIZADO') {
      try {
        const entry = await accounting.createDebitNoteEntry(dn, req.company._id, req.user._id);
        if (!entry && Number(dn.total) > 0) {
          accountingWarning =
            'No se creó el asiento contable automático: faltan cuentas del plan NIIF (1.1.03, 4.1.01 o 2.1.02)';
        }
      } catch (accErr) {
        accountingWarning = accErr.message;
        log(
          'error',
          `[${shortId(dn._id)}] Asiento contable no creado para ${dn.number}: ${accErr.message}`
        );
      }
    }

    log(
      'info',
      `[${shortId(dn._id)}] Emisión ${dn.number}: estado=${result?.estado}, clave=${result?.claveAcceso?.slice(0, 10)}...`
    );

    res.json({
      estado: result?.estado || 'ERROR',
      claveAcceso: result?.claveAcceso || null,
      numeroAutorizacion: result?.numeroAutorizacion || null,
      mensajes: result?.mensajes || [],
      sriStatus: dn.sriStatus,
      ...(accountingWarning ? { accountingWarning } : {}),
    });
  } catch (error) {
    log('error', `Error en emitToSri: ${error.message}`);
    next(error);
  }
};

// ─── GET /:id/xml — Descargar XML firmado ──────────
exports.downloadXml = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).select('+xmlFirmado');

    if (!dn) return res.status(404).json({ message: 'Nota no encontrada' });
    if (!dn.xmlFirmado) {
      return res.status(400).json({ message: 'La nota aún no tiene XML generado' });
    }

    const filename = `${dn.claveAcceso || dn.number}.xml`;
    const buffer = Buffer.from(dn.xmlFirmado, 'utf-8');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    next(error);
  }
};

// ─── GET /:id/check-sri — Consultar estado actual ──
exports.checkSriStatus = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).select('number sriStatus claveAcceso numeroAutorizacion authorizedAt sriMessages sentToSRIAt');

    if (!dn) return res.status(404).json({ message: 'Nota no encontrada' });

    res.json({
      number: dn.number,
      sriStatus: dn.sriStatus,
      claveAcceso: dn.claveAcceso || null,
      numeroAutorizacion: dn.numeroAutorizacion || null,
      authorizedAt: dn.authorizedAt || null,
      sentToSRIAt: dn.sentToSRIAt || null,
      sriMessages: dn.sriMessages || [],
      isAuthorized: dn.sriStatus === 'authorized',
      canRetry: isStaleSent(dn) || dn.sriStatus === 'error' || dn.sriStatus === 'returned',
    });
  } catch (error) {
    next(error);
  }
};

// ─── POST /:id/cancel — Anulación interna (soft delete) ─
exports.cancel = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!dn) return res.status(404).json({ message: 'Nota no encontrada' });

    if (dn.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede anular una nota de débito autorizada por el SRI',
        code: 'DEBIT_NOTE_AUTHORIZED',
      });
    }
    if (dn.sriStatus === 'sent') {
      return res.status(409).json({
        message: 'No se puede anular una nota de débito enviada al SRI. Espera la respuesta.',
        code: 'DEBIT_NOTE_SENT',
      });
    }

    try {
      await accounting.reverseEntryForDebitNote(
        dn,
        req.company._id,
        req.user._id,
        'Nota de débito anulada'
      );
    } catch (accErr) {
      log('error', `Error reversando asiento de ND ${dn.number}: ${accErr.message}`);
      return res.status(500).json({
        message: 'No se pudo reversar el asiento contable de la nota de débito',
        code: 'ACCOUNTING_ERROR',
      });
    }

    dn.deletedAt = new Date();
    dn.deletedBy = req.user._id;
    dn.sriStatus = 'cancelled';
    dn.updatedBy = req.user._id;
    await dn.save();

    log(
      'info',
      `[${shortId(dn._id)}] Nota de débito ${dn.number} anulada internamente por ${req.user.email || req.user._id}`
    );
    res.json({
      message: 'Nota de débito anulada correctamente',
      number: dn.number,
      sriStatus: dn.sriStatus,
    });
  } catch (error) {
    next(error);
  }
};

// ─── DELETE /:id — Eliminar físicamente ─────────────
exports.remove = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const dn = await DebitNote.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!dn) return res.status(404).json({ message: 'Nota no encontrada' });

    if (dn.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede eliminar una nota autorizada por el SRI',
        code: 'DEBIT_NOTE_AUTHORIZED',
      });
    }
    if (dn.sriStatus === 'sent') {
      return res.status(409).json({
        message: 'No se puede eliminar una nota enviada al SRI. Espera la respuesta.',
        code: 'DEBIT_NOTE_SENT',
      });
    }

    try {
      await accounting.reverseEntryForDebitNote(
        dn,
        req.company._id,
        req.user._id,
        'Nota de débito eliminada'
      );
    } catch (accErr) {
      log('error', `Error reversando asiento de ND ${dn.number}: ${accErr.message}`);
      return res.status(500).json({
        message: 'No se pudo reversar el asiento contable de la nota de débito',
        code: 'ACCOUNTING_ERROR',
      });
    }

    await dn.deleteOne();
    await Invoice.updateOne(
      { _id: dn.invoice, company: req.company._id },
      { $pull: { debitNotes: dn._id } }
    ).catch(() => {});

    log('info', `[${shortId(dn._id)}] Nota ${dn.number} eliminada físicamente`);
    res.json({ message: 'Nota eliminada' });
  } catch (error) {
    next(error);
  }
};

// ─── GET /:id/ride — Descargar RIDE (PDF) ───────────
exports.downloadRide = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const [dn, company] = await Promise.all([
      DebitNote.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      })
        .populate('contact', 'name tradeName taxId taxType email address')
        .populate('invoice', 'number date total'),
      Company.findById(req.company._id),
    ]);

    if (!dn) return res.status(404).json({ message: 'Nota no encontrada' });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    let pdf;
    try {
      pdf = await generateDebitNoteRide(dn, company);
    } catch (pdfErr) {
      log('error', `[${shortId(dn._id)}] Error generando RIDE: ${pdfErr.message}`);
      return res.status(500).json({
        message: 'No se pudo generar el RIDE de la nota de débito',
        detail: process.env.NODE_ENV !== 'production' ? pdfErr.message : undefined,
      });
    }

    const filename = `RIDE-ND-${dn.number}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    log('info', `[${shortId(dn._id)}] RIDE ND generado: ${dn.number} (${pdf.length} bytes)`);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
};
