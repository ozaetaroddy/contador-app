const mongoose = require('mongoose');

const invoiceItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' }, // opcional
  productCode: { type: String },
  description: { type: String, required: true },
  unit: { type: String, default: 'Unidad' },
  quantity: { type: Number, required: true, min: 0.0001 },
  unitPrice: { type: Number, required: true, min: 0 },
  discount: { type: Number, default: 0, min: 0 },  // descuento en $
  taxRate: { type: Number, default: 15, min: 0 },
}, { _id: false });

const invoiceSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  type: { type: String, enum: ['purchase', 'sale'], required: true },
  number: { type: String, required: true, trim: true },
  date: { type: Date, required: true },
  dueDate: { type: Date },
  contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true },
  items: [invoiceItemSchema],

  // Totales
  subtotal: { type: Number, required: true },
  discountTotal: { type: Number, default: 0 },
  taxTotal: { type: Number, required: true },
  total: { type: Number, required: true },

  // Pago
  paymentMethod: { type: String, enum: ['cash', 'transfer', 'card', 'credit', 'check', 'other'], default: 'cash' },
  paymentTerms: { type: Number, default: 0 }, // días de crédito
  paidAmount: { type: Number, default: 0 },

  // Estado general
  status: { type: String, enum: ['draft', 'sent', 'paid', 'overdue', 'cancelled', 'authorized', 'returned'], default: 'draft' },

  // SRI
  claveAcceso: { type: String },
  numeroAutorizacion: { type: String },
  xmlFirmado: { type: String },
  sriStatus: { type: String, enum: ['pending', 'authorized', 'returned', 'error'], default: 'pending' },

  notes: { type: String, trim: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

module.exports = mongoose.model('Invoice', invoiceSchema);