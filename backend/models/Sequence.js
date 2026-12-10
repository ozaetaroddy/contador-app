const mongoose = require('mongoose');

const sequenceSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  establecimiento: { type: String, required: true, default: '001' },
  puntoEmision: { type: String, required: true, default: '001' },
  documentType: { type: String, required: true }, // 'FACTURA' | 'COMPRA' | 'RETENCION' | 'ASIENTO'
  value: { type: Number, default: 0 },
}, { timestamps: true });

sequenceSchema.index(
  { company: 1, documentType: 1 },
  { unique: true }
);

module.exports = mongoose.model('Sequence', sequenceSchema);