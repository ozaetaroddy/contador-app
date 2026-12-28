const mongoose = require('mongoose');
const Joi = require('joi');
const {
  createSriClient,
  emitirFactura,
  emitirRetencion,
  describeSriEmissionError,
  secuencialFromNumber,
} = require('../services/sri.service');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Retention = require('../models/Retention');
const emailService = require('../services/email.service');
const { generateRide } = require('../services/ride.service');
const {
  buildTaxTotalsFromItems,
  getIvaCodigoPorcentaje,
  getPaymentMethodCode,
  lineBase,
} = require('../utils/sri-tax');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [factura] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// 🔧 FIX 6: usar getUTC* para que la fecha no dependa del TZ del servidor
const formatSRI = (date) => {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
};

const periodoSRI = (date) => {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${mm}/${d.getUTCFullYear()}`;
};

// Si 'sent' lleva > N min, permitir reintento
const STALE_SENT_MINUTES = 10;
const isStaleSent = (doc) => {
  if (doc.sriStatus !== 'sent') return false;
  const sentAt = doc.sentToSRIAt ? new Date(doc.sentToSRIAt) : null;
  if (!sentAt) return true;
  return Date.now() - sentAt.getTime() > STALE_SENT_MINUTES * 60 * 1000;
};

// 🔧 FIX 4: fallback robusto del sujeto retenido aunque el contacto esté borrado
const resolveSupplierSnapshot = (retention) => {
  if (retention.supplierSnapshot?.taxId) return retention.supplierSnapshot;
  if (retention.contact) {
    return {
      name: retention.contact.name,
      taxId: retention.contact.taxId,
      taxType: retention.contact.taxType,
      email: retention.contact.email,
      address: retention.contact.address,
      isRimpe: retention.contact.isRimpe,
      rimpeType: retention.contact.rimpeType,
    };
  }
  return null;
};

// ─── Validación Joi del payload legacy ──────────────
const facturaItemSchema = Joi.object({
  codigoPrincipal: Joi.string().allow('').max(50).optional(),
  codigoAuxiliar: Joi.string().allow('').max(50).optional(),
  descripcion: Joi.string().min(1).max(300).required(),
  cantidad: Joi.number().min(0.0001).required(),
  precioUnitario: Joi.number().min(0).required(),
  descuento: Joi.number().min(0).default(0),
  precioTotalSinImpuesto: Joi.number().min(0).required(),
  impuestos: Joi.array().items(
    Joi.object({
      codigo: Joi.string().valid('2', '3').required(),
      codigoPorcentaje: Joi.string().required(),
      tarifa: Joi.number().min(0).required(),
      baseImponible: Joi.number().min(0).required(),
      valor: Joi.number().min(0).required(),
    })
  ).min(1).required(),
});

const facturaSchema = Joi.object({
  invoiceId: Joi.string().optional(),
  fechaEmision: Joi.string().pattern(/^\d{2}\/\d{2}\/\d{4}$/).optional(),
  tipoIdentificacionComprador: Joi.string().required(),
  razonSocialComprador: Joi.string().min(1).max(300).required(),
  identificacionComprador: Joi.string().min(1).max(20).required(),
  totalSinImpuestos: Joi.number().min(0).required(),
  totalConImpuestos: Joi.array().items(
    Joi.object({
      codigo: Joi.string().required(),
      codigoPorcentaje: Joi.string().required(),
      baseImponible: Joi.number().min(0).required(),
      valor: Joi.number().min(0).required(),
    })
  ).min(1).required(),
  propina: Joi.number().min(0).default(0),
  importeTotal: Joi.number().min(0).required(),
  moneda: Joi.string().default('DOLAR'),
  pagos: Joi.array().items(
    Joi.object({
      formaPago: Joi.string().required(),
      total: Joi.number().min(0).required(),
    })
  ).min(1).required(),
  detalles: Joi.array().items(facturaItemSchema).min(1).required(),
});

// ─── Construir payload SRI desde un Invoice ─────────
const buildFacturaPayloadFromInvoice = (invoice) => {
  const items = invoice.items || [];
  const detalles = items.map((it, i) => {
    const base = lineBase(it);
    const taxRate = Number(it.taxRate ?? 0);
    const taxVal = base * (taxRate / 100);
    return {
      codigoPrincipal: it.productCode || `ITEM${i + 1}`,
      descripcion: it.description,
      cantidad: Number(it.quantity),
      precioUnitario: Number(it.unitPrice),
      descuento: Number(it.discount || 0),
      precioTotalSinImpuesto: Number(base.toFixed(2)),
      impuestos: [{
        codigo: '2',
        codigoPorcentaje: getIvaCodigoPorcentaje(taxRate, it.taxCode),
        tarifa: taxRate,
        baseImponible: Number(base.toFixed(2)),
        valor: Number(taxVal.toFixed(2)),
      }],
    };
  });

  const totalConImpuestos = buildTaxTotalsFromItems(items).map(
    ({ codigo, codigoPorcentaje, baseImponible, valor }) => ({
      codigo,
      codigoPorcentaje,
      baseImponible,
      valor,
    })
  );

  const totalSinImpuestos = Number(
    items.reduce((sum, it) => sum + lineBase(it), 0).toFixed(2)
  );
  const totalDescuento = Number(
    items.reduce((sum, it) => sum + Number(it.discount || 0), 0).toFixed(2)
  );
  const formaPago = getPaymentMethodCode(invoice.paymentMethod);

  return {
    fechaEmision: formatSRI(invoice.date),
    tipoIdentificacionComprador: invoice.contact?.taxType || '05',
    razonSocialComprador: invoice.contact?.name || 'CONSUMIDOR FINAL',
    identificacionComprador: invoice.contact?.taxId || '9999999999999',
    totalSinImpuestos,
    totalDescuento,
    totalConImpuestos,
    propina: 0,
    importeTotal: Number((invoice.total || 0).toFixed(2)),
    moneda: 'DOLAR',
    pagos: [{ formaPago, total: Number((invoice.total || 0).toFixed(2)) }],
    detalles,
  };
};

// ─── Correo de agradecimiento al cliente ────────────
// Se envía en segundo plano al emitir una factura de venta para no demorar
// ni bloquear la emisión si el SMTP falla o no está configurado.
const pendingEmailTasks = new Set();

async function notifyInvoiceThankYouEmail(invoice, company) {
  if (!invoice || invoice.type !== 'sale') return null;
  if (invoice.emailSentAt) {
    return { success: false, skipped: true, reason: 'ALREADY_SENT' };
  }
  const recipient = invoice.contact?.email || invoice.buyerSnapshot?.email;
  if (!recipient) {
    return { success: false, skipped: true, reason: 'NO_EMAIL' };
  }

  let ridePdfBuffer = null;
  try {
    ridePdfBuffer = await generateRide(invoice, company);
  } catch (err) {
    log('warn', `No se pudo generar el RIDE para el correo de ${invoice.number}: ${err.message}`);
  }

  let xmlFirmado = invoice.xmlFirmado || null;
  if (!xmlFirmado) {
    try {
      const fresh = await Invoice.findById(invoice._id).select('+xmlFirmado').lean();
      xmlFirmado = fresh?.xmlFirmado || null;
    } catch (err) {
      log('warn', `No se pudo leer el XML para el correo de ${invoice.number}: ${err.message}`);
    }
  }

  const result = await emailService.sendInvoiceThankYouEmail(invoice, company, {
    ridePdfBuffer,
    xmlFirmado,
  });

  if (result?.success) {
    const sentAt = new Date();
    await Invoice.updateOne({ _id: invoice._id }, { $set: { emailSentAt: sentAt } });
    invoice.emailSentAt = sentAt;
  }
  return result;
}

function scheduleInvoiceThankYouEmail(invoice, company) {
  if (!invoice || invoice.type !== 'sale') return null;
  const task = notifyInvoiceThankYouEmail(invoice, company)
    .then((result) => {
      const recipient = invoice.contact?.email || invoice.buyerSnapshot?.email;
      if (result?.success) {
        log('info', `[${shortId(invoice._id)}] Correo de agradecimiento enviado a ${recipient} (${invoice.number})`);
      } else if (result && !result.skipped) {
        log('warn', `[${shortId(invoice._id)}] No se pudo enviar el correo de agradecimiento de ${invoice.number}: ${result.error || result.reason || 'error desconocido'}`);
      } else if (result?.reason && !['NO_EMAIL', 'ALREADY_SENT'].includes(result.reason)) {
        log('warn', `[${shortId(invoice._id)}] Correo de agradecimiento omitido para ${invoice.number}: ${result.reason}`);
      }
      return result;
    })
    .catch((err) => {
      log('warn', `[${shortId(invoice._id)}] Error enviando correo de agradecimiento de ${invoice.number}: ${err.message}`);
      return { success: false, skipped: false, error: err.message };
    });
  pendingEmailTasks.add(task);
  task.finally(() => pendingEmailTasks.delete(task));
  return task;
}

// ─── POST /api/facturas/emitir ──────────────────────
exports.emitir = async (req, res, next) => {
  let invoice = null;
  try {
    const company = await Company.findById(req.company._id).select(
      '+certificado.p12Encrypted +certificado.p12PasswordEncrypted'
    );
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });
    if (!company.certificado?.p12Encrypted) {
      return res.status(400).json({
        message: 'La empresa no tiene certificado configurado. Súbelo primero en Certificado.',
      });
    }
    if (!company.ruc || !company.razonSocial || !company.dirMatriz) {
      return res.status(400).json({
        message: 'Faltan datos del emisor (RUC, razón social o dirección matriz). Edítalos en Ajustes.',
      });
    }

    let payload;

    // Modo 1: invoiceId → carga y emite
    if (req.body.invoiceId) {
      if (!mongoose.Types.ObjectId.isValid(req.body.invoiceId)) {
        return res.status(400).json({ message: 'invoiceId inválido' });
      }
      invoice = await Invoice.findOne({
        _id: req.body.invoiceId,
        company: req.company._id,
      })
        .populate('contact', 'name tradeName taxId taxType email address')
        .select('+xmlFirmado');

      if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });

      if (invoice.status === 'cancelled') {
        return res.status(400).json({ message: 'No se puede emitir una factura cancelada' });
      }
      if (invoice.sriStatus === 'authorized') {
        return res.status(400).json({ message: 'Esta factura ya fue autorizada por el SRI' });
      }
      if (invoice.sriStatus === 'sent' && !isStaleSent(invoice)) {
        const mins = Math.round((Date.now() - new Date(invoice.sentToSRIAt).getTime()) / 60000);
        return res.status(409).json({
          message: `La factura está en proceso (enviada hace ${mins} min). Espera ${STALE_SENT_MINUTES - mins} min o reintenta.`,
          sriStatus: invoice.sriStatus,
        });
      }
      if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
        return res.status(400).json({ message: 'La factura no tiene ítems' });
      }

      payload = buildFacturaPayloadFromInvoice(invoice);
    } else {
      // Modo 2: payload SRI directo (compatibilidad con frontend)
      const { error, value } = facturaSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }
      if (!value.fechaEmision) value.fechaEmision = formatSRI(new Date());
      payload = value;
    }

    // Marcar 'sent' ANTES de llamar al SRI (idempotencia)
    if (invoice) {
      invoice.sriStatus = 'sent';
      invoice.sentToSRIAt = new Date();
      await invoice.save();
      log('info', `[${shortId(invoice._id)}] Enviando factura ${invoice.number} al SRI...`);
    }

    const sriClient = createSriClient(company, {
      secuencial: secuencialFromNumber(invoice?.number),
    });

    let resultado;
    try {
      resultado = await emitirFactura(sriClient, payload);
    } catch (sriErr) {
      log('error', `[${shortId(invoice?._id)}] Error técnico SRI: ${sriErr.message}`);
      const info = describeSriEmissionError(sriErr);
      if (invoice) {
        invoice.markAsReturned([
          { codigo: info.code || 'TECH', mensaje: sriErr.message, tipo: 'error' },
        ]);
        if (info.claveAcceso) invoice.claveAcceso = info.claveAcceso;
        if (info.xmlFirmado) invoice.xmlFirmado = info.xmlFirmado;
        await invoice.save();
        scheduleInvoiceThankYouEmail(invoice, company);
      }
      return res.status(info.status).json({
        message: info.message,
        detail: info.detail,
        code: info.code,
        retryable: info.retryable,
        sriStatus: invoice?.sriStatus,
        invoiceId: invoice?._id || null,
      });
    }

    // Persistir resultado estructurado
    if (invoice) {
      if (resultado?.estado === 'AUTORIZADO') {
        invoice.markAsAuthorized({
          claveAcceso: resultado.claveAcceso,
          numeroAutorizacion: resultado.numeroAutorizacion,
          xmlFirmado: resultado.xmlFirmado,
        });
      } else {
        invoice.markAsReturned(resultado?.mensajes || [
          { codigo: resultado?.estado || 'UNKNOWN', mensaje: 'Sin mensajes del SRI' },
        ]);
        if (resultado?.claveAcceso) invoice.claveAcceso = resultado.claveAcceso;
        if (resultado?.xmlFirmado) invoice.xmlFirmado = resultado.xmlFirmado;
      }
      invoice.updatedBy = req.user._id;
      await invoice.save();
      scheduleInvoiceThankYouEmail(invoice, company);
    }

    log(
      'info',
      `[${shortId(invoice?._id)}] Emisión ${invoice?.number || '(directa)'}: ${resultado?.estado || 'ERROR'}`
    );

    res.json({
      estado: resultado?.estado || 'ERROR',
      claveAcceso: resultado?.claveAcceso || null,
      numeroAutorizacion: resultado?.numeroAutorizacion || null,
      mensajes: resultado?.mensajes || [],
      invoiceId: invoice?._id || null,
      sriStatus: invoice?.sriStatus || null,
    });
  } catch (error) {
    log('error', `Error emitiendo factura: ${error.message}`);
    next(error);
  }
};

// ─── GET /api/facturas/:invoiceId/check-sri ─────────
exports.checkInvoiceSriStatus = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.invoiceId)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const invoice = await Invoice.findOne({
      _id: req.params.invoiceId,
      company: req.company._id,
    }).select('+xmlFirmado number sriStatus claveAcceso numeroAutorizacion authorizedAt sentToSRIAt sriMessages');

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });

    res.json({
      number: invoice.number,
      sriStatus: invoice.sriStatus,
      claveAcceso: invoice.claveAcceso || null,
      numeroAutorizacion: invoice.numeroAutorizacion || null,
      authorizedAt: invoice.authorizedAt || null,
      sentToSRIAt: invoice.sentToSRIAt || null,
      hasXml: !!invoice.xmlFirmado,
      isAuthorized: invoice.sriStatus === 'authorized',
      sriMessages: invoice.sriMessages || [],
      canRetry: isStaleSent(invoice) || invoice.sriStatus === 'error' || invoice.sriStatus === 'returned',
    });
  } catch (error) { next(error); }
};

// ─── GET /api/facturas/:invoiceId/xml ───────────────
exports.downloadInvoiceXml = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.invoiceId)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const invoice = await Invoice.findOne({
      _id: req.params.invoiceId,
      company: req.company._id,
    }).select('+xmlFirmado number claveAcceso');

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (!invoice.xmlFirmado) {
      return res.status(400).json({ message: 'La factura no tiene XML generado' });
    }
    const filename = `${invoice.claveAcceso || invoice.number}.xml`;
    const buffer = Buffer.from(invoice.xmlFirmado, 'utf-8');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) { next(error); }
};

// ─── POST /api/facturas/retencion/:id ───────────────
exports.emitirRetencionSRI = async (req, res, next) => {
  let retention = null;
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    retention = await Retention.findOne({
      _id: id,
      company: req.company._id,
    })
      .populate('contact', 'name taxId taxType email address isRimpe rimpeType')
      .select('+xmlFirmado');

    if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

    // Idempotencia para 'sent' reciente
    const staleSent = isStaleSent(retention);
    if (retention.sriStatus === 'sent' && !staleSent) {
      return res.status(409).json({
        message: 'La retención está en proceso de envío. Espera unos minutos.',
        sriStatus: retention.sriStatus,
      });
    }

    // Validar el resto de reglas del modelo (permite reintento si 'sent' está obsoleto)
    const canSend = retention.canBeSentToSRI({ allowStaleSent: staleSent });
    if (!canSend.canSend) {
      return res.status(400).json({ message: canSend.reason });
    }

    // 🔧 FIX 4: fallback robusto del sujeto retenido
    const supplier = resolveSupplierSnapshot(retention);
    if (!supplier?.taxId) {
      return res.status(400).json({
        message: 'El sujeto retenido no tiene RUC/Cédula registrado (ni en snapshot ni en contacto)',
      });
    }

    const company = await Company.findById(req.company._id).select(
      '+certificado.p12Encrypted +certificado.p12PasswordEncrypted'
    );
    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    // 🔧 FIX 5: validar que la empresa sea agente de retención
    if (!company.agenteRetencion || !String(company.agenteRetencion).trim()) {
      return res.status(400).json({
        message:
          'La empresa no tiene número de resolución de agente de retención. Configúralo en Ajustes.',
      });
    }

    // 🔧 FIX 1 + 2: usar `sustento` en lugar de `invoiceRef`
    const sustento = retention.sustento || {};
    if (!sustento.numero) {
      return res.status(400).json({
        message: 'La retención no tiene documento de sustento configurado',
      });
    }

    const fechaRet = formatSRI(retention.date);
    const fechaSustento = formatSRI(sustento.fechaEmision || retention.date);

    // Documento de sustento enlazado (si existe) para obtener base e IVA reales
    const linkedInvoice = retention.invoice
      ? await Invoice.findOne({
          _id: retention.invoice,
          company: req.company._id,
        })
      : null;

    const retenciones = [
      ...(retention.rentRetentions || []).map((r) => ({
        codigo: '1', // 1 = Renta
        codigoRetencion: r.codigo,
        baseImponible: Number(r.baseImponible),
        porcentajeRetener: Number(r.porcentaje),
        valorRetenido: Number(r.valor),
      })),
      ...(retention.ivaRetentions || []).map((r) => ({
        codigo: '2', // 2 = IVA
        codigoRetencion: r.codigo,
        baseImponible: Number(r.baseImponible),
        porcentajeRetener: Number(r.porcentaje),
        valorRetenido: Number(r.valor),
      })),
    ];

    if (retenciones.length === 0) {
      return res.status(400).json({
        message: 'La retención no tiene impuestos para declarar (Renta o IVA)',
      });
    }

    // Impuestos del comprobante de sustento (base, tarifa y valor del IVA)
    const invoiceItems = Array.isArray(linkedInvoice?.items) ? linkedInvoice.items : [];
    const invoiceTaxes = buildTaxTotalsFromItems(invoiceItems);
    const importeTotalSustento = Number(
      sustento.importeTotal || linkedInvoice?.total || retention.totalSustento || 0
    );
    const numAutDocSustento =
      sustento.numeroAutorizacion ||
      linkedInvoice?.numeroAutorizacion ||
      linkedInvoice?.claveAcceso ||
      '';
    const totalSinImpuestosSustento = invoiceItems.length > 0
      ? Number(invoiceItems.reduce((s, it) => s + lineBase(it), 0).toFixed(2))
      : Number(
          (
            importeTotalSustento /
            (invoiceTaxes.length ? 1 + Number(invoiceTaxes[0].tarifa || 0) / 100 : 1.15)
          ).toFixed(2)
        );

    const impuestosDocSustento = invoiceTaxes.length > 0
      ? invoiceTaxes.map((t) => ({
          codImpuestoDocSustento: '2',
          codigoPorcentaje: String(t.codigoPorcentaje),
          baseImponible: Number(t.baseImponible),
          tarifa: Number(t.tarifa),
          valorImpuesto: Number(t.valor),
        }))
      : [{
          codImpuestoDocSustento: '2',
          codigoPorcentaje: '4',
          baseImponible: totalSinImpuestosSustento,
          tarifa: 15,
          valorImpuesto: Number((importeTotalSustento - totalSinImpuestosSustento).toFixed(2)),
        }];

    const retentionData = {
      fechaEmision: fechaRet,
      tipoIdentificacionSujetoRetenido: supplier.taxType || '04',
      razonSocialSujetoRetenido: supplier.name,
      identificacionSujetoRetenido: supplier.taxId,
      periodoFiscal: periodoSRI(retention.date),
      parteRel: 'NO',
      docsSustento: [
        {
          codSustento: sustento.codigo || '01',
          codDocSustento: sustento.codigo || '01',
          numDocSustento: sustento.numero,
          fechaEmisionDocSustento: fechaSustento,
          numAutDocSustento,
          pagoLocExt: '01',
          totalSinImpuestos: totalSinImpuestosSustento,
          importeTotal: Number(importeTotalSustento.toFixed(2)),
          impuestosDocSustento,
          retenciones,
          pagos: [
            {
              formaPago: getPaymentMethodCode(linkedInvoice?.paymentMethod),
              total: Number(importeTotalSustento.toFixed(2)),
            },
          ],
        },
      ],
    };

    // Marcar 'sent' antes de llamar
    retention.sriStatus = 'sent';
    retention.sentToSRIAt = new Date();
    await retention.save();
    log('info', `[${shortId(retention._id)}] Enviando retención ${retention.number} al SRI...`);

    const sriClient = createSriClient(company, {
      secuencial: secuencialFromNumber(retention?.number),
    });

    let result;
    try {
      result = await emitirRetencion(sriClient, retentionData);
    } catch (sriErr) {
      log('error', `[${shortId(retention._id)}] Error técnico: ${sriErr.message}`);
      const info = describeSriEmissionError(sriErr);
      retention.markAsReturned([{ codigo: info.code || 'TECH', mensaje: sriErr.message, tipo: 'error' }]);
      if (info.claveAcceso) retention.claveAcceso = info.claveAcceso;
      if (info.xmlFirmado) retention.xmlFirmado = info.xmlFirmado;
      await retention.save();
      return res.status(info.status).json({
        message: info.message,
        detail: info.detail,
        code: info.code,
        retryable: info.retryable,
        sriStatus: retention.sriStatus,
      });
    }

    if (result?.estado === 'AUTORIZADO') {
      retention.markAsAuthorized({
        claveAcceso: result.claveAcceso,
        numeroAutorizacion: result.numeroAutorizacion,
        xmlFirmado: result.xmlFirmado,
      });
    } else {
      retention.markAsReturned(result?.mensajes || []);
      if (result?.claveAcceso) retention.claveAcceso = result.claveAcceso;
      if (result?.xmlFirmado) retention.xmlFirmado = result.xmlFirmado;
    }
    retention.updatedBy = req.user._id;
    await retention.save();

    log('info', `[${shortId(retention._id)}] Retención ${retention.number}: ${result?.estado || 'ERROR'}`);

    res.json({
      estado: result?.estado || 'ERROR',
      claveAcceso: result?.claveAcceso || null,
      numeroAutorizacion: result?.numeroAutorizacion || null,
      mensajes: result?.mensajes || [],
      sriStatus: retention.sriStatus,
    });
  } catch (error) {
    log('error', `Error emitiendo retención: ${error.message}`);
    next(error);
  }
};

// ─── GET /api/facturas/retencion/:id/check-sri ──────
exports.checkRetentionSriStatus = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const retention = await Retention.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).select('+xmlFirmado number sriStatus claveAcceso numeroAutorizacion sriMessages sentToSRIAt authorizedAt totalRetenido sustento');

    if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

    res.json({
      number: retention.number,
      sriStatus: retention.sriStatus,
      claveAcceso: retention.claveAcceso || null,
      numeroAutorizacion: retention.numeroAutorizacion || null,
      sentToSRIAt: retention.sentToSRIAt || null,
      authorizedAt: retention.authorizedAt || null,
      hasXml: !!retention.xmlFirmado,
      isAuthorized: retention.sriStatus === 'authorized',
      sriMessages: retention.sriMessages || [],
      totalRetenido: retention.totalRetenido,
      sustento: retention.sustento,
      canRetry: isStaleSent(retention) || retention.sriStatus === 'error' || retention.sriStatus === 'returned',
    });
  } catch (error) { next(error); }
};

// ─── GET /api/facturas/retencion/:id/xml ────────────
exports.downloadRetentionXml = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const retention = await Retention.findOne({
      _id: req.params.id,
      company: req.company._id,
    }).select('+xmlFirmado number claveAcceso');

    if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });
    if (!retention.xmlFirmado) {
      return res.status(400).json({ message: 'La retención no tiene XML generado' });
    }
    const filename = `${retention.claveAcceso || retention.number}.xml`;
    const buffer = Buffer.from(retention.xmlFirmado, 'utf-8');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) { next(error); }
};