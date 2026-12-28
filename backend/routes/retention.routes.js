const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Retention = require('../models/Retention');
const Sequence = require('../models/Sequence');
const Contact = require('../models/Contact');
const Invoice = require('../models/Invoice');
const { normalizeEndDate } = require('../utils/query');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [retention] ${msg}`);
};
const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limit ──────────────────────────────────────
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Demasiadas creaciones de retenciones. Espera 1 hora.', code: 'RATE_LIMIT_CREATE' },
});

// ─── Middlewares base ────────────────────────────────
router.use(protect);
router.use(requireCompany);

const validateId = (paramName = 'id') => (req, res, next) => {
  if (!mongoose.Types.ObjectId.isValid(req.params[paramName])) {
    return res.status(400).json({
      message: `El ID "${req.params[paramName]}" no es válido`,
      code: 'INVALID_ID',
    });
  }
  next();
};

const audit = (action) => (req, res, next) => {
  log('info', `[${shortId(req.company._id)}] ${action} por ${req.user.email}`);
  next();
};

// ─── Códigos SRI válidos ────────────────────────────
// Alineado con el modelo Retention.js
const CODIGOS_RENTA = [
  '303', '304', '305', '306', '307', '308', '309', '310', '311', '312',
  '313', '314', '315', '316', '317', '318', '319', '320', '321', '322',
  '323', '324', '325', '326', '327', '328', '329', '330', '331', '332',
  '333', '334', '335', '336', '337', '338', '339', '340', '341', '342',
];

const CODIGOS_IVA = ['1', '2', '3'];
const PORCENTAJES_IVA = [30, 70, 100];

// Mapeo de código IVA ↔ porcentaje esperado
const IVA_CODE_TO_PCT = { '1': 30, '2': 70, '3': 100 };

// Tipos de sustento SRI (para `sustento.codigo`)
const TIPO_SUSTENTO = {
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

// ─── Schemas Joi ────────────────────────────────────
// 🔧 FIX 6 + 7 + 8: validación completa de códigos SRI
const rentRetentionSchema = Joi.object({
  codigo: Joi.string().valid(...CODIGOS_RENTA).required().messages({
    'any.only': `Código de renta inválido. Debe ser uno de: ${CODIGOS_RENTA.slice(0, 10).join(', ')}...`,
  }),
  baseImponible: Joi.number().min(0).required(),
  porcentaje: Joi.number().min(0).max(100).required(),
  valor: Joi.number().min(0).required(),
}).custom((line, helpers) => {
  const expected = Number(((line.baseImponible * line.porcentaje) / 100).toFixed(2));
  if (Math.abs(expected - line.valor) > 0.02) {
    return helpers.error('any.custom', {
      message: `El valor ($${line.valor}) no coincide con base × porcentaje ($${expected})`,
    });
  }
  return line;
});

const ivaRetentionSchema = Joi.object({
  codigo: Joi.string().valid(...CODIGOS_IVA).required().messages({
    'any.only': 'Código de IVA inválido (debe ser 1, 2 o 3)',
  }),
  baseImponible: Joi.number().min(0).required(),
  porcentaje: Joi.number().valid(...PORCENTAJES_IVA).required().messages({
    'any.only': 'El porcentaje de IVA debe ser 30, 70 o 100',
  }),
  valor: Joi.number().min(0).required(),
}).custom((line, helpers) => {
  // Validar coherencia código ↔ porcentaje (regla SRI)
  const expectedPct = IVA_CODE_TO_PCT[line.codigo];
  if (expectedPct !== undefined && Number(line.porcentaje) !== expectedPct) {
    return helpers.error('any.custom', {
      message: `Código ${line.codigo} requiere porcentaje ${expectedPct}%`,
    });
  }
  // Validar base × porcentaje = valor
  const expected = Number(((line.baseImponible * line.porcentaje) / 100).toFixed(2));
  if (Math.abs(expected - line.valor) > 0.02) {
    return helpers.error('any.custom', {
      message: `El valor ($${line.valor}) no coincide con base × porcentaje ($${expected})`,
    });
  }
  return line;
});

// 🔧 FIX 1: aceptar tanto `sustento` (nuevo) como `invoiceRef` (legacy)
const sustentoDocSchema = Joi.object({
  codigo: Joi.string().valid(...Object.keys(TIPO_SUSTENTO)).default('01'),
  numero: Joi.string().min(1).max(20).required(),
  fechaEmision: Joi.date().required(),
  numeroAutorizacion: Joi.string().allow('').max(49).optional(),
  importeTotal: Joi.number().min(0).default(0).optional(),
});

const legacyInvoiceRefSchema = Joi.object({
  number: Joi.string().required(),
  date: Joi.date().required(),
  type: Joi.string().valid(...Object.keys(TIPO_SUSTENTO)).default('01'),
});

const createSchema = Joi.object({
  date: Joi.date().required(),
  contact: Joi.string().required(),
  // Nuevo formato
  sustento: sustentoDocSchema,
  // 🔧 Formato legacy (aceptado por compatibilidad con frontend actual)
  invoiceRef: legacyInvoiceRefSchema,
  // Referencia a factura del sistema (opcional)
  invoice: Joi.string().optional(),
  // Retenciones
  rentRetentions: Joi.array().items(rentRetentionSchema).default([]),
  ivaRetentions: Joi.array().items(ivaRetentionSchema).default([]),
  // Notas
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
  // Número manual (opcional)
  number: Joi.string().pattern(/^\d{3}-\d{3}-\d{9}$/).optional().messages({
    'string.pattern.base': 'El número debe tener formato 001-001-000000001',
  }),
})
  .or('sustento', 'invoiceRef')
  .messages({
    'object.missing': 'Debes proporcionar "sustento" (nuevo) o "invoiceRef" (legacy)',
  })
  .custom((value, helpers) => {
    // Al menos una retención
    const hasRent = (value.rentRetentions?.length || 0) > 0;
    const hasIva = (value.ivaRetentions?.length || 0) > 0;
    if (!hasRent && !hasIva) {
      return helpers.error('any.custom', {
        message: 'Debe agregar al menos una retención (Renta o IVA)',
      });
    }
    return value;
  });

// Update: todos los campos opcionales excepto validaciones
const updateSchema = Joi.object({
  date: Joi.date().optional(),
  contact: Joi.string().optional(),
  sustento: sustentoDocSchema.optional(),
  invoiceRef: legacyInvoiceRefSchema.optional(),
  invoice: Joi.string().allow(null).optional(),
  rentRetentions: Joi.array().items(rentRetentionSchema).optional(),
  ivaRetentions: Joi.array().items(ivaRetentionSchema).optional(),
  notes: Joi.string().allow('').max(2000).optional(),
  internalNotes: Joi.string().allow('').max(2000).optional(),
}).min(1);

// ─── Helpers ────────────────────────────────────────
const parseLimit = (raw, def, max = 200) => {
  const n = parseInt(raw);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
};

// 🔧 FIX 1: normalizar `invoiceRef` (legacy) → `sustento` (nuevo)
const normalizeSustento = (value) => {
  if (value.sustento) {
    return {
      codigo: value.sustento.codigo || '01',
      numero: value.sustento.numero.trim(),
      fechaEmision: new Date(value.sustento.fechaEmision),
      numeroAutorizacion: value.sustento.numeroAutorizacion || undefined,
      importeTotal: Number(value.sustento.importeTotal) || 0,
    };
  }
  // Legacy: invoiceRef
  if (value.invoiceRef) {
    return {
      codigo: value.invoiceRef.type || '01',
      numero: value.invoiceRef.number.trim(),
      fechaEmision: new Date(value.invoiceRef.date),
      numeroAutorizacion: undefined,
      importeTotal: 0,
    };
  }
  return null;
};

// 🔧 FIX 14: validar contacto + taxId
const validateContact = async (contactId, companyId) => {
  if (!mongoose.Types.ObjectId.isValid(contactId)) {
    throw new Error('ID de contacto inválido');
  }
  const contact = await Contact.findOne({
    _id: contactId,
    company: companyId,
    deletedAt: null,
  });
  if (!contact) throw new Error('Contacto no encontrado');
  if (contact.active === false) throw new Error('El contacto está desactivado');
  if (!contact.taxId || !contact.taxId.trim()) {
    throw new Error('El contacto no tiene RUC/Cédula registrado (obligatorio para retenciones)');
  }
  if (!contact.name || !contact.name.trim()) {
    throw new Error('El contacto no tiene nombre/razón social');
  }
  return contact;
};

// 🔧 FIX 17: si viene `invoice`, cargarlo y vincular
const loadInvoice = async (invoiceId, companyId) => {
  if (!invoiceId) return null;
  if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
    throw new Error('ID de factura inválido');
  }
  const invoice = await Invoice.findOne({
    _id: invoiceId,
    company: companyId,
    deletedAt: null,
  });
  if (!invoice) throw new Error('Factura referenciada no encontrada');
  return invoice;
};

// Calcular totalRetenido (porque el modelo lo requiere antes del pre-save)
const computeTotalRetenido = (rentRetentions = [], ivaRetentions = []) => {
  const totalRent = rentRetentions.reduce((s, r) => s + (Number(r.valor) || 0), 0);
  const totalIva = ivaRetentions.reduce((s, r) => s + (Number(r.valor) || 0), 0);
  return Number((totalRent + totalIva).toFixed(2));
};

// ═══════════════════════════════════════════════════
// GET /validate-codes — Códigos SRI válidos (para frontend)
// ═══════════════════════════════════════════════════
// 🔧 FIX 25: endpoint auxiliar
router.get('/validate-codes', (req, res) => {
  res.json({
    rentCodes: CODIGOS_RENTA,
    ivaCodes: CODIGOS_IVA,
    ivaPorcentajes: PORCENTAJES_IVA,
    ivaCodeToPct: IVA_CODE_TO_PCT,
    tipoSustento: TIPO_SUSTENTO,
  });
});

// ═══════════════════════════════════════════════════
// GET /sustento-types — Tipos de sustento SRI
// ═══════════════════════════════════════════════════
router.get('/sustento-types', (req, res) => {
  res.json(TIPO_SUSTENTO);
});

// ═══════════════════════════════════════════════════
// GET / — Listar con filtros
// ═══════════════════════════════════════════════════
router.get('/', async (req, res, next) => {
  try {
    const {
      sriStatus, contact, from, to, includeDeleted,
      page = 1, limit = 20,
    } = req.query;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = parseLimit(limit, 20, 100);

    const filter = { company: req.company._id };
    // 🔧 FIX 10: excluir eliminadas por defecto
    if (includeDeleted !== 'true') filter.deletedAt = null;
    if (sriStatus) filter.sriStatus = sriStatus;
    if (contact && mongoose.Types.ObjectId.isValid(contact)) {
      filter.contact = contact;
    }
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = normalizeEndDate(to);
    }

    const [data, total] = await Promise.all([
      Retention.find(filter)
        .populate('contact', 'name tradeName taxId taxType')
        .populate('invoice', 'number date total')
        .sort({ date: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Retention.countDocuments(filter),
    ]);

    res.json({
      data,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// HEAD /:id — Verificar existencia (sin body)
// ═══════════════════════════════════════════════════
// 🔧 FIX 24: nuevo endpoint
router.head('/:id', validateId(), async (req, res, next) => {
  try {
    const exists = await Retention.exists({
      _id: req.params.id,
      company: req.company._id,
      deletedAt: null,
    });
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.status(exists ? 200 : 404).end();
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// GET /:id — Obtener una retención
// ═══════════════════════════════════════════════════
router.get('/:id', validateId(), async (req, res, next) => {
  try {
    const r = await Retention.findOne({
      _id: req.params.id,
      company: req.company._id,
    })
      .populate('contact')
      .populate('invoice', 'number date total sriStatus');

    if (!r) return res.status(404).json({ message: 'Retención no encontrada' });
    res.json(r);
  } catch (error) { next(error); }
});

// ═══════════════════════════════════════════════════
// POST / — Crear retención
// ═══════════════════════════════════════════════════
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  createLimiter,
  audit('Crear retención'),
  async (req, res, next) => {
    try {
      // 🔧 FIX 18: Joi valida con whitelist (no permite sriStatus, claveAcceso, etc.)
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // 🔧 FIX 1: normalizar sustento
      const sustento = normalizeSustento(value);
      if (!sustento) {
        return res.status(400).json({
          message: 'Debes proporcionar "sustento" o "invoiceRef"',
          code: 'MISSING_SUSTENTO',
        });
      }

      // Validar fecha del sustento coherente con la retención
      if (sustento.fechaEmision > new Date(value.date)) {
        return res.status(400).json({
          message: 'La fecha del sustento no puede ser posterior a la fecha de la retención',
          code: 'INVALID_DATES',
        });
      }

      // 🔧 FIX 14: validar contacto
      let contact;
      try {
        contact = await validateContact(value.contact, req.company._id);
      } catch (cErr) {
        return res.status(400).json({ message: cErr.message, code: 'CONTACT_ERROR' });
      }

      // 🔧 FIX 17: si viene `invoice`, validar y vincular
      let invoice = null;
      if (value.invoice) {
        try {
          invoice = await loadInvoice(value.invoice, req.company._id);
          // Auto-completar sustento desde la factura si faltan campos
          if (!sustento.numeroAutorizacion && invoice.numeroAutorizacion) {
            sustento.numeroAutorizacion = invoice.numeroAutorizacion;
          }
          if (!sustento.importeTotal && invoice.total) {
            sustento.importeTotal = invoice.total;
          }
        } catch (iErr) {
          return res.status(400).json({ message: iErr.message, code: 'INVOICE_ERROR' });
        }
      }

      // Secuencial
      let number;
      if (value.number) {
        // Validar duplicado
        const dup = await Retention.findOne({
          company: req.company._id,
          number: value.number,
        });
        if (dup) {
          return res.status(400).json({
            message: `Ya existe una retención con el número ${value.number}`,
            code: 'DUPLICATE_NUMBER',
          });
        }
        number = value.number;
      } else {
        // 🔧 FIX 2 + 3: usar Sequence.nextFor() + format()
        const seq = await Sequence.nextFor(req.company, 'RETENCION');
        number = seq.format();
      }

      // 🔧 FIX 9: pre-calcular totalRetenido (el modelo lo requiere antes del pre-save)
      const totalRetenido = computeTotalRetenido(
        value.rentRetentions,
        value.ivaRetentions
      );

      // Snapshots
      const supplierSnapshot = {
        name: contact.name,
        tradeName: contact.tradeName,
        taxId: contact.taxId,
        taxType: contact.taxType,
        email: contact.email,
        address: contact.address,
        isRimpe: contact.isRimpe,
        rimpeType: contact.rimpeType,
      };

      const companySnapshot = {
        ruc: req.company.ruc,
        razonSocial: req.company.razonSocial,
        nombreComercial: req.company.nombreComercial,
        dirMatriz: req.company.dirMatriz,
        establecimiento: req.company.establecimiento,
        puntoEmision: req.company.puntoEmision,
        obligadoContabilidad: req.company.obligadoContabilidad,
        agenteRetencion: req.company.agenteRetencion,
        regimen: req.company.regimen,
      };

      // 🔧 FIX 18: whitelist explícita (nunca spread de req.body)
      const retention = await Retention.create({
        company: req.company._id,
        number,
        sequence: value.number ? undefined : parseInt(number.split('-')[2], 10),
        date: value.date,
        contact: contact._id,
        supplierSnapshot,
        companySnapshot,
        invoice: invoice?._id,
        sustento,
        rentRetentions: value.rentRetentions || [],
        ivaRetentions: value.ivaRetentions || [],
        totalRetenido, // 🔧 FIX 9: pasado explícitamente
        notes: value.notes,
        internalNotes: value.internalNotes,
        sriStatus: 'pending',
        createdBy: req.user._id,
      });

      const populated = await Retention.findById(retention._id)
        .populate('contact', 'name tradeName taxId taxType')
        .populate('invoice', 'number date total');

      log(
        'info',
        `Retención creada: ${number} · $${totalRetenido} · ${value.rentRetentions.length + value.ivaRetentions.length} líneas`
      );
      res.status(201).json(populated);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe una retención con ese número' });
      }
      if (
        error.message?.includes('no puede') ||
        error.message?.includes('no coincide') ||
        error.message?.includes('no es válido') ||
        error.message?.includes('inválido')
      ) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// PUT /:id — Actualizar retención (solo pending/returned/error)
// ═══════════════════════════════════════════════════
// 🔧 FIX 15: nuevo endpoint
router.put(
  '/:id',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Actualizar retención'),
  async (req, res, next) => {
    try {
      const retention = await Retention.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

      // Solo se puede editar si no está en vuelo ni autorizada
      if (retention.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede editar una retención autorizada por el SRI',
          code: 'RENT_AUTHORIZED',
        });
      }
      if (retention.sriStatus === 'sent') {
        return res.status(400).json({
          message: 'No se puede editar una retención enviada al SRI. Espera la respuesta.',
          code: 'RENT_SENT',
        });
      }
      if (retention.sriStatus === 'cancelled') {
        return res.status(400).json({
          message: 'No se puede editar una retención anulada',
          code: 'RENT_CANCELLED',
        });
      }

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Validar contacto si cambia
      let newContact = null;
      if (value.contact && value.contact !== retention.contact.toString()) {
        try {
          newContact = await validateContact(value.contact, req.company._id);
        } catch (cErr) {
          return res.status(400).json({ message: cErr.message, code: 'CONTACT_ERROR' });
        }
      }

      // Si vienen rentRetentions/ivaRetentions, recalcular totalRetenido
      const newRent = value.rentRetentions !== undefined ? value.rentRetentions : retention.rentRetentions;
      const newIva = value.ivaRetentions !== undefined ? value.ivaRetentions : retention.ivaRetentions;
      if (!newRent.length && !newIva.length) {
        return res.status(400).json({
          message: 'Debe tener al menos una retención (Renta o IVA)',
          code: 'EMPTY_RETENTIONS',
        });
      }

      // Normalizar sustento si viene
      if (value.sustento || value.invoiceRef) {
        const newSustento = normalizeSustento(value);
        if (newSustento.fechaEmision > new Date(value.date || retention.date)) {
          return res.status(400).json({
            message: 'La fecha del sustento no puede ser posterior a la fecha de la retención',
            code: 'INVALID_DATES',
          });
        }
        retention.sustento = newSustento;
      }

      // Aplicar cambios
      const allowedFields = ['date', 'notes', 'internalNotes'];
      allowedFields.forEach((f) => {
        if (value[f] !== undefined) retention[f] = value[f];
      });

      if (newContact) {
        retention.contact = newContact._id;
        retention.supplierSnapshot = {
          name: newContact.name,
          tradeName: newContact.tradeName,
          taxId: newContact.taxId,
          taxType: newContact.taxType,
          email: newContact.email,
          address: newContact.address,
          isRimpe: newContact.isRimpe,
          rimpeType: newContact.rimpeType,
        };
      }

      if (value.rentRetentions !== undefined) retention.rentRetentions = value.rentRetentions;
      if (value.ivaRetentions !== undefined) retention.ivaRetentions = value.ivaRetentions;

      // Si viene invoice reference
      if (value.invoice) {
        try {
          const inv = await loadInvoice(value.invoice, req.company._id);
          retention.invoice = inv._id;
        } catch (iErr) {
          return res.status(400).json({ message: iErr.message, code: 'INVOICE_ERROR' });
        }
      } else if (value.invoice === null) {
        retention.invoice = undefined;
      }

      // Recalcular totalRetenido (porque es required en pre-save)
      retention.totalRetenido = computeTotalRetenido(retention.rentRetentions, retention.ivaRetentions);
      retention.updatedBy = req.user._id;
      await retention.save();

      const populated = await Retention.findById(retention._id)
        .populate('contact', 'name tradeName taxId taxType')
        .populate('invoice', 'number date total');

      log('info', `Retención actualizada: ${retention.number}`);
      res.json(populated);
    } catch (error) {
      if (error.message?.includes('no coincide') || error.message?.includes('no puede')) {
        return res.status(400).json({ message: error.message });
      }
      next(error);
    }
  }
);

// ═══════════════════════════════════════════════════
// POST /:id/cancel — Anular (soft delete + estado cancelled)
// ═══════════════════════════════════════════════════
// 🔧 FIX 16: nuevo endpoint
router.post(
  '/:id/cancel',
  validateId(),
  requireCompanyRole('admin', 'accountant'),
  audit('Anular retención'),
  async (req, res, next) => {
    try {
      const retention = await Retention.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

      if (retention.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede anular una retención autorizada por el SRI',
          code: 'RENT_AUTHORIZED',
        });
      }
      if (retention.sriStatus === 'sent') {
        return res.status(400).json({
          message: 'No se puede anular una retención enviada al SRI. Espera la respuesta.',
          code: 'RENT_SENT',
        });
      }

      retention.sriStatus = 'cancelled';
      retention.deletedAt = new Date();
      retention.deletedBy = req.user._id;
      retention.updatedBy = req.user._id;
      await retention.save();

      log('warn', `Retención anulada: ${retention.number}`);
      res.json({
        message: 'Retención anulada',
        retentionId: retention._id,
      });
    } catch (error) { next(error); }
  }
);

// ═══════════════════════════════════════════════════
// DELETE /:id — Eliminar (soft delete, solo no autorizadas)
// ═══════════════════════════════════════════════════
// 🔧 FIX 12 + 13: soft delete + validar estado SRI
router.delete(
  '/:id',
  validateId(),
  requireCompanyRole('admin'),
  audit('Eliminar retención'),
  async (req, res, next) => {
    try {
      const retention = await Retention.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      });
      if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

      // 🔧 FIX 13: no eliminar autorizadas ni en vuelo
      if (retention.sriStatus === 'authorized') {
        return res.status(400).json({
          message: 'No se puede eliminar una retención autorizada por el SRI',
          code: 'RENT_AUTHORIZED',
        });
      }
      if (retention.sriStatus === 'sent') {
        return res.status(400).json({
          message: 'No se puede eliminar una retención enviada al SRI. Espera la respuesta.',
          code: 'RENT_SENT',
        });
      }

      // 🔧 FIX 12: soft delete
      retention.deletedAt = new Date();
      retention.deletedBy = req.user._id;
      retention.sriStatus = 'cancelled';
      retention.updatedBy = req.user._id;
      await retention.save();

      log('warn', `Retención eliminada (soft): ${retention.number}`);
      res.json({ message: 'Retención eliminada correctamente' });
    } catch (error) { next(error); }
  }
);

module.exports = router;