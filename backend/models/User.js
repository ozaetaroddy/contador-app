const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, minlength: 6, select: false },
  role: { type: String, enum: ['admin', 'accountant'], default: 'accountant' },

  // Datos del emisor (para facturación electrónica — opcionales al inicio)
  ruc: { type: String, trim: true },
  razonSocial: { type: String, trim: true },
  nombreComercial: { type: String, trim: true },
  dirMatriz: { type: String, trim: true },
  establecimiento: { type: String, default: '001' },
  puntoEmision: { type: String, default: '001' },
  direccionEstablecimiento: { type: String, trim: true },
  obligadoContabilidad: { type: Boolean, default: true },

  createdAt: { type: Date, default: Date.now },
});

// Índice unique + sparse: permite múltiples usuarios sin RUC, pero impide RUC duplicados
userSchema.index({ ruc: 1 }, { unique: true, sparse: true });

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);