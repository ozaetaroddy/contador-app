const mongoose = require('mongoose');

const sequenceSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  establecimiento: { type: String, required: true },
  puntoEmision: { type: String, required: true },
  documentType: { type: String, required: true }, // 'FACTURA', 'NOTA_CREDITO', etc.
  value: { type: Number, default: 0 },
}, { timestamps: true });

// Índice compuesto para evitar duplicados y asegurar atomicidad
sequenceSchema.index({ user: 1, establecimiento: 1, puntoEmision: 1, documentType: 1 }, { unique: true });

module.exports = mongoose.model('Sequence', sequenceSchema);