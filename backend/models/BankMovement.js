const mongoose = require('mongoose');

const bankMovementSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  date: { type: Date, required: true },
  description: { type: String, required: true },
  reference: { type: String },
  amount: { type: Number, required: true },
  type: { type: String, enum: ['credit', 'debit'], required: true },
  reconciled: { type: Boolean, default: false },
  matchedInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  source: { type: String, enum: ['csv', 'ofx', 'manual'], default: 'manual' },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('BankMovement', bankMovementSchema);