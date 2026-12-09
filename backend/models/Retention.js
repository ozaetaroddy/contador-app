const mongoose = require('mongoose');

const retentionSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  // Comprobante
  number: { type: String, required: true },        // 001-001-000000001
  date: { type: Date, required: true },
  // Sujeto retenido (proveedor)
  contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true },
  // Documento que se retiene
  invoiceRef: {
    number: String,
    date: Date,
    type: { type: String, enum: ['01', '03', '04', '05'], default: '01' }, // Factura, NC, etc.
  },
  // Retenciones de Renta (código SRI: 303, 304, 312, etc.)
  rentRetentions: [{
    codigo: String,        // ej: '303'
    baseImponible: Number,
    porcentaje: Number,
    valor: Number,
  }],
  // Retenciones de IVA
  ivaRetentions: [{
    codigo: String,        // '1' = IVA 30%, '2' = IVA 70%, '3' = IVA 100%
    baseImponible: Number,
    porcentaje: Number,
    valor: Number,
  }],
  totalRetenido: { type: Number, required: true },
  // SRI
  claveAcceso: { type: String },
  numeroAutorizacion: { type: String },
  xmlFirmado: { type: String },
  sriStatus: { type: String, enum: ['pending', 'authorized', 'returned', 'error'], default: 'pending' },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Retention', retentionSchema);