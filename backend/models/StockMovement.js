const mongoose = require('mongoose');

const stockMovementSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  type: { type: String, enum: ['in', 'out', 'adjustment'], required: true },
  quantity: { type: Number, required: true },
  before: { type: Number, required: true },
  after: { type: Number, required: true },
  unitCost: { type: Number, default: 0 },
  reason: { type: String },
  reference: {
    kind: { type: String, enum: ['invoice', 'manual', 'initial', 'import'], default: 'manual' },
    id: { type: mongoose.Schema.Types.ObjectId },
    label: { type: String },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('StockMovement', stockMovementSchema);