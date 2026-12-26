const express = require('express');
const router = express.Router();
const Joi = require('joi');
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Account = require('../models/Account');
const JournalEntry = require('../models/JournalEntry');
const { safeRegex } = require('../utils/security');

router.use(protect);
router.use(requireCompany);

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [account] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Esquemas de validación ──────────────────────────
const createSchema = Joi.object({
  code: Joi.string()
    .pattern(/^[0-9]+(\.[0-9]+)*$/)
    .max(20)
    .required()
    .messages({
      'string.pattern.base': 'El código debe ser numérico separado por puntos (ej: 1.1.01)',
    }),
  name: Joi.string().min(2).max(200).required(),
  type: Joi.string()
    .valid('activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto', 'costo')
    .required(),
  nature: Joi.string().valid('debit', 'credit').optional(),
  isContraAccount: Joi.boolean().optional(),
  description: Joi.string().allow('').max(500).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
  active: Joi.boolean().optional(),
});

const updateSchema = Joi.object({
  name: Joi.string().min(2).max(200).optional(),
  type: Joi.string()
    .valid('activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto', 'costo')
    .optional(),
  nature: Joi.string().valid('debit', 'credit').optional(),
  isContraAccount: Joi.boolean().optional(),
  description: Joi.string().allow('').max(500).optional(),
  notes: Joi.string().allow('').max(1000).optional(),
  active: Joi.boolean().optional(),
}).min(1);

