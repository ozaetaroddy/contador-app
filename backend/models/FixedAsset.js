const mongoose = require('mongoose');

const CATEGORIES = [
  'edificaciones',
  'maquinaria',
  'vehiculos',
  'muebles',
  'equipos_computo',
  'herramientas',
  'otro',
];

const STATUSES = {
  active: 'active',
  disposed: 'disposed',
};

const fixedAssetSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    category: { type: String, enum: CATEGORIES, default: 'otro', index: true },

    // Datos físicos / ubicación
    location: { type: String, trim: true, maxlength: 200, default: '' },
    responsible: { type: String, trim: true, maxlength: 200, default: '' },
    serialNumber: { type: String, trim: true, maxlength: 100, default: '' },
    supplierName: { type: String, trim: true, maxlength: 200, default: '' },
    invoiceReference: { type: String, trim: true, maxlength: 100, default: '' },

    // Datos contables
    acquisitionDate: { type: Date, required: true },
    inServiceDate: { type: Date, required: true }, // inicio de la depreciación
    acquisitionCost: { type: Number, required: true, min: 0.01 },
    residualValue: { type: Number, default: 0, min: 0 },
    usefulLifeMonths: {
      type: Number,
      required: true,
      min: 1,
      max: 1200,
      validate: {
        validator: Number.isInteger,
        message: 'La vida útil en meses debe ser un número entero',
      },
    },
    depreciationMethod: {
      type: String,
      enum: ['straight_line'],
      default: 'straight_line',
    },
    assetAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    accumulatedAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    expenseAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },

    // Estado y baja
    status: { type: String, enum: Object.values(STATUSES), default: 'active', index: true },
    disposalDate: { type: Date },
    disposalValue: { type: Number, min: 0 },
    disposalReason: { type: String, trim: true, maxlength: 500, default: '' },

    notes: { type: String, trim: true, maxlength: 2000, default: '' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

fixedAssetSchema.index({ company: 1, code: 1 }, { unique: true });
fixedAssetSchema.index({ company: 1, deletedAt: 1, status: 1 });
fixedAssetSchema.index({ company: 1, category: 1, deletedAt: 1 });

fixedAssetSchema.pre('validate', function (next) {
  if (this.acquisitionCost !== undefined && this.residualValue !== undefined) {
    if (Number(this.residualValue) >= Number(this.acquisitionCost)) {
      return next(new Error('El valor residual debe ser menor que el costo de adquisición'));
    }
  }
  if (this.acquisitionDate && this.inServiceDate) {
    const acq = new Date(this.acquisitionDate);
    const svc = new Date(this.inServiceDate);
    if (!Number.isNaN(acq.getTime()) && !Number.isNaN(svc.getTime()) && svc < acq) {
      return next(new Error('La fecha de puesta en servicio no puede ser anterior a la fecha de adquisición'));
    }
  }
  if (this.disposalDate && this.inServiceDate) {
    const svc = new Date(this.inServiceDate);
    const disp = new Date(this.disposalDate);
    if (!Number.isNaN(svc.getTime()) && !Number.isNaN(disp.getTime()) && disp < svc) {
      return next(new Error('La fecha de baja no puede ser anterior a la fecha de puesta en servicio'));
    }
  }
  next();
});

fixedAssetSchema.statics.CATEGORIES = CATEGORIES;
fixedAssetSchema.statics.STATUSES = STATUSES;

module.exports = mongoose.model('FixedAsset', fixedAssetSchema);
