const mongoose = require('mongoose');

const fixedAssetDepreciationSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    asset: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FixedAsset',
      required: true,
      index: true,
    },
    period: {
      type: String,
      required: true,
      match: [/^\d{4}-(0[1-9]|1[0-2])$/, 'El período debe tener formato YYYY-MM'],
    },
    date: { type: Date, required: true }, // fecha de contabilización (fin de mes)
    amount: { type: Number, required: true, min: 0.01 },
    accumulated: { type: Number, required: true, min: 0 },
    bookValue: { type: Number, required: true, min: 0 },
    journalEntry: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JournalEntry',
      required: true,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

fixedAssetDepreciationSchema.index({ company: 1, asset: 1, period: 1 }, { unique: true });
fixedAssetDepreciationSchema.index({ company: 1, period: 1 });
fixedAssetDepreciationSchema.index({ company: 1, asset: 1, date: -1 });

module.exports = mongoose.model('FixedAssetDepreciation', fixedAssetDepreciationSchema);
