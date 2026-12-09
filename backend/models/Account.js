const mongoose = require('mongoose');

const accountSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  code: { type: String, required: true },     // ej: '1.1.01'
  name: { type: String, required: true },     // 'Caja'
  type: { type: String, enum: ['activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto', 'costo'], required: true },
  level: { type: Number, default: 1 },        // 1=grupo, 2=subgrupo, 3=cuenta
  parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
  isPostable: { type: Boolean, default: true }, // si se puede usar en asientos
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});

accountSchema.index({ company: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('Account', accountSchema);