// ─── Plan NIIF PYMES por defecto ────────────────────
// NOTA: `level`, `isPostable`, `nature` y `parentCode` se derivan automáticamente
//       en el modelo, así que no los pasamos aquí.
//       Solo `isContraAccount` necesita ser explícito (Depreciación acumulada).
const DEFAULT_PLAN = [
  // ── ACTIVO ──
  { code: '1', name: 'ACTIVO', type: 'activo', description: 'Total activo' },
  { code: '1.1', name: 'Activo Corriente', type: 'activo', description: 'Disponible en menos de 12 meses' },
  { code: '1.1.01', name: 'Caja', type: 'activo', description: 'Efectivo en caja general' },
  { code: '1.1.02', name: 'Bancos', type: 'activo', description: 'Cuentas bancarias a la vista' },
  { code: '1.1.03', name: 'Cuentas por cobrar clientes', type: 'activo', description: 'Facturas por cobrar' },
  { code: '1.1.04', name: 'IVA crédito tributario', type: 'activo', description: 'IVA pagado en compras' },
  { code: '1.1.05', name: 'Inventario de mercaderías', type: 'activo', description: 'Productos para la venta' },
  { code: '1.1.06', name: 'Anticipos a proveedores', type: 'activo' },
  { code: '1.1.07', name: 'Cuentas por cobrar empleados', type: 'activo' },
  { code: '1.2', name: 'Activo No Corriente', type: 'activo', description: 'Activos de largo plazo' },
  { code: '1.2.01', name: 'Propiedad, planta y equipo', type: 'activo' },
  { code: '1.2.02', name: 'Depreciación acumulada', type: 'activo', isContraAccount: true, description: 'Contra-activo de PPE' },
  { code: '1.2.03', name: 'Muebles y enseres', type: 'activo' },
  { code: '1.2.04', name: 'Equipos de computación', type: 'activo' },
  { code: '1.2.05', name: 'Vehículos', type: 'activo' },
  // ── PASIVO ──
  { code: '2', name: 'PASIVO', type: 'pasivo', description: 'Total pasivo' },
  { code: '2.1', name: 'Pasivo Corriente', type: 'pasivo', description: 'Obligaciones a corto plazo' },
  { code: '2.1.01', name: 'Cuentas por pagar proveedores', type: 'pasivo' },
  { code: '2.1.02', name: 'IVA débito fiscal', type: 'pasivo', description: 'IVA cobrado en ventas' },
  { code: '2.1.03', name: 'Retenciones por pagar', type: 'pasivo' },
  { code: '2.1.04', name: 'IESS por pagar', type: 'pasivo' },
  { code: '2.1.05', name: 'Sueldos por pagar', type: 'pasivo' },
  { code: '2.1.06', name: 'Impuesto a la renta por pagar', type: 'pasivo' },
  { code: '2.1.07', name: 'IVA por pagar', type: 'pasivo' },
  { code: '2.1.08', name: 'Préstamos bancarios corto plazo', type: 'pasivo' },
  { code: '2.2', name: 'Pasivo No Corriente', type: 'pasivo' },
  { code: '2.2.01', name: 'Préstamos bancarios largo plazo', type: 'pasivo' },
  // ── PATRIMONIO ──
  { code: '3', name: 'PATRIMONIO', type: 'patrimonio', description: 'Total patrimonio' },
  { code: '3.1', name: 'Patrimonio', type: 'patrimonio' },
  { code: '3.1.01', name: 'Capital social', type: 'patrimonio' },
  { code: '3.1.02', name: 'Resultados acumulados', type: 'patrimonio' },
  { code: '3.1.03', name: 'Resultado del ejercicio', type: 'patrimonio' },
  // ── INGRESOS ──
  { code: '4', name: 'INGRESOS', type: 'ingreso', description: 'Total ingresos' },
  { code: '4.1', name: 'Ingresos operacionales', type: 'ingreso' },
  { code: '4.1.01', name: 'Ventas', type: 'ingreso' },
  { code: '4.1.02', name: 'Servicios prestados', type: 'ingreso' },
  { code: '4.1.03', name: 'Descuentos en ventas', type: 'ingreso', isContraAccount: true },
  { code: '4.2', name: 'Otros ingresos', type: 'ingreso' },
  { code: '4.2.01', name: 'Otros ingresos', type: 'ingreso' },
  // ── COSTOS ──
  { code: '5', name: 'COSTOS', type: 'costo', description: 'Total costos' },
  { code: '5.1', name: 'Costos operacionales', type: 'costo' },
  { code: '5.1.01', name: 'Costo de ventas', type: 'costo' },
  { code: '5.1.02', name: 'Costo de servicios', type: 'costo' },
  // ── GASTOS ──
  { code: '6', name: 'GASTOS', type: 'gasto', description: 'Total gastos operativos' },
  { code: '6.1', name: 'Gastos operativos', type: 'gasto' },
  { code: '6.1.01', name: 'Sueldos y salarios', type: 'gasto' },
  { code: '6.1.02', name: 'Aportes patronales IESS', type: 'gasto' },
  { code: '6.1.03', name: 'Beneficios sociales', type: 'gasto' },
  { code: '6.1.04', name: 'Arrendamientos', type: 'gasto' },
  { code: '6.1.05', name: 'Servicios básicos', type: 'gasto' },
  { code: '6.1.06', name: 'Servicios de comunicación', type: 'gasto' },
  { code: '6.1.07', name: 'Suministros y materiales', type: 'gasto' },
  { code: '6.1.08', name: 'Mantenimiento y reparaciones', type: 'gasto' },
  { code: '6.1.09', name: 'Combustibles', type: 'gasto' },
  { code: '6.1.10', name: 'Seguros', type: 'gasto' },
  { code: '6.1.11', name: 'Depreciaciones', type: 'gasto' },
  { code: '6.1.12', name: 'Otros gastos administrativos', type: 'gasto' },
  { code: '6.2', name: 'Gastos financieros', type: 'gasto' },
  { code: '6.2.01', name: 'Gastos financieros', type: 'gasto' },
  { code: '6.2.02', name: 'Comisiones bancarias', type: 'gasto' },
];

// ─── GET /system-codes — Lista de cuentas del sistema ─
router.get('/system-codes', (req, res) => {
  res.json({ codes: Account.systemCodes() });
});

// ─── GET /validate-code/:code — ¿Está disponible el código? ─
router.get('/validate-code/:code', async (req, res, next) => {
  try {
    const { code } = req.params;
    if (!/^[0-9]+(\.[0-9]+)*$/.test(code)) {
      return res.status(400).json({
        available: false,
        reason: 'Formato inválido. Usa solo números separados por puntos (ej: 1.1.01)',
      });
    }
    const existing = await Account.findOne({
      company: req.company._id,
      code,
    }).select('_id name');
    res.json({
      available: !existing,
      code,
      existing: existing ? { _id: existing._id, name: existing.name } : null,
    });
  } catch (error) { next(error); }
});

// ─── GET /tree — Árbol jerárquico ────────────────────
router.get('/tree', async (req, res, next) => {
  try {
    const { active, type } = req.query;
    const filter = { company: req.company._id };
    if (active !== undefined) filter.active = active === 'true';
    if (type) filter.type = type;

    const accounts = await Account.find(filter).sort({ code: 1 }).lean();

    // Construir árbol
    const map = {};
    const roots = [];

    accounts.forEach((acc) => {
      map[acc.code] = { ...acc, children: [] };
    });

    accounts.forEach((acc) => {
      const node = map[acc.code];
      const parentCode = acc.parentCode || (acc.code.includes('.') ? acc.code.substring(0, acc.code.lastIndexOf('.')) : null);
      if (parentCode && map[parentCode]) {
        map[parentCode].children.push(node);
      } else {
        roots.push(node);
      }
    });

    res.json(roots);
  } catch (error) { next(error); }
});

