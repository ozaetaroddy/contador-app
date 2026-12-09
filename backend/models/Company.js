const mongoose = require('mongoose');

const companySchema = new mongoose.Schema({
  // Datos del emisor (SRI)
  ruc: { type: String, required: true, unique: true, trim: true, length: 13 },
  razonSocial: { type: String, required: true, trim: true },
  nombreComercial: { type: String, trim: true },
  dirMatriz: { type: String, required: true, trim: true },
  establecimiento: { type: String, default: '001', length: 3 },
  puntoEmision: { type: String, default: '001', length: 3 },
  direccionEstablecimiento: { type: String, trim: true },
  obligadoContabilidad: { type: Boolean, default: true },
  regimen: {
    type: String,
    enum: ['general', 'rimpe_emprendedor', 'rimpe_negocio_popular', 'rise'],
    default: 'general',
  },
  contribuyenteEspecial: { type: String, trim: true }, // N° resolución
  agenteRetencion: { type: String, trim: true },      // N° resolución

  // Configuración del SRI
  ambienteSRI: { type: String, enum: ['1', '2'], default: '1' }, // 1=pruebas, 2=producción
  certificado: {
    p12Encrypted: { type: String, select: false },
    p12PasswordEncrypted: { type: String, select: false },
    uploadedAt: { type: Date },
    subject: { type: String }, // CN del certificado (para mostrar)
    expiresAt: { type: Date },
  },

  // Relación con usuarios
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  members: [{
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'admin', 'accountant', 'assistant'], default: 'accountant' },
  }],

  // UI
  logoUrl: { type: String },
  color: { type: String, default: '#2563eb' }, // color de acento de la empresa

  // Plan comercial
  plan: { type: String, enum: ['free', 'pro', 'business'], default: 'free' },
  active: { type: Boolean, default: true },

  createdAt: { type: Date, default: Date.now },
});

companySchema.index({ 'members.user': 1 });

module.exports = mongoose.model('Company', companySchema);