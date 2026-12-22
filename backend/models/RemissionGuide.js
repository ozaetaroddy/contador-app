const mongoose = require('mongoose');

// ─── Constantes SRI ──────────────────────────────────
// Códigos oficiales de "Motivo de traslado" del SRI
const MOTIVO_TRASLADO = {
  '01': 'Venta',
  '02': 'Compra',
  '03': 'Traslado entre establecimientos de la misma empresa',
  '04': 'Traslado por importación/exportación',
  '05': 'Devolución',
  '06': 'Traslado por mantenimiento',
  '07': 'Traslado por garantía',
  '08': 'Otros',
};

// Códigos oficiales de "Tipo de identificación del transportista"
const TIPO_ID_TRANSPORTISTA = {
  '04': 'RUC',
  '05': 'Cédula',
  '06': 'Pasaporte',
  '07': 'Consumidor Final',
  '08': 'Identificación del Exterior',
};

const SRI_STATUS = {
  pending: 'pending',
  sent: 'sent',
  authorized: 'authorized',
  returned: 'returned',
  error: 'error',
  cancelled: 'cancelled',
};

// ─── Subdocumentos ───────────────────────────────────
const transportistaSchema = new mongoose.Schema(
  {
    tipoIdentificacion: {
      type: String,
      enum: Object.keys(TIPO_ID_TRANSPORTISTA),
      default: '04',
    },
    ruc: { type: String, trim: true, maxlength: 20 },
    razonSocial: { type: String, trim: true, maxlength: 300 },
    nombreComercial: { type: String, trim: true, maxlength: 300 },
    direccion: { type: String, trim: true, maxlength: 500 },
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    telefono: { type: String, trim: true, maxlength: 30 },
    placa: { type: String, trim: true, uppercase: true, maxlength: 10 }, // ABC-1234
  },
  { _id: false }
);

const vehiculoSchema = new mongoose.Schema(
  {
    placa: { type: String, trim: true, uppercase: true, maxlength: 10 },
    marca: { type: String, trim: true, maxlength: 100 },
    modelo: { type: String, trim: true, maxlength: 100 },
    anio: { type: Number, min: 1900, max: 2100 },
    color: { type: String, trim: true, maxlength: 50 },
    tipo: { type: String, trim: true, maxlength: 50 }, // Camión, Furgoneta, etc.
    numeroContenedor: { type: String, trim: true, maxlength: 30 }, // si aplica
  },
  { _id: false }
);

const rutaSchema = new mongoose.Schema(
  {
    puntoPartida: {
      direccion: { type: String, trim: true, maxlength: 500 },
      establecimiento: { type: String, trim: true, maxlength: 200 },
      provincia: { type: String, trim: true, maxlength: 2 },
      canton: { type: String, trim: true, maxlength: 100 },
    },
    puntoLlegada: {
      direccion: { type: String, trim: true, maxlength: 500 },
      establecimiento: { type: String, trim: true, maxlength: 200 },
      provincia: { type: String, trim: true, maxlength: 2 },
      canton: { type: String, trim: true, maxlength: 100 },
      contacto: { type: String, trim: true, maxlength: 200 },
      telefono: { type: String, trim: true, maxlength: 30 },
    },
  },
  { _id: false }
);

const itemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productCode: { type: String, trim: true, maxlength: 50 },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    unit: { type: String, trim: true, maxlength: 20, default: 'Unidad' },
    quantity: {
      type: Number,
      required: true,
      min: [0.0001, 'La cantidad debe ser mayor a cero'],
    },
    unitPrice: { type: Number, default: 0, min: 0 }, // para valorar la mercadería
    total: { type: Number, default: 0, min: 0 },
    weight: { type: Number, default: 0, min: 0 }, // kg por línea
    lotNumber: { type: String, trim: true, maxlength: 50 }, // si aplica
    expiryDate: { type: Date },                              // si aplica
  },
  { _id: false }
);

const sriMessageSchema = new mongoose.Schema(
  {
    codigo: String,
    mensaje: String,
    informacionAdicional: String,
    tipo: { type: String, enum: ['error', 'warning', 'info'] },
    identificador: String,
  },
  { _id: false }
);