// ─── GET /balances — Saldos por cuenta (Libro Mayor) ─
router.get('/balances', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const fromDate = from ? new Date(from) : new Date(new Date().getFullYear(), 0, 1);
    const toDate = to ? new Date(to) : new Date();

    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      return res.status(400).json({ message: 'Fechas inválidas' });
    }

    const balances = await JournalEntry.balancesByAccount(
      req.company._id,
      fromDate,
      toDate
    );

    // Enriquecer con tipo y naturaleza de la cuenta
    const accountIds = balances.map((b) => b._id);
    const accounts = await Account.find({
      company: req.company._id,
      _id: { $in: accountIds },
    }).lean();
    const accountMap = Object.fromEntries(accounts.map((a) => [a._id.toString(), a]));

    const enriched = balances.map((b) => {
      const acc = accountMap[b._id.toString()];
      return {
        accountId: b._id,
        code: b.accountCode,
        name: b.accountName,
        type: acc?.type || null,
        nature: acc?.nature || null,
        isContraAccount: acc?.isContraAccount || false,
        debit: Number((b.debit || 0).toFixed(2)),
        credit: Number((b.credit || 0).toFixed(2)),
        balance: Number((b.balance || 0).toFixed(2)),
      };
    });

    // Totales por tipo
    const totals = enriched.reduce((acc, row) => {
      const type = row.type || 'otro';
      if (!acc[type]) acc[type] = { debit: 0, credit: 0, balance: 0 };
      acc[type].debit += row.debit;
      acc[type].credit += row.credit;
      acc[type].balance += row.balance;
      return acc;
    }, {});

    Object.keys(totals).forEach((k) => {
      totals[k].debit = Number(totals[k].debit.toFixed(2));
      totals[k].credit = Number(totals[k].credit.toFixed(2));
      totals[k].balance = Number(totals[k].balance.toFixed(2));
    });

    res.json({
      period: { from: fromDate, to: toDate },
      accounts: enriched,
      totals,
    });
  } catch (error) { next(error); }
});

// ─── POST /seed — Cargar plan NIIF ───────────────────
// Solo owner o admin pueden hacerlo
router.post(
  '/seed',
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      const exists = await Account.countDocuments({ company: req.company._id });
      if (exists > 0) {
        return res.status(400).json({
          message: `Ya hay ${exists} cuentas creadas para esta empresa. No se puede cargar el plan por defecto.`,
        });
      }

      const accounts = DEFAULT_PLAN.map((a) => ({
        ...a,
        company: req.company._id,
        createdBy: req.user._id,
      }));

      // Validar todos los documentos antes de insertar para evitar que
      // insertMany (ordered:false) omita cuentas inválidas en silencio.
      for (const data of accounts) {
        const doc = new Account(data);
        await doc.validate();
      }

      const created = await Account.insertMany(accounts, { ordered: true });
      if (created.length !== accounts.length) {
        return res.status(500).json({
          message: `Solo se crearon ${created.length} de ${accounts.length} cuentas del plan.`,
        });
      }

      log('info', `Plan NIIF creado para empresa ${shortId(req.company._id)}: ${created.length} cuentas`);

      res.status(201).json({
        message: `Plan de cuentas creado (${created.length} cuentas)`,
        count: created.length,
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({
          message: 'Algunas cuentas ya existían. Verifica el plan actual.',
        });
      }
      next(error);
    }
  }
);

// ─── POST / — Crear cuenta ───────────────────────────
// Solo owner, admin o accountant
router.post(
  '/',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      const { error, value } = createSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Verificar código duplicado (más claro que el 11000 de Mongo)
      const existing = await Account.findOne({
        company: req.company._id,
        code: value.code,
      });
      if (existing) {
        return res.status(400).json({
          message: `Ya existe una cuenta con el código ${value.code} ("${existing.name}")`,
        });
      }

      const account = await Account.create({
        ...value,
        company: req.company._id,
        createdBy: req.user._id,
      });

      log('info', `Cuenta creada: ${account.code} - ${account.name}`);
      res.status(201).json(account);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Ya existe una cuenta con ese código' });
      }
      next(error);
    }
  }
);

