const mongoose = require('mongoose');

const creditNoteSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  number: { type: String, required: true },
  date: { type: Date, required: true },

  // Factura que modifica
  invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
  invoiceNumber: { type: String, required: true },
  invoiceDate: { type: Date, required: true },

  // Comprador (heredado de la factura)
  contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true },

  // Motivo de la nota
  reason: {
    type: String,
    enum: ['devolucion', 'descuento', 'anulacion', 'correccion', 'otros'],
    required: true,
  },
  reasonDetail: { type: String, trim: true },

  // Ítems acreditados
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productCode: String,
    description: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0.01 },
    unitPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0 },
    taxRate: { type: Number, default: 15 },
  }],

  // Totales
  subtotal: { type: Number, required: true },
  discountTotal: { type: Number, default: 0 },
  taxTotal: { type: Number, required: true },
  total: { type: Number, required: true },

  // SRI
  claveAcceso: { type: String },
  numeroAutorizacion: { type: String },
  xmlFirmado: { type: String },
  sriStatus: { type: String, enum: ['pending', 'authorized', 'returned', 'error'], default: 'pending' },
  sriMessages: { type: Array, default: [] },

  createdAt: { type: Date, default: Date.now },
});

creditNoteSchema.index({ company: 1, number: 1 }, { unique: true });

module.exports = mongoose.model('CreditNote', creditNoteSchema);