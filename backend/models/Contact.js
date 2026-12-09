const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ['client', 'supplier'], required: true },
  taxId: { type: String, trim: true },       // RUC/Cédula
  taxType: {
    type: String,
    enum: ['04', '05', '06', '07', '08', '09'], // RUC, Cédula, Pasaporte, Consumidor Final, Exterior, Placa
    default: '05',
  },
  email: { type: String, lowercase: true, trim: true },
  phone: { type: String, trim: true },
  address: { type: String, trim: true },
  // Para retenciones
  isRimpe: { type: Boolean, default: false },
  retentionRate: { type: Number, default: 0 }, // % de retención por defecto (Renta)
  createdAt: { type: Date, default: Date.now },
});

contactSchema.index({ company: 1, taxId: 1 });

module.exports = mongoose.model('Contact', contactSchema);