// ─── GET / — Listar con filtros ──────────────────────
router.get('/', async (req, res, next) => {
  try {
    const { type, active, search, level, isPostable, isSystem } = req.query;
    const filter = { company: req.company._id };
    if (type) filter.type = type;
    if (active !== undefined) filter.active = active === 'true';
    if (level) filter.level = parseInt(level);
    if (isPostable !== undefined) filter.isPostable = isPostable === 'true';
    if (isSystem !== undefined) filter.isSystem = isSystem === 'true';
    if (search) {
      const regex = safeRegex(search);
      filter.$or = [{ code: regex }, { name: regex }];
    }

    const accounts = await Account.find(filter).sort({ code: 1 }).lean();
    res.json(accounts);
  } catch (error) { next(error); }
});

// ─── GET /:id — Obtener una cuenta ───────────────────
router.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'ID inválido' });
    }
    const account = await Account.findOne({
      _id: req.params.id,
      company: req.company._id,
    });
    if (!account) return res.status(404).json({ message: 'Cuenta no encontrada' });
    res.json(account);
  } catch (error) { next(error); }
});

// ─── PUT /:id — Actualizar cuenta ────────────────────
// Solo owner, admin o accountant
router.put(
  '/:id',
  requireCompanyRole('admin', 'accountant'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const account = await Account.findOne({
        _id: req.params.id,
        company: req.company._id,
      });
      if (!account) return res.status(404).json({ message: 'Cuenta no encontrada' });

      const { error, value } = updateSchema.validate(req.body, { abortEarly: false });
      if (error) {
        return res.status(400).json({
          message: error.details.map((d) => d.message).join(' | '),
        });
      }

      // Validación: no permitir cambiar el `type` si la cuenta tiene movimientos
      if (value.type && value.type !== account.type) {
        const hasMovements = await JournalEntry.exists({
          company: req.company._id,
          'lines.account': account._id,
          status: 'posted',
        });
        if (hasMovements) {
          return res.status(400).json({
            message: 'No se puede cambiar el tipo de una cuenta con asientos contabilizados. Crea una cuenta nueva y reversa los asientos.',
          });
        }
      }

      // Validación: no permitir cambiar `isContraAccount` si tiene movimientos
      if (
        value.isContraAccount !== undefined &&
        value.isContraAccount !== account.isContraAccount
      ) {
        const hasMovements = await JournalEntry.exists({
          company: req.company._id,
          'lines.account': account._id,
          status: 'posted',
        });
        if (hasMovements) {
          return res.status(400).json({
            message: 'No se puede cambiar la naturaleza de contra-cuenta de una cuenta con movimientos.',
          });
        }
      }

      Object.assign(account, value);
      account.updatedBy = req.user._id;
      await account.save();

      log('info', `Cuenta actualizada: ${account.code} - ${account.name}`);
      res.json(account);
    } catch (error) { next(error); }
  }
);

// ─── DELETE /:id — Eliminar cuenta (con validaciones) ─
// Solo owner o admin
router.delete(
  '/:id',
  requireCompanyRole('admin'),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ message: 'ID inválido' });
      }

      const account = await Account.findOne({
        _id: req.params.id,
        company: req.company._id,
      });
      if (!account) return res.status(404).json({ message: 'Cuenta no encontrada' });

      // 1. No permitir eliminar cuentas del sistema
      if (account.isSystem) {
        return res.status(400).json({
          message: `La cuenta "${account.code} - ${account.name}" es del sistema y no se puede eliminar. Puedes desactivarla si no la usas.`,
        });
      }

      // 2. No permitir eliminar cuentas con movimientos
      const hasMovements = await JournalEntry.exists({
        company: req.company._id,
        'lines.account': account._id,
        status: { $in: ['posted', 'draft'] },
      });
      if (hasMovements) {
        return res.status(400).json({
          message: 'La cuenta tiene asientos contables asociados. Desactívala en lugar de eliminarla.',
        });
      }

      // 3. No permitir eliminar cuentas con hijos
      const hasChildren = await Account.exists({
        company: req.company._id,
        parentCode: account.code,
      });
      if (hasChildren) {
        return res.status(400).json({
          message: 'La cuenta tiene subcuentas asociadas. Elimínalas primero.',
        });
      }

      await account.deleteOne();
      log('info', `Cuenta eliminada: ${account.code} - ${account.name}`);
      res.json({ message: 'Cuenta eliminada' });
    } catch (error) { next(error); }
  }
);

module.exports = router;
module.exports.DEFAULT_PLAN = DEFAULT_PLAN;