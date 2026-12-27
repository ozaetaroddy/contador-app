const mongoose = require('mongoose');
const Joi = require('joi');
const {
  createSriClient,
  emitirGuiaRemision,
  describeSriEmissionError,
  secuencialFromNumber,
} = require('../services/sri.service');
const { generateRemissionGuideRide } = require('../services/remission-guide-ride.service');
const RemissionGuide = require('../models/RemissionGuide');
const Company = require('../models/Company');
const Contact = require('../models/Contact');
const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');
const { parseDateRange } = require('../utils/query');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [remission-guide] ${msg}`);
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
const AUTORIZACION_REGEX = /^[0-9]{10,49}$/;

// Si 'sent' lleva más de N minutos, permitir reintento (mismo criterio que NC/ND)
const STALE_SENT_MINUTES = 10;
const isStaleSent = (guide) => {
  if (guide.sriStatus !== 'sent') return false;
  const sentAt = guide.sentToSRIAt ? new Date(guide.sentToSRIAt) : null;
  if (!sentAt) return true;
  return Date.now() - sentAt.getTime() > STALE_SENT_MINUTES * 60 * 1000;
};

const MOTIVO_CODES = ['01', '02', '03', '04', '05', '06', '07', '08'];
const TIPO_ID_TRANSPORTISTA = ['04', '05', '06', '07', '08'];

// ─── Esquemas de validación ─────────────────────────
const itemSchema = Joi.object({
  product: Joi.string().allow(null, '').optional(),
  productCode: Joi.string().allow('').max(50).optional(),
  description: Joi.string().min(1).max(300).required(),
  unit: Joi.string().allow('').max(20).optional(),
  quantity: Joi.number().min(0.0001).required(),
  unitPrice: Joi.number().min(0).default(0),
  weight: Joi.number().min(0).default(0),
  lotNumber: Joi.string().allow('').max(50).optional(),
  expiryDate: Joi.date().allow(null).optional(),
  total: Joi.number().optional(), // ignorado: el modelo recalcula
});

const transportistaSchema = Joi.object({
  tipoIdentificacion: Joi.string().valid(...TIPO_ID_TRANSPORTISTA).optional(),
  ruc: Joi.string().allow('').max(20).optional(),
  razonSocial: Joi.string().allow('').max(300).optional(),
  nombreComercial: Joi.string().allow('').max(300).optional(),
  direccion: Joi.string().allow('').max(500).optional(),
  email: Joi.string().allow('').max(200).optional(),
  telefono: Joi.string().allow('').max(30).optional(),
  placa: Joi.string().allow('').max(10).optional(),
});

const vehiculoSchema = Joi.object({
  placa: Joi.string().allow('').max(10).optional(),
  marca: Joi.string().allow('').max(100).optional(),
  modelo: Joi.string().allow('').max(100).optional(),
  anio: Joi.number().integer().min(1900).max(2100).optional(),
  color: Joi.string().allow('').max(50).optional(),
  tipo: Joi.string().allow('').max(50).optional(),
  numeroContenedor: Joi.string().allow('').max(30).optional(),
});

const provinciaSchema = Joi.string().allow('').max(2).optional().messages({
  'string.max': 'La provincia debe ser un código de 2 dígitos (ej. 17 para Pichincha).',
});

const puntoPartidaSchema = Joi.object({
  direccion: Joi.string().min(1).max(500).required(),
  establecimiento: Joi.string().allow('').max(200).optional(),
  provincia: provinciaSchema,
  canton: Joi.string().allow('').max(100).optional(),
});

const puntoLlegadaSchema = Joi.object({
  direccion: Joi.string().min(1).max(500).required(),
  establecimiento: Joi.string().allow('').max(200).optional(),
  provincia: provinciaSchema,
  canton: Joi.string().allow('').max(100).optional(),
  contacto: Joi.string().allow('').max(200).optional(),
  telefono: Joi.string().allow('').max(30).optional(),
});

const rutaSchema = Joi.object({
  puntoPartida: puntoPartidaSchema.required(),
  puntoLlegada: puntoLlegadaSchema.required(),
});

const documentoAduaneroSchema = Joi.object({
  tipo: Joi.string().allow('').max(30).optional(),
  numero: Joi.string().allow('').max(50).optional(),
  fecha: Joi.date().allow(null).optional(),
  regimen: Joi.string().allow('').max(20).optional(),
});

const invoiceRefSchema = Joi.object({
  invoice: Joi.string().allow(null, '').optional(),
  number: Joi.string().allow('').max(20).optional(),
  date: Joi.date().allow(null).optional(),
  numeroAutorizacion: Joi.string().allow('').max(49).optional(),
});

const createSchema = Joi.object({
  date: Joi.date().optional(),
  contact: Joi.string().required(),
  motivoTraslado: Joi.string().valid(...MOTIVO_CODES).default('01'),
  motivoTrasladoDescripcion: Joi.string().allow('').max(300).optional(),
  fechaInicioTransporte: Joi.date().required(),
  fechaFinTransporte: Joi.date().required(),
  transportistaPropio: Joi.boolean().optional(),
  transportista: transportistaSchema.optional(),
  vehiculo: vehiculoSchema.optional(),
  ruta: rutaSchema.required(),
  items: Joi.array().items(itemSchema).min(1).max(500).required(),
  invoice: Joi.string().allow(null, '').optional(),
  invoiceRef: invoiceRefSchema.allow(null).optional(),
  documentoAduanero: documentoAduaneroSchema.allow(null).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
});

const updateSchema = Joi.object({
  date: Joi.date().optional(),
  contact: Joi.string().optional(),
  motivoTraslado: Joi.string().valid(...MOTIVO_CODES).optional(),
  motivoTrasladoDescripcion: Joi.string().allow('').max(300).optional(),
  fechaInicioTransporte: Joi.date().optional(),
  fechaFinTransporte: Joi.date().optional(),
  transportistaPropio: Joi.boolean().optional(),
  transportista: transportistaSchema.optional(),
  vehiculo: vehiculoSchema.optional(),
  ruta: rutaSchema.optional(),
  items: Joi.array().items(itemSchema).min(1).max(500).optional(),
  invoice: Joi.string().allow(null, '').optional(),
  invoiceRef: invoiceRefSchema.allow(null).optional(),
  documentoAduanero: documentoAduaneroSchema.allow(null).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
}).min(1);

// ─── Helpers de negocio ─────────────────────────────
const mapItems = (items) =>
  items.map((it) => ({
    product:
      it.product && mongoose.Types.ObjectId.isValid(it.product)
        ? it.product
        : undefined,
    productCode: it.productCode || '',
    description: it.description,
    unit: it.unit || 'Unidad',
    quantity: it.quantity,
    unitPrice: it.unitPrice || 0,
    weight: it.weight || 0,
    lotNumber: it.lotNumber || undefined,
    expiryDate: it.expiryDate || undefined,
  }));

const snapshotCompany = (company) => ({
  ruc: company.ruc,
  razonSocial: company.razonSocial,
  nombreComercial: company.nombreComercial,
  dirMatriz: company.dirMatriz,
  establecimiento: company.establecimiento,
  puntoEmision: company.puntoEmision,
  obligadoContabilidad: company.obligadoContabilidad,
  regimen: company.regimen,
});

const snapshotBuyer = (contact) => ({
  name: contact.name,
  tradeName: contact.tradeName,
  taxId: contact.taxId,
  taxType: contact.taxType,
  email: contact.email,
  address: contact.address,
  phone: contact.phone,
});

const isInputError = (err) => {
  if (!err) return false;
  if (err.name === 'ValidationError' || err.name === 'CastError') return true;
  const msg = String(err.message || '');
  return [
    'requiere',
    'no puede ser anterior',
    'debe indicar',
    'al menos un ítem',
    'está entre 10 años',
    'inválido',
  ].some((s) => msg.includes(s));
};

const loadContact = async (contactId, companyId, { forUpdate = false } = {}) => {
  if (!mongoose.Types.ObjectId.isValid(contactId)) {
    return { error: 'ID de contacto inválido', status: 400 };
  }
  const contact = await Contact.findOne({
    _id: contactId,
    company: companyId,
    deletedAt: null,
  });
  if (!contact) return { error: 'Contacto no encontrado', status: 404 };
  if (contact.active === false) {
    return { error: 'El contacto está desactivado', status: 400 };
  }
  return { contact };
};

/**
 * Resuelve la referencia al documento de sustento (factura).
 * Acepta `invoice` (ID) o `invoiceRef` (manual o con `invoice`).
 */
const resolveInvoiceRef = async ({ invoiceId, invoiceRef, companyId }) => {
  const rawId = invoiceId || invoiceRef?.invoice || null;

  if (rawId) {
    if (!mongoose.Types.ObjectId.isValid(rawId)) {
      return { error: 'ID de factura inválido', status: 400 };
    }
    const inv = await Invoice.findOne({
      _id: rawId,
      company: companyId,
      deletedAt: null,
    });
    if (!inv) return { error: 'Factura no encontrada', status: 404 };
    if (inv.status === 'cancelled' || inv.sriStatus === 'cancelled') {
      return { error: 'La factura está cancelada, no puede sustentar una guía', status: 400 };
    }
    if (!inv.numeroAutorizacion) {
      log('warn', `Guía sobre factura sin autorización SRI: ${inv.number}`);
    }
    return {
      ref: {
        invoice: inv._id,
        number: inv.number,
        date: inv.date,
        numeroAutorizacion: inv.numeroAutorizacion || undefined,
      },
    };
  }

  if (invoiceRef) {
    const number = String(invoiceRef.number || '').trim();
    const hasAny =
      number ||
      invoiceRef.date ||
      invoiceRef.numeroAutorizacion;
    if (!hasAny) return { ref: null };
    return {
      ref: {
        number: number || undefined,
        date: invoiceRef.date || undefined,
        numeroAutorizacion: invoiceRef.numeroAutorizacion || undefined,
      },
    };
  }

  return { ref: null };
};

/**
 * Normaliza transportista/vehículo. Si el transportista es propio y faltan
 * datos, usa los de la empresa emisora (el SRI exige RUC y razón social).
 */
const normalizeTransport = ({ transportista, vehiculo, transportistaPropio, company }) => {
  const t = { ...(transportista || {}) };
  const v = { ...(vehiculo || {}) };

  if (transportistaPropio) {
    if (!t.tipoIdentificacion) t.tipoIdentificacion = '04';
    if (!t.ruc) t.ruc = company.ruc;
    if (!t.razonSocial) t.razonSocial = company.razonSocial;
  }

  // Placa puede venir en el vehículo o en el transportista
  if (!v.placa && t.placa) v.placa = t.placa;
  if (v.placa) v.placa = String(v.placa).trim().toUpperCase();
  if (t.placa) t.placa = String(t.placa).trim().toUpperCase();

  return { transportista: t, vehiculo: v };
};

const validateGuideBusinessRules = ({
  motivoTraslado,
  motivoTrasladoDescripcion,
  documentoAduanero,
  transportistaPropio,
  transportista,
  vehiculo,
  fechaInicioTransporte,
  fechaFinTransporte,
  ruta,
}) => {
  if (
    fechaInicioTransporte &&
    fechaFinTransporte &&
    new Date(fechaFinTransporte) < new Date(fechaInicioTransporte)
  ) {
    return 'La fecha de fin del traslado no puede ser anterior a la fecha de inicio';
  }
  if (motivoTraslado === '08' && !String(motivoTrasladoDescripcion || '').trim()) {
    return 'El motivo de traslado "Otros" requiere una descripción';
  }
  if (
    motivoTraslado === '04' &&
    (!documentoAduanero || !String(documentoAduanero.numero || '').trim())
  ) {
    return 'El traslado por importación/exportación requiere documento aduanero';
  }
  if (!transportistaPropio) {
    if (!String(transportista?.ruc || '').trim()) {
      return 'El transportista externo requiere RUC';
    }
    if (!String(transportista?.razonSocial || '').trim()) {
      return 'El transportista externo requiere razón social';
    }
  }
  if (!transportistaPropio && !vehiculo?.placa && !transportista?.placa) {
    return 'El vehículo requiere placa';
  }
  if (!ruta?.puntoPartida?.direccion) {
    return 'Debe indicar la dirección de partida';
  }
  if (!ruta?.puntoLlegada?.direccion) {
    return 'Debe indicar la dirección de llegada';
  }
  return null;
};

// ─── POST / — Crear guía de remisión ────────────────
exports.create = async (req, res, next) => {
  try {
    const { error, value } = createSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    const contactCheck = await loadContact(value.contact, req.company._id);
    if (contactCheck.error) {
      return res.status(contactCheck.status).json({ message: contactCheck.error });
    }
    const contact = contactCheck.contact;

    const transportistaPropio = value.transportistaPropio === true;
    const { transportista, vehiculo } = normalizeTransport({
      transportista: value.transportista,
      vehiculo: value.vehiculo,
      transportistaPropio,
      company: req.company,
    });

    const businessError = validateGuideBusinessRules({
      motivoTraslado: value.motivoTraslado,
      motivoTrasladoDescripcion: value.motivoTrasladoDescripcion,
      documentoAduanero: value.documentoAduanero,
      transportistaPropio,
      transportista,
      vehiculo,
      fechaInicioTransporte: value.fechaInicioTransporte,
      fechaFinTransporte: value.fechaFinTransporte,
      ruta: value.ruta,
    });
    if (businessError) {
      return res.status(400).json({ message: businessError });
    }

    const invoiceResolved = await resolveInvoiceRef({
      invoiceId: value.invoice,
      invoiceRef: value.invoiceRef,
      companyId: req.company._id,
    });
    if (invoiceResolved.error) {
      return res.status(invoiceResolved.status).json({ message: invoiceResolved.error });
    }

    const seq = await Sequence.nextFor(req.company, 'GUIA_REMISION', {
      userId: req.user._id,
    });
    const number = seq.format();

    const guide = await RemissionGuide.create({
      company: req.company._id,
      number,
      sequence: seq.value,
      date: value.date ? new Date(value.date) : new Date(),
      contact: contact._id,
      buyerSnapshot: snapshotBuyer(contact),
      companySnapshot: snapshotCompany(req.company),
      motivoTraslado: value.motivoTraslado,
      motivoTrasladoDescripcion: value.motivoTrasladoDescripcion || '',
      fechaInicioTransporte: value.fechaInicioTransporte,
      fechaFinTransporte: value.fechaFinTransporte,
      transportistaPropio,
      transportista,
      vehiculo,
      ruta: value.ruta,
      items: mapItems(value.items),
      invoiceRef: invoiceResolved.ref,
      documentoAduanero: value.documentoAduanero || undefined,
      notes: value.notes || '',
      internalNotes: value.internalNotes || '',
      sriStatus: 'pending',
      createdBy: req.user._id,
    });

    if (invoiceResolved.ref?.invoice) {
      await Invoice.updateOne(
        { _id: invoiceResolved.ref.invoice, company: req.company._id },
        { $addToSet: { remissionGuides: guide._id } }
      ).catch((linkErr) => {
        log('warn', `No se pudo enlazar guía ${number} a la factura: ${linkErr.message}`);
      });
    }

    const populated = await RemissionGuide.findById(guide._id)
      .populate('contact', 'name tradeName taxId taxType')
      .populate('invoiceRef.invoice', 'number total date');

    log(
      'info',
      `[${shortId(guide._id)}] Guía de remisión creada: ${number} · motivo=${guide.motivoTraslado} · ${guide.items.length} ítems`
    );
    res.status(201).json(populated);
  } catch (error) {
    if (isInputError(error)) {
      return res.status(400).json({ message: error.message });
    }
    log('error', `Error creando guía de remisión: ${error.message}`);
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

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
    const showDeleted =
      includeDeleted === true || includeDeleted === 'true' || includeDeleted === '1';

    const listOptions = {
      from,
      to,
      contact,
      sriStatus,
      invoice,
      includeDeleted: showDeleted,
      page: pageNum,
      limit: limitNum,
    };
    const data = await RemissionGuide.listForCompany(req.company._id, listOptions);
    const total = await RemissionGuide.countDocuments(
      RemissionGuide.buildListFilter(req.company._id, listOptions)
    );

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
    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    })
      .populate('contact')
      .populate('invoiceRef.invoice');
    if (!guide) return res.status(404).json({ message: 'Guía de remisión no encontrada' });
    res.json(guide);
  } catch (error) {
    next(error);
  }
};

// ─── PUT /:id — Actualizar guía no emitida ──────────
exports.update = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }

    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!guide) return res.status(404).json({ message: 'Guía de remisión no encontrada' });

    if (guide.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede editar una guía de remisión autorizada',
        code: 'REMISSION_GUIDE_AUTHORIZED',
      });
    }
    if (guide.sriStatus === 'sent') {
      return res.status(400).json({
        message: 'No se puede editar una guía de remisión enviada al SRI',
        code: 'REMISSION_GUIDE_SENT',
      });
    }
    if (guide.sriStatus === 'cancelled') {
      return res.status(400).json({
        message: 'No se puede editar una guía de remisión cancelada',
        code: 'REMISSION_GUIDE_CANCELLED',
      });
    }

    const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: error.details.map((d) => d.message).join(' | '),
      });
    }

    // Contacto
    if (value.contact !== undefined) {
      const contactCheck = await loadContact(value.contact, req.company._id, {
        forUpdate: true,
      });
      if (contactCheck.error) {
        return res.status(contactCheck.status).json({ message: contactCheck.error });
      }
      guide.contact = contactCheck.contact._id;
      guide.buyerSnapshot = snapshotBuyer(contactCheck.contact);
    }

    // Fechas / motivo / documento aduanero (validación combinada)
    const nextMotivo =
      value.motivoTraslado !== undefined ? value.motivoTraslado : guide.motivoTraslado;
    const nextDescripcion =
      value.motivoTrasladoDescripcion !== undefined
        ? value.motivoTrasladoDescripcion
        : guide.motivoTrasladoDescripcion;
    const nextDoc =
      value.documentoAduanero !== undefined
        ? value.documentoAduanero || undefined
        : guide.documentoAduanero;
    const nextInicio =
      value.fechaInicioTransporte !== undefined
        ? value.fechaInicioTransporte
        : guide.fechaInicioTransporte;
    const nextFin =
      value.fechaFinTransporte !== undefined
        ? value.fechaFinTransporte
        : guide.fechaFinTransporte;

    const nextPropio =
      value.transportistaPropio !== undefined
        ? value.transportistaPropio
        : guide.transportistaPropio;
    const normalized = normalizeTransport({
      transportista:
        value.transportista !== undefined
          ? value.transportista
          : guide.transportista
            ? guide.transportista.toObject()
            : {},
      vehiculo:
        value.vehiculo !== undefined
          ? value.vehiculo
          : guide.vehiculo
            ? guide.vehiculo.toObject()
            : {},
      transportistaPropio: nextPropio,
      company: req.company,
    });
    const nextRuta = value.ruta !== undefined ? value.ruta : guide.ruta;

    const businessError = validateGuideBusinessRules({
      motivoTraslado: nextMotivo,
      motivoTrasladoDescripcion: nextDescripcion,
      documentoAduanero: nextDoc,
      transportistaPropio: nextPropio,
      transportista: normalized.transportista,
      vehiculo: normalized.vehiculo,
      fechaInicioTransporte: nextInicio,
      fechaFinTransporte: nextFin,
      ruta: nextRuta,
    });
    if (businessError) {
      return res.status(400).json({ message: businessError });
    }

    // Referencia a factura. Los enlaces en Invoice se actualizan DESPUÉS de
    // guardar la guía para no dejar inconsistencias si la validación falla.
    let invoiceLinkUpdate = null;
    if (value.invoice !== undefined || value.invoiceRef !== undefined) {
      const previousInvoiceId = guide.invoiceRef?.invoice
        ? String(guide.invoiceRef.invoice)
        : null;
      let resolvedRef = null;

      if (!(value.invoiceRef === null && !value.invoice)) {
        const invoiceResolved = await resolveInvoiceRef({
          invoiceId: value.invoice,
          invoiceRef: value.invoiceRef,
          companyId: req.company._id,
        });
        if (invoiceResolved.error) {
          return res.status(invoiceResolved.status).json({ message: invoiceResolved.error });
        }
        resolvedRef = invoiceResolved.ref;
      }

      guide.invoiceRef = resolvedRef || undefined;
      invoiceLinkUpdate = {
        previousInvoiceId,
        nextInvoiceId: resolvedRef?.invoice ? String(resolvedRef.invoice) : null,
      };
    }

    if (value.date !== undefined) guide.date = value.date;
    if (value.motivoTraslado !== undefined) guide.motivoTraslado = value.motivoTraslado;
    if (value.motivoTrasladoDescripcion !== undefined) {
      guide.motivoTrasladoDescripcion = value.motivoTrasladoDescripcion;
    }
    if (value.fechaInicioTransporte !== undefined) {
      guide.fechaInicioTransporte = value.fechaInicioTransporte;
    }
    if (value.fechaFinTransporte !== undefined) {
      guide.fechaFinTransporte = value.fechaFinTransporte;
    }
    if (value.transportistaPropio !== undefined) {
      guide.transportistaPropio = value.transportistaPropio;
    }
    guide.transportista = normalized.transportista;
    guide.vehiculo = normalized.vehiculo;
    if (value.ruta !== undefined) guide.ruta = value.ruta;
    if (value.items !== undefined) guide.items = mapItems(value.items);
    if (value.documentoAduanero !== undefined) {
      guide.documentoAduanero = value.documentoAduanero || undefined;
    }
    if (value.notes !== undefined) guide.notes = value.notes;
    if (value.internalNotes !== undefined) guide.internalNotes = value.internalNotes;
    guide.updatedBy = req.user._id;

    try {
      await guide.save();
    } catch (saveErr) {
      if (isInputError(saveErr)) {
        return res.status(400).json({ message: saveErr.message });
      }
      throw saveErr;
    }

    if (invoiceLinkUpdate) {
      const { previousInvoiceId, nextInvoiceId } = invoiceLinkUpdate;
      if (previousInvoiceId && previousInvoiceId !== nextInvoiceId) {
        await Invoice.updateOne(
          { _id: previousInvoiceId, company: req.company._id },
          { $pull: { remissionGuides: guide._id } }
        ).catch((linkErr) => {
          log(
            'warn',
            `No se pudo desenlazar guía ${guide.number} de factura ${previousInvoiceId}: ${linkErr.message}`
          );
        });
      }
      if (nextInvoiceId) {
        await Invoice.updateOne(
          { _id: nextInvoiceId, company: req.company._id },
          { $addToSet: { remissionGuides: guide._id } }
        ).catch((linkErr) => {
          log(
            'warn',
            `No se pudo enlazar guía ${guide.number} a factura ${nextInvoiceId}: ${linkErr.message}`
          );
        });
      }
    }

    const populated = await RemissionGuide.findById(guide._id)
      .populate('contact', 'name tradeName taxId taxType')
      .populate('invoiceRef.invoice', 'number total date');

    log('info', `[${shortId(guide._id)}] Guía de remisión actualizada: ${guide.number}`);
    res.json(populated);
  } catch (error) {
    if (isInputError(error)) {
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

    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).populate('contact', 'name tradeName taxId taxType email address phone');
    if (!guide) return res.status(404).json({ message: 'Guía de remisión no encontrada' });

    const staleSent = isStaleSent(guide);
    if (guide.sriStatus === 'sent' && !staleSent) {
      return res.status(409).json({
        message: `La guía está en proceso (enviada hace ${Math.round((Date.now() - new Date(guide.sentToSRIAt).getTime()) / 60000)} min). Si el proceso falló, reintenta en ${STALE_SENT_MINUTES} min.`,
        sriStatus: guide.sriStatus,
      });
    }

    if (guide.sriStatus === 'cancelled') {
      return res.status(400).json({ message: 'No se puede emitir una guía cancelada' });
    }

    if (!staleSent) {
      const check = guide.canBeSentToSRI();
      if (!check.canSend) {
        return res.status(400).json({ message: check.reason });
      }
    }

    if (!guide.contact) {
      return res.status(400).json({ message: 'La guía no tiene un contacto asociado' });
    }
    const contactObj = guide.contact.toObject ? guide.contact.toObject() : guide.contact;
    const snapshotObj = guide.buyerSnapshot
      ? guide.buyerSnapshot.toObject
        ? guide.buyerSnapshot.toObject()
        : guide.buyerSnapshot
      : {};
    const buyer = { ...contactObj, ...snapshotObj };
    if (!buyer?.taxId) {
      return res.status(400).json({
        message: 'El destinatario no tiene RUC/Cédula registrado',
      });
    }

    const company = await Company.findById(req.company._id).select(
      '+certificado.p12Encrypted +certificado.p12PasswordEncrypted'
    );
    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    // Normalizar datos del transportista/vehículo para el XML
    const normalized = normalizeTransport({
      transportista: guide.transportista ? guide.transportista.toObject() : {},
      vehiculo: guide.vehiculo ? guide.vehiculo.toObject() : {},
      transportistaPropio: guide.transportistaPropio,
      company,
    });
    const transportista = normalized.transportista;
    const vehiculo = normalized.vehiculo;

    const dirPartida = guide.ruta?.puntoPartida?.direccion;
    const dirLlegada = guide.ruta?.puntoLlegada?.direccion || buyer.address;
    const placa = vehiculo.placa || transportista.placa;
    const rucTransportista = transportista.ruc || (guide.transportistaPropio ? company.ruc : '');
    const razonSocialTransportista =
      transportista.razonSocial || (guide.transportistaPropio ? company.razonSocial : '');
    const tipoId = transportista.tipoIdentificacion || '04';

    if (!dirPartida) {
      return res.status(400).json({ message: 'Debe indicar la dirección de partida' });
    }
    if (!dirLlegada) {
      return res.status(400).json({ message: 'Debe indicar la dirección de llegada' });
    }
    if (String(dirPartida).length > 300 || String(dirLlegada).length > 300) {
      return res.status(400).json({
        message: 'Las direcciones de partida y llegada no pueden superar 300 caracteres',
      });
    }
    if (!rucTransportista) {
      return res.status(400).json({ message: 'El transportista requiere RUC o identificación' });
    }
    if (!razonSocialTransportista) {
      return res.status(400).json({ message: 'El transportista requiere razón social' });
    }
    if (!placa) {
      return res.status(400).json({ message: 'El vehículo requiere placa' });
    }
    if (!TIPO_ID_TRANSPORTISTA.includes(String(tipoId))) {
      return res.status(400).json({
        message: `Tipo de identificación del transportista inválido para el SRI: ${tipoId}`,
      });
    }
    if (!guide.motivoTraslado) {
      return res.status(400).json({ message: 'Debe indicar el motivo de traslado' });
    }
    if (
      guide.motivoTraslado === '08' &&
      !String(guide.motivoTrasladoDescripcion || '').trim()
    ) {
      return res.status(400).json({
        message: 'El motivo de traslado "Otros" requiere una descripción',
      });
    }

    const sriClient = createSriClient(company, {
      secuencial: secuencialFromNumber(guide?.number),
    });

    const motivoText =
      guide.motivoTraslado === '08'
        ? guide.motivoTrasladoDescripcion
        : RemissionGuide.MOTIVO_TRASLADO[guide.motivoTraslado] ||
          guide.motivoTrasladoDescripcion ||
          guide.motivoTraslado;

    const invoiceRef = guide.invoiceRef || {};
    const rawInvoiceNumber = invoiceRef.number ? String(invoiceRef.number).trim() : null;
    const rawInvoiceAuth = invoiceRef.numeroAutorizacion
      ? String(invoiceRef.numeroAutorizacion).trim()
      : null;

    if (rawInvoiceNumber && !NUM_DOC_REGEX.test(rawInvoiceNumber)) {
      return res.status(400).json({
        message:
          'El número de la factura de sustento debe tener el formato 000-000-000000000',
      });
    }
    if (rawInvoiceAuth && !AUTORIZACION_REGEX.test(rawInvoiceAuth)) {
      return res.status(400).json({
        message: 'El número de autorización de la factura de sustento no es válido',
      });
    }

    const invoiceNumber = rawInvoiceNumber || null;
    const invoiceAuth = rawInvoiceAuth || null;

    const destinatario = {
      identificacionDestinatario: buyer.taxId,
      razonSocialDestinatario: buyer.name || buyer.tradeName || buyer.taxId,
      dirDestinatario: dirLlegada,
      motivoTraslado: motivoText,
      detalles: guide.items.map((it, i) => ({
        codigoPrincipal: String(it.productCode || `ITEM${i + 1}`).slice(0, 25),
        descripcion: String(it.description).slice(0, 300),
        cantidad: Number(it.quantity),
      })),
    };

    // Ruta descriptiva opcional (si hay establecimientos definidos)
    const rutaPartida = guide.ruta?.puntoPartida?.establecimiento;
    const rutaLlegada = guide.ruta?.puntoLlegada?.establecimiento;
    if (rutaPartida || rutaLlegada) {
      const rutaText = [rutaPartida, rutaLlegada].filter(Boolean).join(' - ').slice(0, 300);
      if (rutaText) destinatario.ruta = rutaText;
    }

    // Documento de sustento (factura) si tiene número con formato válido
    if (invoiceNumber) {
      destinatario.codDocSustento = '01';
      destinatario.numDocSustento = invoiceNumber;
      if (invoiceAuth) destinatario.numAutDocSustento = invoiceAuth;
      const sustentoDate = invoiceRef.date || guide.date;
      if (sustentoDate) destinatario.fechaEmisionDocSustento = formatSRI(sustentoDate);
    }

    const guiaData = {
      dirPartida,
      razonSocialTransportista,
      tipoIdentificacionTransportista: String(tipoId),
      rucTransportista,
      fechaIniTransporte: formatSRI(guide.fechaInicioTransporte),
      fechaFinTransporte: formatSRI(guide.fechaFinTransporte),
      placa,
      destinatarios: [destinatario],
    };

    // Marcar como 'sent' ANTES de llamar al SRI
    guide.sriStatus = 'sent';
    guide.sentToSRIAt = new Date();
    guide.updatedBy = req.user._id;
    await guide.save();
    log('info', `[${shortId(guide._id)}] Enviando ${guide.number} al SRI...`);

    let result;
    try {
      result = await emitirGuiaRemision(sriClient, guiaData);
    } catch (sriErr) {
      log('error', `[${shortId(guide._id)}] Error técnico al emitir ${guide.number}: ${sriErr.message}`);
      const info = describeSriEmissionError(sriErr);
      guide.sriStatus = 'error';
      guide.sriMessages = [
        { codigo: info.code || 'TECH', mensaje: sriErr.message, tipo: 'error' },
      ];
      if (info.claveAcceso) guide.claveAcceso = info.claveAcceso;
      if (info.xmlFirmado) guide.xmlFirmado = info.xmlFirmado;
      guide.updatedBy = req.user._id;
      await guide.save().catch((saveErr) => {
        log('error', `No se pudo guardar estado de error de ${guide.number}: ${saveErr.message}`);
      });
      return res.status(info.status).json({
        message: info.message,
        detail: info.detail,
        code: info.code,
        retryable: info.retryable,
        sriStatus: guide.sriStatus,
      });
    }

    if (result?.estado === 'AUTORIZADO') {
      guide.markAsAuthorized({
        claveAcceso: result.claveAcceso,
        numeroAutorizacion: result.numeroAutorizacion,
        xmlFirmado: result.xmlFirmado,
      });
    } else {
      guide.markAsReturned(
        result?.mensajes || [
          { codigo: result?.estado || 'UNKNOWN', mensaje: 'Sin mensajes del SRI' },
        ]
      );
      if (result?.claveAcceso) guide.claveAcceso = result.claveAcceso;
      if (result?.xmlFirmado) guide.xmlFirmado = result.xmlFirmado;
    }
    guide.updatedBy = req.user._id;
    await guide.save();

    // Enlazar a la factura de sustento si existe (idempotente)
    if (invoiceRef.invoice) {
      await Invoice.updateOne(
        { _id: invoiceRef.invoice, company: req.company._id },
        { $addToSet: { remissionGuides: guide._id } }
      ).catch(() => {});
    }

    // Nota de diseño: la guía de remisión es un documento de traslado de
    // mercadería. Este modelo no registra efectos financieros ni de stock
    // (no hay hook contable/inventario); por eso no se genera asiento ni
    // movimiento de inventario automático al autorizar.
    log(
      'info',
      `[${shortId(guide._id)}] Emisión ${guide.number}: estado=${result?.estado}, clave=${result?.claveAcceso?.slice(0, 10)}...`
    );

    res.json({
      estado: result?.estado || 'ERROR',
      claveAcceso: result?.claveAcceso || null,
      numeroAutorizacion: result?.numeroAutorizacion || null,
      mensajes: result?.mensajes || [],
      sriStatus: guide.sriStatus,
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

    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).select('+xmlFirmado');

    if (!guide) return res.status(404).json({ message: 'Guía no encontrada' });
    if (!guide.xmlFirmado) {
      return res.status(400).json({ message: 'La guía aún no tiene XML generado' });
    }

    const filename = `${guide.claveAcceso || guide.number}.xml`;
    const buffer = Buffer.from(guide.xmlFirmado, 'utf-8');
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
    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    }).select('number sriStatus claveAcceso numeroAutorizacion authorizedAt sriMessages sentToSRIAt');

    if (!guide) return res.status(404).json({ message: 'Guía no encontrada' });

    res.json({
      number: guide.number,
      sriStatus: guide.sriStatus,
      claveAcceso: guide.claveAcceso || null,
      numeroAutorizacion: guide.numeroAutorizacion || null,
      authorizedAt: guide.authorizedAt || null,
      sentToSRIAt: guide.sentToSRIAt || null,
      sriMessages: guide.sriMessages || [],
      isAuthorized: guide.sriStatus === 'authorized',
      canRetry:
        isStaleSent(guide) ||
        guide.sriStatus === 'error' ||
        guide.sriStatus === 'returned',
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

    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!guide) return res.status(404).json({ message: 'Guía no encontrada' });

    if (guide.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede anular una guía de remisión autorizada por el SRI',
        code: 'REMISSION_GUIDE_AUTHORIZED',
      });
    }
    if (guide.sriStatus === 'sent') {
      return res.status(409).json({
        message: 'No se puede anular una guía enviada al SRI. Espera la respuesta.',
        code: 'REMISSION_GUIDE_SENT',
      });
    }

    guide.deletedAt = new Date();
    guide.deletedBy = req.user._id;
    guide.sriStatus = 'cancelled';
    guide.updatedBy = req.user._id;
    await guide.save();

    log(
      'info',
      `[${shortId(guide._id)}] Guía ${guide.number} anulada internamente por ${req.user.email || req.user._id}`
    );
    res.json({
      message: 'Guía de remisión anulada correctamente',
      number: guide.number,
      sriStatus: guide.sriStatus,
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

    const guide = await RemissionGuide.findOne({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    if (!guide) return res.status(404).json({ message: 'Guía no encontrada' });

    if (guide.sriStatus === 'authorized') {
      return res.status(400).json({
        message: 'No se puede eliminar una guía autorizada por el SRI',
        code: 'REMISSION_GUIDE_AUTHORIZED',
      });
    }
    if (guide.sriStatus === 'sent') {
      return res.status(409).json({
        message: 'No se puede eliminar una guía enviada al SRI. Espera la respuesta.',
        code: 'REMISSION_GUIDE_SENT',
      });
    }

    await guide.deleteOne();
    if (guide.invoiceRef?.invoice) {
      await Invoice.updateOne(
        { _id: guide.invoiceRef.invoice, company: req.company._id },
        { $pull: { remissionGuides: guide._id } }
      ).catch(() => {});
    }

    log('info', `[${shortId(guide._id)}] Guía ${guide.number} eliminada físicamente`);
    res.json({ message: 'Guía eliminada' });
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

    const [guide, company] = await Promise.all([
      RemissionGuide.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      })
        .populate('contact', 'name tradeName taxId taxType email address phone')
        .populate('invoiceRef.invoice', 'number date total'),
      Company.findById(req.company._id),
    ]);

    if (!guide) return res.status(404).json({ message: 'Guía no encontrada' });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    let pdf;
    try {
      pdf = await generateRemissionGuideRide(guide, company);
    } catch (pdfErr) {
      log('error', `[${shortId(guide._id)}] Error generando RIDE: ${pdfErr.message}`);
      return res.status(500).json({
        message: 'No se pudo generar el RIDE de la guía de remisión',
        detail: process.env.NODE_ENV !== 'production' ? pdfErr.message : undefined,
      });
    }

    const filename = `RIDE-GR-${guide.number}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    log('info', `[${shortId(guide._id)}] RIDE GR generado: ${guide.number} (${pdf.length} bytes)`);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
};
