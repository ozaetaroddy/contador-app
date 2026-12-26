const mongoose = require('mongoose');

// ─── Naturaleza de la cuenta (deudora / acreedora) ───
// Activo y Gasto/Costo → deudora (debit)
// Pasivo, Patrimonio e Ingreso → acreedora (credit)
const NATURE_BY_TYPE = {
  activo: 'debit',
  costo: 'debit',
  gasto: 'debit',
  pasivo: 'credit',
  patrimonio: 'credit',
  ingreso: 'credit',
};

// Cuentas del sistema: no eliminables, se crean con el plan NIIF
const SYSTEM_CODES = new Set([
  '1.1.01', // Caja
  '1.1.02', // Bancos
  '1.1.03', // Cuentas por cobrar
  '1.1.04', // IVA crédito
  '2.1.01', // Cuentas por pagar
  '2.1.02', // IVA débito
  '3.1.03', // Resultado del ejercicio
  '4.1.01', // Ventas
  '5.1.01', // Costo de ventas
  '6.1.01', // Sueldos
]);

const accountSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },

    // ─── Identificación ───────────────────────────
    code: {
      type: String,
      required: true,
      trim: true,
      match: [/^[0-9]+(\.[0-9]+)*$/, 'El código debe ser numérico separado por puntos (ej: 1.1.01)'],
    },
    name: { type: String, required: true, trim: true, maxlength: 200 },

    // ─── Clasificación contable ───────────────────
    type: {
      type: String,
      enum: ['activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto', 'costo'],
      required: true,
      index: true,
    },
    // Naturaleza deudora/acreedora. Se calcula automáticamente desde `type`
    // si no se envía explícitamente (ver pre-validate).
    nature: {
      type: String,
      enum: ['debit', 'credit'],
      required: true,
    },
    // Contra-cuenta: misma naturaleza del `type` pero efecto contrario
    // (ej: depreciación acumulada es un activo contra-cuenta de naturaleza credit)
    isContraAccount: { type: Boolean, default: false },

    // ─── Jerarquía ────────────────────────────────
    level: { type: Number, min: 1, max: 6 },      // 1=grupo, 2=subgrupo, 3+=cuenta
    parent: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    parentCode: { type: String, trim: true },     // denormalizado para consultas rápidas
    // Se deriva automáticamente del nivel (1 y 2 = grupo → false; 3+ = true).
    // No debe tener default, o los grupos quedarían como postables y fallarían.
    isPostable: { type: Boolean }, // si se puede usar en asientos

    // ─── Metadatos ────────────────────────────────
    description: { type: String, trim: true, maxlength: 500 },
    notes: { type: String, trim: true, maxlength: 1000 },
    active: { type: Boolean, default: true, index: true },
    isSystem: { type: Boolean, default: false },  // no eliminable, no renombrable de código
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true } // añade createdAt y updatedAt automáticamente
);

// ─── Índices ─────────────────────────────────────────
accountSchema.index({ company: 1, code: 1 }, { unique: true });
accountSchema.index({ company: 1, type: 1, code: 1 });   // filtros por tipo
accountSchema.index({ company: 1, active: 1, type: 1 }); // cuentas activas por tipo

// ─── Pre-validate: derivar `nature`, `level`, `isPostable`, `parentCode` ──
accountSchema.pre('validate', function (next) {
  // 1. Derivar `nature` desde `type` si no viene explícita
  if (!this.nature && this.type) {
    this.nature = NATURE_BY_TYPE[this.type];
  }

  // 2. Derivar `level` desde la cantidad de segmentos del `code`
  //    "1"       → level 1 (grupo)
  //    "1.1"     → level 2 (subgrupo)
  //    "1.1.01"  → level 3 (cuenta)
  if (this.code && (!this.level || this.isModified('code'))) {
    this.level = String(this.code).split('.').length;
  }

  // 3. Derivar `isPostable` desde el level si no viene explícito
  //    level 1 y 2 son cuentas de grupo (no postables)
  //    level 3+ son postables
  if (this.isModified('level') || this.isNew) {
    if (this.isPostable === undefined || this.isPostable === null) {
      this.isPostable = (this.level || 1) >= 3;
    } else {
      // Validar coherencia: no permitir isPostable=true en level < 3
      if (this.isPostable === true && (this.level || 1) < 3) {
        return next(
          new Error(
            `La cuenta ${this.code} tiene nivel ${this.level} (grupo). No puede ser postable.`
          )
        );
      }
    }
  }

  // 4. Derivar `parentCode` desde el `code` (segmentos anteriores)
  //    "1.1.01" → parentCode: "1.1"
  if (this.code && (!this.parentCode || this.isModified('code'))) {
    const parts = String(this.code).split('.');
    if (parts.length > 1) {
      this.parentCode = parts.slice(0, -1).join('.');
    } else {
      this.parentCode = null;
    }
  }

  // 5. Marcar como cuenta del sistema si el código está en la lista
  if (this.code && SYSTEM_CODES.has(this.code)) {
    this.isSystem = true;
  }

  next();
});

// ─── Métodos de instancia ────────────────────────────
/**
 * Devuelve la naturaleza efectiva considerando contra-cuentas.
 * Una contra-cuenta invierte la naturaleza del `type` original.
 */
accountSchema.methods.getEffectiveNature = function () {
  const base = this.nature || NATURE_BY_TYPE[this.type];
  if (!this.isContraAccount) return base;
  return base === 'debit' ? 'credit' : 'debit';
};

/**
 * Devuelve el saldo normal (positivo) a partir de totales de débito y crédito.
 * Ej: para Caja (activo) → debit - credit
 *     para IVA débito (pasivo) → credit - debit
 *     para Depreciación acumulada (contra-activo) → credit - debit
 */
accountSchema.methods.calculateBalance = function (totalDebit = 0, totalCredit = 0) {
  const nature = this.getEffectiveNature();
  return nature === 'debit' ? totalDebit - totalCredit : totalCredit - totalDebit;
};

// ─── Métodos static ──────────────────────────────────
/**
 * Devuelve la naturaleza por defecto de un `type`.
 */
accountSchema.statics.natureForType = function (type) {
  return NATURE_BY_TYPE[type] || null;
};

/**
 * Devuelve los códigos de cuentas del sistema.
 */
accountSchema.statics.systemCodes = function () {
  return Array.from(SYSTEM_CODES);
};

// ─── ToJSON: ocultar campos internos ─────────────────
accountSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Account', accountSchema);