const buyerSnapshotSchema = new mongoose.Schema(
  {
    name: String,
    tradeName: String,
    taxId: String,
    taxType: String,
    email: String,
    address: String,
    phone: String,
  },
  { _id: false }
);

const companySnapshotSchema = new mongoose.Schema(
  {
    ruc: String,
    razonSocial: String,
    nombreComercial: String,
    dirMatriz: String,
    establecimiento: String,
    puntoEmision: String,
    obligadoContabilidad: Boolean,
    regimen: String,
  },
  { _id: false }
);

const invoiceRefSchema = new mongoose.Schema(
  {
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    number: { type: String, trim: true, maxlength: 20 },
    date: { type: Date },
    numeroAutorizacion: { type: String, trim: true, maxlength: 49 },
  },
  { _id: false }
);

// ─── Schema principal ────────────────────────────────
const remissionGuideSchema = new mongoose.Schema(
  {
    // ─── Empresa ──────────────────────────────────
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    number: { type: String, required: true, trim: true, maxlength: 20 },
    sequence: { type: Number, min: 1 },
    date: {
      type: Date,
      required: true,
      validate: {
        validator: (v) => {
          const d = new Date(v);
          const now = new Date();
          const tenYearsAgo = new Date(now.getFullYear() - 10, 0, 1);
          const oneMonthAhead = new Date(now.getFullYear(), now.getMonth() + 1, 1);
          return d >= tenYearsAgo && d <= oneMonthAhead;
        },
        message: 'La fecha debe estar entre 10 años atrás y un mes adelante',
      },
    },
    currency: { type: String, default: 'USD', uppercase: true, maxlength: 3 },
    periodoFiscal: { type: String, trim: true, maxlength: 7 }, // mm/yyyy

    // ─── Motivo del traslado ──────────────────────
    motivoTraslado: {
      type: String,
      enum: Object.keys(MOTIVO_TRASLADO),
      required: true,
      default: '01',
    },
    motivoTrasladoDescripcion: { type: String, trim: true, maxlength: 300 }, // si es "08 Otros"

    // ─── Fechas del traslado ──────────────────────
    fechaInicioTransporte: { type: Date, required: true },
    fechaFinTransporte: { type: Date, required: true },
    fechaFinTransporteValidation: {
      type: Boolean,
      default: true,
      // Marca que fue validada (para no revalidar en updates)
    },

    // ─── Contacto (comprador/destinatario) ────────
    contact: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      required: true,
      index: true,
    },
    buyerSnapshot: { type: buyerSnapshotSchema },
    companySnapshot: { type: companySnapshotSchema },

    // ─── Documento que sustenta la guía (factura) ─
    invoiceRef: { type: invoiceRefSchema, default: null },

    // ─── Transportista y vehículo ─────────────────
    transportista: { type: transportistaSchema, required: true },
    vehiculo: { type: vehiculoSchema, default: {} },
    // ¿El transportista es propio? (no requiere RUC del transportista)
    transportistaPropio: { type: Boolean, default: false },

    // ─── Ruta ─────────────────────────────────────
    ruta: { type: rutaSchema, required: true },

    // ─── Ítems ────────────────────────────────────
    items: {
      type: [itemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'La guía debe tener al menos un ítem',
      },
    },

    // ─── Totales (recalculados en pre-save) ───────
    totalWeight: { type: Number, default: 0, min: 0 }, // kg totales
    totalUnits: { type: Number, default: 0, min: 0 },
    totalValue: { type: Number, default: 0, min: 0 }, // valor de la mercadería

    // ─── Documento aduanero (importación/exportación) ─
    documentoAduanero: {
      tipo: { type: String, trim: true, maxlength: 30 },      // DAI, DAU, etc.
      numero: { type: String, trim: true, maxlength: 50 },
      fecha: { type: Date },
      regimen: { type: String, trim: true, maxlength: 20 },   // importación/exportación
    },

    // ─── Estado SRI ───────────────────────────────
    claveAcceso: { type: String, trim: true, maxlength: 49 },
    numeroAutorizacion: { type: String, trim: true, maxlength: 49 },
    xmlFirmado: { type: String, select: false }, // ⚠️ select:false
    sriStatus: {
      type: String,
      enum: Object.values(SRI_STATUS),
      default: 'pending',
      index: true,
    },
    sriMessages: { type: [sriMessageSchema], default: [] },
    sentToSRIAt: { type: Date },
    authorizedAt: { type: Date },
    sriLastCheckedAt: { type: Date },

    // ─── Notificaciones ───────────────────────────
    emailSentAt: { type: Date },
    rideGeneratedAt: { type: Date },

    // ─── Notas ────────────────────────────────────
    notes: { type: String, trim: true, maxlength: 2000 },
    internalNotes: { type: String, trim: true, maxlength: 2000 },

    // ─── Auditoría ────────────────────────────────
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // ─── Soft delete ──────────────────────────────
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// ─── Índices ─────────────────────────────────────────
remissionGuideSchema.index({ company: 1, number: 1 }, { unique: true });
remissionGuideSchema.index({ company: 1, date: -1 });
remissionGuideSchema.index({ company: 1, sriStatus: 1, date: -1 });
remissionGuideSchema.index({ company: 1, contact: 1, date: -1 });
remissionGuideSchema.index({ company: 1, deletedAt: 1, date: -1 });
remissionGuideSchema.index({ company: 1, 'invoiceRef.invoice': 1 }, { sparse: true });
remissionGuideSchema.index({ 'transportista.placa': 1 }, { sparse: true });
remissionGuideSchema.index({ claveAcceso: 1 }, { sparse: true });

// ─── Hooks ───────────────────────────────────────────
/**
 * Pre-validate: derivar campos y validar coherencia.
 */
remissionGuideSchema.pre('validate', function (next) {
  // 1. Derivar periodoFiscal
  if (this.date) {
    const d = new Date(this.date);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    this.periodoFiscal = `${mm}/${d.getFullYear()}`;
  }

  // 2. Validar fechas del traslado
  if (this.fechaInicioTransporte && this.fechaFinTransporte) {
    if (new Date(this.fechaFinTransporte) < new Date(this.fechaInicioTransporte)) {
      return next(
        new Error('La fecha de fin del traslado no puede ser anterior a la fecha de inicio')
      );
    }
  }

  // 3. Si motivoTraslado = '08 Otros', exigir descripción
  if (this.motivoTraslado === '08' && !this.motivoTrasladoDescripcion) {
    return next(
      new Error('El motivo de traslado "Otros" requiere una descripción')
    );
  }

  // 4. Si motivoTraslado = '04' (import/export), exigir documento aduanero
  if (
    this.motivoTraslado === '04' &&
    (!this.documentoAduanero || !this.documentoAduanero.numero)
  ) {
    return next(
      new Error('El traslado por importación/exportación requiere documento aduanero')
    );
  }

  // 5. Transportista: si es propio, no requerir RUC ajeno; si no, requerir RUC
  if (!this.transportistaPropio) {
    if (!this.transportista?.ruc) {
      return next(new Error('El transportista externo requiere RUC'));
    }
    if (!this.transportista?.razonSocial) {
      return next(new Error('El transportista externo requiere razón social'));
    }
  }

  // 6. Requerir placa del vehículo (excepto si es propio sin vehículo definido)
  if (!this.transportistaPropio && !this.vehiculo?.placa) {
    return next(new Error('El vehículo requiere placa'));
  }

  // 7. Requerir ruta con puntos de partida y llegada
  if (!this.ruta?.puntoPartida?.direccion) {
    return next(new Error('Debe indicar la dirección de partida'));
  }
  if (!this.ruta?.puntoLlegada?.direccion) {
    return next(new Error('Debe indicar la dirección de llegada'));
  }

  next();
});

/**
 * Pre-save: recalcular totales.
 */
remissionGuideSchema.pre('save', function (next) {
  if (Array.isArray(this.items) && this.items.length > 0) {
    let totalWeight = 0;
    let totalUnits = 0;
    let totalValue = 0;

    for (const item of this.items) {
      const qty = Number(item.quantity) || 0;
      const price = Number(item.unitPrice) || 0;
      const weight = Number(item.weight) || 0;

      totalUnits += qty;
      totalWeight += weight * qty; // si el peso es por unidad
      totalValue += qty * price;

      // Recalcular total de línea
      item.total = Number((qty * price).toFixed(2));
    }

    this.totalUnits = Number(totalUnits.toFixed(4));
    this.totalWeight = Number(totalWeight.toFixed(2));
    this.totalValue = Number(totalValue.toFixed(2));
  }

  // Sincronizar sriStatus con fechas
  if (this.isModified('sriStatus')) {
    if (this.sriStatus === 'sent' && !this.sentToSRIAt) {
      this.sentToSRIAt = new Date();
    }
    if (this.sriStatus === 'authorized' && !this.authorizedAt) {
      this.authorizedAt = new Date();
    }
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
remissionGuideSchema.methods.summary = function () {
  return {
    number: this.number,
    date: this.date,
    contact: this.buyerSnapshot?.name,
    motivoTraslado: MOTIVO_TRASLADO[this.motivoTraslado] || this.motivoTraslado,
    totalWeight: this.totalWeight,
    sriStatus: this.sriStatus,
  };
};

remissionGuideSchema.methods.canBeSentToSRI = function () {
  if (this.deletedAt) return { canSend: false, reason: 'La guía está eliminada' };
  if (this.sriStatus === 'authorized') return { canSend: false, reason: 'Ya está autorizada' };
  if (this.sriStatus === 'cancelled') return { canSend: false, reason: 'La guía está cancelada' };
  if (this.sriStatus === 'sent') return { canSend: false, reason: 'Ya fue enviada, esperando respuesta' };
  if (!Array.isArray(this.items) || this.items.length === 0) {
    return { canSend: false, reason: 'La guía no tiene ítems' };
  }
  return { canSend: true, reason: null };
};

remissionGuideSchema.methods.canBeDeleted = function () {
  if (this.sriStatus === 'authorized') {
    return { canDelete: false, reason: 'No se puede eliminar una guía autorizada' };
  }
  if (this.deletedAt) {
    return { canDelete: false, reason: 'La guía ya está eliminada' };
  }
  return { canDelete: true, reason: null };
};

remissionGuideSchema.methods.markAsAuthorized = function ({ claveAcceso, numeroAutorizacion, xmlFirmado }) {
  this.sriStatus = 'authorized';
  this.claveAcceso = claveAcceso;
  this.numeroAutorizacion = numeroAutorizacion;
  if (xmlFirmado) this.xmlFirmado = xmlFirmado;
  this.authorizedAt = new Date();
  this.sriMessages = [];
  return this;
};

remissionGuideSchema.methods.markAsReturned = function (messages = []) {
  this.sriStatus = 'returned';
  this.sriMessages = messages.map((m) => ({
    codigo: m.codigo || m.code || null,
    mensaje: m.mensaje || m.message || String(m),
    informacionAdicional: m.informacionAdicional || m.info || null,
    tipo: m.tipo || 'error',
    identificador: m.identificador || null,
  }));
  return this;
};

// ─── Métodos static ──────────────────────────────────
remissionGuideSchema.statics.MOTIVO_TRASLADO = MOTIVO_TRASLADO;
remissionGuideSchema.statics.TIPO_ID_TRANSPORTISTA = TIPO_ID_TRANSPORTISTA;
remissionGuideSchema.statics.SRI_STATUS = SRI_STATUS;

remissionGuideSchema.statics.buildListFilter = function (
  companyId,
  { from, to, contact, sriStatus, invoice, includeDeleted = false } = {}
) {
  const filter = { company: companyId };
  if (!includeDeleted) filter.deletedAt = null;
  if (contact) filter.contact = contact;
  if (sriStatus) filter.sriStatus = sriStatus;
  if (invoice) filter['invoiceRef.invoice'] = invoice;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(from);
    if (to) filter.date.$lte = new Date(to);
  }
  return filter;
};

remissionGuideSchema.statics.listForCompany = function (
  companyId,
  { page = 1, limit = 20, ...options } = {}
) {
  const filter = this.buildListFilter(companyId, options);
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
  return this.find(filter)
    .populate('contact', 'name tradeName taxId')
    .populate('invoiceRef.invoice', 'number total date')
    .sort({ date: -1, createdAt: -1 })
    .skip((pageNum - 1) * limitNum)
    .limit(limitNum);
};

// ─── toJSON ──────────────────────────────────────────
remissionGuideSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    delete ret.xmlFirmado;
    return ret;
  },
});

module.exports = mongoose.model('RemissionGuide', remissionGuideSchema);