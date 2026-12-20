const mongoose = require('mongoose');
const Joi = require('joi');
const { createSriClient, emitirNotaCredito } = require('../services/sri.service');
const { generateCreditNoteRide } = require('../services/credit-note-ride.service'); // 🔧 MEJORA 6
const CreditNote = require('../models/CreditNote');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const Sequence = require('../models/Sequence');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [credit-note] ${msg}`);
};

// 🔧 MEJORA 7: log con id corto para rastrear entre notas
const shortId = (id) => String(id || '').slice(-6);

const formatSRI = (date) => {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

// 🔧 MEJORA 3: si 'sent' lleva más de N minutos, permitir reintento
const STALE_SENT_MINUTES = 10;
const isStaleSent = (cn) => {
  if (cn.sriStatus !== 'sent') return false;
  const sentAt = cn.sentToSRIAt ? new Date(cn.sentToSRIAt) : null;
  if (!sentAt) return true; // sin fecha → tratar como stale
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
    .valid('devolucion', 'descuento', 'anulacion', 'correccion', 'otros')
    .required(),
  reasonDetail: Joi.string().allow('').max(500).optional(),
  items: Joi.array().items(itemSchema).min(1).max(200).required(),
  restoreStock: Joi.boolean().optional(),
});

// 🔧 MEJORA 1 + 2: restauración idempotente y con kind correcto
const restoreStockForItems = async (items, companyId, userId, creditNote) => {
  const restoredIds = [];
  const errors = [];

  for (const item of items) {
    if (!item.product) continue;
    try {
      const product = await Product.findOne({ _id: item.product, company: companyId });
      if (!product || !product.trackStock) continue;

      const before = product.stock;
      product.stock = before + Number(item.quantity);
      await product.save();

      const movement = await StockMovement.create({
        company: companyId,
        product: product._id,
        type: 'in',
        quantity: Number(item.quantity),
        before,
        after: product.stock,
        unitCost: product.avgCost || item.unitPrice || 0,
        reason: `Devolución · ${creditNote.number}`,
        // 🔧 MEJORA 2: kind correcto
        reference: { kind: 'credit_note', id: creditNote._id, label: creditNote.number },
        createdBy: userId,
      });
      restoredIds.push({ itemId: item.product, movementId: movement._id });
    } catch (err) {
      errors.push({ product: item.product, error: err.message });
    }
  }

  return { restoredIds, errors };
};

// ─── POST / — Crear nota de crédito ─────────────────
exports.create = async (req, res, next) => {
  try {
    // 1. Validar payload
    const { error, value } = createSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }
    const { invoice: invoiceId, reason, reasonDetail, items, restoreStock } = value;

    // 2. Validar ObjectId
    if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
      return res.status(400).json({ message: 'ID de factura inválido' });
    }

    // 3. Cargar factura con contacto
    const invoice = await Invoice.findOne({
      _id: invoiceId,
      company: req.company._id,
    }).populate('contact', 'name tradeName taxId taxType email address');

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (invoice.type !== 'sale') {
      return res.status(400).json({
        message: 'Solo se pueden crear notas de crédito sobre facturas de venta',
      });
    }
    if (invoice.status === 'cancelled') {
      return res.status(400).json({
        message: 'La factura está cancelada, no se puede acreditar',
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
        `Creando nota sobre factura sin autorización SRI: ${invoice.number}`
      );
    }

    // 🔧 MEJORA 5: validar saldo considerando notas AUTORIZADAS (más estricto)
    const [alreadyCredited, alreadyAuthorized] = await Promise.all([
      CreditNote.totalCreditedForInvoice(invoice._id, req.company._id),
      CreditNote.aggregate([
        {
          $match: {
            company: req.company._id,
            invoice: invoice._id,
            sriStatus: 'authorized',
            deletedAt: null,
          },
        },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]).then((r) => r[0]?.total || 0),
    ]);

    // El más restrictivo manda: si ya hay notas autorizadas que cubren la factura, no dejar más
    const available = Number(
      (invoice.total - Math.max(alreadyCredited, alreadyAuthorized)).toFixed(2)
    );

    if (available <= 0) {
      return res.status(400).json({
        message: `Esta factura ya fue acreditada en su totalidad ($${Math.max(alreadyCredited, alreadyAuthorized).toFixed(2)} de $${invoice.total.toFixed(2)})`,
      });
    }

    // 4. Pre-validar total (el modelo recalcula)
    const preCalculated = items.reduce(
      (acc, item) => {
        const line = Number(item.quantity) * Number(item.unitPrice);
        const disc = Number(item.discount || 0);
        acc.subtotal += line;
        acc.discountTotal += disc;
        acc.taxTotal += (line - disc) * (Number(item.taxRate || 0) / 100);
        return acc;
      },
      { subtotal: 0, discountTotal: 0, taxTotal: 0 }
    );
    const preTotal = Number(
      (
        preCalculated.subtotal -
        preCalculated.discountTotal +
        preCalculated.taxTotal
      ).toFixed(2)
    );

    if (preTotal > available + 0.01) {
      return res.status(400).json({
        message: `El total a acreditar ($${preTotal}) excede el saldo disponible de la factura ($${available})`,
      });
    }

    if (preTotal <= 0) {
      return res.status(400).json({
        message: 'El total a acreditar debe ser mayor a cero',
      });
    }

    // 5. Secuencial atómico
    const seq = await Sequence.findOneAndUpdate(
      { company: req.company._id, documentType: 'NOTA_CREDITO' },
      { $inc: { value: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const estab = req.company.establecimiento || '001';
    const pe = req.company.puntoEmision || '001';
    const number = `${estab}-${pe}-${seq.value.toString().padStart(9, '0')}`;

    // 6. Crear la nota (el modelo recalcula totales)
    const creditNote = await CreditNote.create({
      company: req.company._id,
      number,
      sequence: seq.value,
      date: new Date(),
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
      items: items.map((it) => ({
        product: it.product || undefined,
        productCode: it.productCode || '',
        description: it.description,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        discount: it.discount || 0,
        taxRate: it.taxRate,
      })),
      sriStatus: 'pending',
      createdBy: req.user._id,
    });

    // 🔧 MEJORA 1: restaurar stock con manejo de fallo parcial
    const shouldRestore =
      restoreStock !== undefined ? restoreStock : reason === 'devolucion';
    if (shouldRestore && !creditNote.stockRestored) {
      const result = await restoreStockForItems(
        items,
        req.company._id,
        req.user._id,
        creditNote
      );

      if (result.errors.length > 0) {
        log(
          'warn',
          `[${shortId(creditNote._id)}] Stock restaurado parcialmente para ${creditNote.number}: ${result.errors.length} error(es)`
        );
        // Guardamos el estado parcial: true solo si TODOS se restauraron
        creditNote.stockRestored = result.errors.length === 0;
      } else {
        creditNote.stockRestored = true;
      }
      creditNote.stockRestoredAt = new Date();
      await creditNote.save();
    }

    // 7. Devolver con populate
    const populated = await CreditNote.findById(creditNote._id)
      .populate('contact', 'name tradeName taxId taxType')
      .populate('invoice', 'number total date');

    log(
      'info',
      `[${shortId(creditNote._id)}] Nota creada: ${number} · $${creditNote.total} · motivo: ${reason}`
    );
    res.status(201).json(populated);
  } catch (error) {
    log('error', `Error creando nota: ${error.message}`);
    next(error);
  }
};

// ─── GET / — Listar con filtros ─────────────────────
exports.list = async (req, res, next) => {
  try {
    const { sriStatus, from, to, contact, invoice, includeDeleted, page = 1, limit = 20 } =
      req.query;

    const filter = { company: req.company._id };
    if (!includeDeleted || includeDeleted === 'false') filter.deletedAt = null;
    if (sriStatus) filter.sriStatus = sriStatus;
    if (contact) filter.contact = contact;
    if (invoice) filter.invoice = invoice;
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));

    const [data, total] = await Promise.all([
      CreditNote.find(filter)
        .populate('contact', 'name tradeName taxId')
        .populate('invoice', 'number total date')
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      CreditNote.countDocuments(filter),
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
    const cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    })
      .populate('contact')
      .populate('invoice');
    if (!cn) return res.status(404).json({ message: 'Nota de crédito no encontrada' });
    res.json(cn);
  } catch (error) {
    next(error);
  }
};

// ─── POST /:id/emit — Enviar al SRI ─────────────────
exports.emitToSri = async (req, res, next) => {
  let cn = null;
  try {
    cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).populate('contact', 'name taxId taxType');

    if (!cn) return res.status(404).json({ message: 'Nota de crédito no encontrada' });

    // 🔧 MEJORA 3: permitir reintento si 'sent' está stale
    const staleSent = isStaleSent(cn);
    if (cn.sriStatus === 'sent' && !staleSent) {
      return res.status(409).json({
        message: `La nota está en proceso (enviada hace ${Math.round((Date.now() - new Date(cn.sentToSRIAt).getTime()) / 60000)} min). Si el proceso falló, reintenta en ${STALE_SENT_MINUTES} min.`,
        sriStatus: cn.sriStatus,
      });
    }

    // Para el resto de estados usar el método del modelo
    if (!staleSent) {
      const check = cn.canBeSentToSRI();
      if (!check.canSend) {
        return res.status(400).json({ message: check.reason });
      }
    }

    if (!cn.contact) {
      return res.status(400).json({ message: 'La nota no tiene un contacto asociado' });
    }
    if (!cn.contact.taxId) {
      return res.status(400).json({
        message: 'El contacto no tiene RUC/Cédula registrado',
      });
    }

    const company = await Company.findById(req.company._id).select(
      '+certificado.p12Encrypted +certificado.p12PasswordEncrypted'
    );
    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    const sriClient = createSriClient(company);

    // Payload SRI
    const notaData = {
      fechaEmision: formatSRI(cn.date),
      tipoIdentificacionComprador: cn.contact.taxType || '05',
      razonSocialComprador: cn.contact.name,
      identificacionComprador: cn.contact.taxId,
      codDocModificado: '01',
      numDocModificado: cn.invoiceNumber,
      fechaEmisionDocSustento: formatSRI(cn.invoiceDate),
      motivo: cn.motivoSRI || 'Otros motivos',
      totalSinImpuestos: cn.subtotal,
      valorModificacion: cn.total,
      moneda: 'DOLAR',
      totalConImpuestos: [
        {
          codigo: '2',
          codigoPorcentaje: '4',
          baseImponible: Number((cn.subtotal - cn.discountTotal).toFixed(2)),
          valor: cn.taxTotal,
        },
      ],
      detalles: cn.items.map((it, i) => ({
        codigoInterno: it.productCode || `ITEM${i + 1}`,
        descripcion: it.description,
        cantidad: it.quantity,
        precioUnitario: it.unitPrice,
        descuento: it.discount || 0,
        precioTotalSinImpuesto: Number(
          (it.quantity * it.unitPrice - (it.discount || 0)).toFixed(2)
        ),
        impuestos: [
          {
            codigo: '2',
            codigoPorcentaje: '4',
            tarifa: it.taxRate,
            baseImponible: Number(
              (it.quantity * it.unitPrice - (it.discount || 0)).toFixed(2)
            ),
            valor: Number(
              (
                (it.quantity * it.unitPrice - (it.discount || 0)) *
                (it.taxRate / 100)
              ).toFixed(2)
            ),
          },
        ],
      })),
    };

    // Marcar como 'sent' ANTES de la llamada
    cn.sriStatus = 'sent';
    cn.sentToSRIAt = new Date();
    await cn.save();
    log('info', `[${shortId(cn._id)}] Enviando ${cn.number} al SRI...`);

    let result;
    try {
      result = await emitirNotaCredito(sriClient, notaData);
    } catch (sriErr) {
      log('error', `[${shortId(cn._id)}] Error técnico al emitir ${cn.number}: ${sriErr.message}`);
      cn.sriStatus = 'error';
      cn.markAsReturned([
        { codigo: 'TECH', mensaje: sriErr.message, tipo: 'error' },
      ]);
      // 🔧 MEJORA 4: preservar claveAcceso si el SDK la generó antes de fallar
      if (sriErr.claveAcceso) cn.claveAcceso = sriErr.claveAcceso;
      await cn.save();
      return res.status(502).json({
        message: 'Error al comunicarse con el SRI. Se puede reintentar.',
        detail: sriErr.message,
        sriStatus: cn.sriStatus,
      });
    }

    // Persistir resultado
    if (result?.estado === 'AUTORIZADO') {
      cn.markAsAuthorized({
        claveAcceso: result.claveAcceso,
        numeroAutorizacion: result.numeroAutorizacion,
        xmlFirmado: result.xmlFirmado,
      });
    } else {
      // 🔧 MEJORA 4: markAsReturned ahora puede llevar claveAcceso (si el SDK lo entrega)
      cn.markAsReturned(result?.mensajes || [
        { codigo: result?.estado || 'UNKNOWN', mensaje: 'Sin mensajes del SRI' },
      ]);
      if (result?.claveAcceso) cn.claveAcceso = result.claveAcceso;
      if (result?.xmlFirmado) cn.xmlFirmado = result.xmlFirmado;
    }
    cn.updatedBy = req.user._id;
    await cn.save();

    log(
      'info',
      `[${shortId(cn._id)}] Emisión ${cn.number}: estado=${result?.estado}, clave=${result?.claveAcceso?.slice(0, 10)}...`
    );

    res.json({
      estado: result?.estado || 'ERROR',
      claveAcceso: result?.claveAcceso || null,
      numeroAutorizacion: result?.numeroAutorizacion || null,
      mensajes: result?.mensajes || [],
      sriStatus: cn.sriStatus,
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

    const cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).select('+xmlFirmado');

    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });
    if (!cn.xmlFirmado) {
      return res.status(400).json({ message: 'La nota aún no tiene XML generado' });
    }

    const filename = `${cn.claveAcceso || cn.number}.xml`;
    const buffer = Buffer.from(cn.xmlFirmado, 'utf-8');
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
    const cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).select('number sriStatus claveAcceso numeroAutorizacion authorizedAt sriMessages sentToSRIAt');

    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });

    res.json({
      number: cn.number,
      sriStatus: cn.sriStatus,
      claveAcceso: cn.claveAcceso || null,
      numeroAutorizacion: cn.numeroAutorizacion || null,
      authorizedAt: cn.authorizedAt || null,
      sentToSRIAt: cn.sentToSRIAt || null,
      sriMessages: cn.sriMessages || [],
      isAuthorized: cn.sriStatus === 'authorized',
      canRetry: isStaleSent(cn) || cn.sriStatus === 'error' || cn.sriStatus === 'returned',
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

    const cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    });

    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });

    const check = cn.canBeDeleted();
    if (!check.canDelete) {
      return res.status(400).json({ message: check.reason });
    }

    cn.deletedAt = new Date();
    cn.deletedBy = req.user._id;
    cn.sriStatus = 'cancelled';
    cn.updatedBy = req.user._id;
    await cn.save();

    log(
      'info',
      `[${shortId(cn._id)}] Nota ${cn.number} anulada internamente por ${req.user.email || req.user._id}`
    );
    res.json({
      message: 'Nota de crédito anulada correctamente',
      number: cn.number,
      sriStatus: cn.sriStatus,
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
    const cn = await CreditNote.findOne({
      _id: req.params.id,
      company: req.company._id,
    });
    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });

    const check = cn.canBeDeleted();
    if (!check.canDelete) {
      return res.status(400).json({ message: check.reason });
    }

    if (cn.stockRestored) {
      log(
        'warn',
        `[${shortId(cn._id)}] Eliminando nota ${cn.number} con stock ya restaurado. Revisa el inventario manualmente.`
      );
    }

    await cn.deleteOne();
    log('info', `[${shortId(cn._id)}] Nota ${cn.number} eliminada físicamente`);
    res.json({ message: 'Nota eliminada' });
  } catch (error) {
    next(error);
  }
};

// 🔧 MEJORA 6: GET /:id/ride — Descargar RIDE (PDF) de la nota de crédito
exports.downloadRide = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const [cn, company] = await Promise.all([
      CreditNote.findOne({
        _id: req.params.id,
        company: req.company._id,
      })
        .populate('contact', 'name tradeName taxId taxType email address')
        .populate('invoice', 'number date total'),
      Company.findById(req.company._id),
    ]);

    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    let pdf;
    try {
      pdf = await generateCreditNoteRide(cn, company);
    } catch (pdfErr) {
      log('error', `[${shortId(cn._id)}] Error generando RIDE: ${pdfErr.message}`);
      return res.status(500).json({
        message: 'No se pudo generar el RIDE de la nota de crédito',
        detail: process.env.NODE_ENV !== 'production' ? pdfErr.message : undefined,
      });
    }

    const filename = `RIDE-NC-${cn.number}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    log('info', `[${shortId(cn._id)}] RIDE NC generado: ${cn.number} (${pdf.length} bytes)`);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
};