const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  code: { type: String, required: true, trim: true },      // SKU / código interno
  barcode: { type: String, trim: true },                    // código de barras (opcional)
  name: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  type: { type: String, enum: ['product', 'service'], default: 'product' },
  category: { type: String, trim: true, default: 'General' },
  unit: { type: String, default: 'Unidad' },                // Unidad, Caja, Kg, Lt, Hora, Servicio

  // Precios
  price: { type: Number, default: 0, min: 0 },              // precio de venta
  unitCost: { type: Number, default: 0, min: 0 },           // último costo de compra
  avgCost: { type: Number, default: 0, min: 0 },            // costo promedio ponderado
  taxRate: { type: Number, default: 15, min: 0 },           // % IVA por defecto

  // Inventario (solo para type: 'product')
  trackStock: { type: Boolean, default: true },
  stock: { type: Number, default: 0 },
  minStock: { type: Number, default: 0 },                   // alerta de stock bajo
  maxStock: { type: Number, default: 0 },

  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

productSchema.index({ company: 1, code: 1 }, { unique: true });
productSchema.index({ company: 1, name: 1 });

productSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('Product', productSchema);