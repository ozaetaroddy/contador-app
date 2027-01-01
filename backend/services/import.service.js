// services/import.service.js
// Importador genérico de Excel/CSV con plantillas, validación y vista previa.
// Cada entidad define sus columnas y un procesador que valida fila a fila
// (sin escribir en base de datos) y devuelve documentos listos para guardar.

const crypto = require('crypto');
const XLSX = require('xlsx');
const mongoose = require('mongoose');

const Product = require('../models/Product');
const Contact = require('../models/Contact');
const FixedAsset = require('../models/FixedAsset');
const Account = require('../models/Account');
const BankMovement = require('../models/BankMovement');
const Invoice = require('../models/Invoice');
const JournalEntry = require('../models/JournalEntry');

// ─────────────────────────────────────────────────────────────────────────────
// Utilidades de normalización y parseo
// ─────────────────────────────────────────────────────────────────────────────

const stripAccents = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const normKey = (value) =>
  stripAccents(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const cleanText = (value) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return Number.isInteger(value) ? String(value) : String(value);
  }
  return String(value).trim();
};

const isEmpty = (value) =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

function parseNumberValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value).trim().replace(/\s/g, '').replace(/\$/g, '').replace(/USD/gi, '');
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  s = s.replace(/[()]/g, '').replace(/^-/, '').replace(/\+/g, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
    else s = s.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

function parseDateValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number' && value > 0) {
    // Fecha serial de Excel (1900)
    if (value > 20000 && value < 80000) {
      const parsed = XLSX.SSF.parse_date_code(value);
      if (parsed) {
        const d = new Date(parsed.y, parsed.m - 1, parsed.d);
        return Number.isNaN(d.getTime()) ? null : d;
      }
    }
    return null;
  }
  const s = String(value).trim();
  if (!s) return null;

  let y; let m; let d;
  let match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if (match) {
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  } else {
    match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (match) {
      d = Number(match[1]); m = Number(match[2]); y = Number(match[3]);
    }
  }
  if (y !== undefined) {
    if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const date = new Date(y, m - 1, d);
    if (
      date.getFullYear() !== y ||
      date.getMonth() !== m - 1 ||
      date.getDate() !== d
    ) return null;
    return date;
  }
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function parseBooleanValue(value, defaultValue) {
  if (value === null || value === undefined || value === '') return { value: defaultValue };
  if (typeof value === 'boolean') return { value };
  if (typeof value === 'number') {
    if (value === 1) return { value: true };
    if (value === 0) return { value: false };
    return { error: true };
  }
  const s = normKey(value);
  if (['si', 's', 'true', '1', 'x', 'yes', 'verdadero', 'activo', 'activa'].includes(s)) return { value: true };
  if (['no', 'n', 'false', '0', 'falso', 'inactivo', 'inactiva'].includes(s)) return { value: false };
  return { error: true };
}

function toUpperText(value) {
  return cleanText(value).toUpperCase();
}

function uniqueName(prefix, index, existing) {
  let n = index;
  let candidate;
  do {
    candidate = `${prefix}-${String(n).padStart(5, '0')}`;
    n += 1;
  } while (existing.has(candidate));
  existing.add(candidate);
  return candidate;
}

function formatDocErrors(err) {
  if (!err) return ['Error de validación'];
  if (err.name === 'ValidationError' && err.errors) {
    const messages = Object.values(err.errors).map((e) => e.message);
    if (messages.length) return messages;
  }
  if (err.code === 11000) {
    return ['Ya existe un registro con el mismo valor único (código o número duplicado)'];
  }
  if (Array.isArray(err.errors) && err.errors.length) {
    return err.errors.map((e) => (typeof e === 'string' ? e : e.message));
  }
  return [err.message || 'Error de validación'];
}

async function validateDoc(doc) {
  try {
    await doc.validate();
    return [];
  } catch (err) {
    return formatDocErrors(err);
  }
}

const makeResult = (rowNumber, errors, data, extra = {}) => ({
  rowNumber,
  status: errors.length ? 'error' : 'valid',
  errors,
  data,
  ...extra,
});

// ─────────────────────────────────────────────────────────────────────────────
// Definición de entidades
// ─────────────────────────────────────────────────────────────────────────────

const PRODUCT_TYPE_MAP = {
  producto: 'product', product: 'product', articulo: 'product', bien: 'product',
  servicio: 'service', service: 'service',
  kit: 'kit', combo: 'kit', paquete: 'kit',
};

const PRODUCT_UNITS = [
  'Unidad', 'Caja', 'Paquete', 'Docena', 'Par',
  'Kilogramo', 'Gramo', 'Libra', 'Tonelada',
  'Litro', 'Mililitro', 'Galón',
  'Metro', 'Centímetro', 'Pulgada', 'Metro cuadrado',
  'Hora', 'Día', 'Servicio', 'Global',
];
const UNIT_ALIASES = {
  unidad: 'Unidad', unidades: 'Unidad', u: 'Unidad', und: 'Unidad', un: 'Unidad', unit: 'Unidad',
  caja: 'Caja', cajas: 'Caja',
  paquete: 'Paquete', paquetes: 'Paquete',
  docena: 'Docena', docenas: 'Docena',
  par: 'Par', pares: 'Par',
  kilogramo: 'Kilogramo', kilogramos: 'Kilogramo', kg: 'Kilogramo', kilo: 'Kilogramo', kilos: 'Kilogramo',
  gramo: 'Gramo', gramos: 'Gramo', g: 'Gramo', gr: 'Gramo',
  libra: 'Libra', libras: 'Libra', lb: 'Libra',
  tonelada: 'Tonelada', toneladas: 'Tonelada', ton: 'Tonelada',
  litro: 'Litro', litros: 'Litro', lt: 'Litro', l: 'Litro',
  mililitro: 'Mililitro', mililitros: 'Mililitro', ml: 'Mililitro',
  galon: 'Galón', galones: 'Galón', gal: 'Galón',
  metro: 'Metro', metros: 'Metro', m: 'Metro',
  centimetro: 'Centímetro', centimetros: 'Centímetro', cm: 'Centímetro',
  pulgada: 'Pulgada', pulgadas: 'Pulgada', in: 'Pulgada',
  metro_cuadrado: 'Metro cuadrado', metros_cuadrados: 'Metro cuadrado', m2: 'Metro cuadrado',
  hora: 'Hora', horas: 'Hora', h: 'Hora', hr: 'Hora',
  dia: 'Día', dias: 'Día',
  servicio: 'Servicio', servicios: 'Servicio',
  global: 'Global', lote: 'Global',
};

const CONTACT_TYPE_MAP = {
  cliente: 'client', client: 'client', clientes: 'client', c: 'client',
  proveedor: 'supplier', supplier: 'supplier', proveedores: 'supplier', p: 'supplier',
  ambos: 'both', both: 'both', cliente_y_proveedor: 'both', cliente_proveedor: 'both',
};

const TAX_TYPE_MAP = {
  '04': '04', ruc: '04',
  '05': '05', cedula: '05', ci: '05', cedula_identidad: '05',
  '06': '06', pasaporte: '06', pasaporte_extranjero: '06',
  '07': '07', consumidor_final: '07', cf: '07', consumidor: '07',
  '08': '08', exterior: '08', extranjero: '08',
  '09': '09', placa: '09',
};

const PAYMENT_METHOD_MAP = {
  efectivo: 'cash', cash: 'cash', contado: 'cash',
  transferencia: 'transfer', transfer: 'transfer', banco: 'transfer', deposito: 'transfer',
  tarjeta: 'card', card: 'card', tarjeta_de_credito: 'card', tarjeta_debito: 'card',
  credito: 'credit', credit: 'credit', credito_directo: 'credit',
  cheque: 'check', check: 'check',
  otro: 'other', other: 'other',
};

const FIXED_ASSET_CATEGORIES = [
  { value: 'edificaciones', aliases: ['edificaciones', 'edificacion', 'edificios', 'edificio'], life: 240, assetCode: '1.2.01' },
  { value: 'maquinaria', aliases: ['maquinaria', 'maquinarias', 'maquinaria y equipos', 'maquinaria_y_equipos', 'equipos'], life: 120, assetCode: '1.2.01' },
  { value: 'vehiculos', aliases: ['vehiculos', 'vehiculo', 'transporte'], life: 60, assetCode: '1.2.05' },
  { value: 'muebles', aliases: ['muebles', 'muebles y enseres', 'muebles_y_enseres', 'enseres'], life: 120, assetCode: '1.2.03' },
  { value: 'equipos_computo', aliases: ['equipos_computo', 'equipos de computo', 'equipos_de_computo', 'equipo de computo', 'computo', 'computacion', 'tecnologia'], life: 36, assetCode: '1.2.04' },
  { value: 'herramientas', aliases: ['herramientas', 'herramienta'], life: 60, assetCode: '1.2.01' },
  { value: 'otro', aliases: ['otro', 'otros', 'otros activos', 'otros_activos'], life: 120, assetCode: '1.2.01' },
];

const ACCOUNT_TYPE_MAP = {
  activo: 'activo', activos: 'activo', asset: 'activo',
  pasivo: 'pasivo', pasivos: 'pasivo', liability: 'pasivo',
  patrimonio: 'patrimonio', equity: 'patrimonio', capital: 'patrimonio',
  ingreso: 'ingreso', ingresos: 'ingreso', revenue: 'ingreso', income: 'ingreso',
  gasto: 'gasto', gastos: 'gasto', expense: 'gasto',
  costo: 'costo', costos: 'costo', cost: 'costo',
};

const DEFAULT_CATEGORY_META = { value: 'otro', life: 120, assetCode: '1.2.01' };

const ENTITIES = {
  products: {
    key: 'products',
    label: 'Productos e inventario',
    description: 'Importa tu catálogo con precios, IVA, unidades y stock inicial.',
    maxRows: 2000,
    notes: [
      'El código debe ser único por empresa; si ya existe se marcará como duplicado y no se sobrescribirá.',
      'El stock inicial se guarda como stock actual del producto.',
      'Las unidades válidas son: Unidad, Caja, Paquete, Docena, Par, Kilogramo, Gramo, Libra, Tonelada, Litro, Mililitro, Galón, Metro, Centímetro, Pulgada, Metro cuadrado, Hora, Día, Servicio y Global.',
    ],
    columns: [
      { key: 'codigo', header: 'Código', required: true, example: 'PROD-001', aliases: ['code', 'sku', 'cod'], hint: 'Letras, números, guiones, puntos y guión bajo.' },
      { key: 'nombre', header: 'Nombre', required: true, example: 'Cuaderno universitario', aliases: ['name', 'producto'], hint: 'Nombre del producto o servicio.' },
      { key: 'tipo', header: 'Tipo', example: 'Producto', aliases: ['type'], hint: 'Producto, Servicio o Kit.' },
      { key: 'categoria', header: 'Categoría', example: 'Papelería', aliases: ['category'], hint: 'Categoría libre (por defecto General).' },
      { key: 'unidad', header: 'Unidad', example: 'Unidad', aliases: ['unit', 'medida'], hint: 'Unidad de medida.' },
      { key: 'precio', header: 'Precio', example: '2.50', aliases: ['price', 'precio_venta', 'pvp'], hint: 'Precio unitario sin IVA (USD).' },
      { key: 'costo', header: 'Costo', example: '1.20', aliases: ['cost', 'unitcost', 'costo_unitario'], hint: 'Costo unitario (USD).' },
      { key: 'iva', header: 'IVA %', example: '15', aliases: ['taxrate', 'tasa_iva', 'tarifa_iva'], hint: 'Tarifa de IVA (0 a 100). Por defecto 15.' },
      { key: 'stock', header: 'Stock inicial', example: '100', aliases: ['stock_inicial', 'cantidad', 'existencia'], hint: 'Cantidad inicial en inventario.' },
      { key: 'stock_minimo', header: 'Stock mínimo', example: '10', aliases: ['minstock', 'stock_min'], hint: 'Alerta de stock bajo.' },
      { key: 'codigo_barras', header: 'Código de barras', example: '7501234567890', aliases: ['barcode', 'barras', 'ean', 'upc'], hint: 'Opcional.' },
      { key: 'marca', header: 'Marca', example: 'Norma', aliases: ['brand'], hint: 'Opcional.' },
      { key: 'descripcion', header: 'Descripción', example: 'Cuaderno de 100 hojas', aliases: ['description', 'detalle'], hint: 'Opcional.' },
      { key: 'activo', header: 'Activo', example: 'Sí', aliases: ['active', 'estado'], hint: 'Sí/No. Por defecto Sí.' },
    ],
    async process(rawRows, ctx) {
      const existing = await Product.find({ company: ctx.company._id }).select('code').lean();
      const existingCodes = new Set(existing.map((p) => String(p.code || '').toUpperCase()));
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        const code = toUpperText(v.codigo);
        const name = cleanText(v.nombre);

        if (!code) errors.push('El código es obligatorio.');
        else if (!/^[A-Z0-9_.-]+$/.test(code)) errors.push('El código solo admite letras, números, guiones, puntos y guión bajo.');
        else if (code.length > 50) errors.push('El código no puede exceder 50 caracteres.');
        if (!name) errors.push('El nombre es obligatorio.');
        else if (name.length > 200) errors.push('El nombre no puede exceder 200 caracteres.');

        let duplicate = false;
        if (code && !errors.length) {
          if (seen.has(code)) {
            duplicate = true;
            errors.push(`El código ${code} está repetido en el archivo.`);
          } else if (existingCodes.has(code)) {
            duplicate = true;
            errors.push(`Ya existe un producto con el código ${code}.`);
          }
          seen.add(code);
        }

        let type = 'product';
        if (!isEmpty(v.tipo)) {
          const mapped = PRODUCT_TYPE_MAP[normKey(v.tipo)];
          if (!mapped) errors.push(`Tipo inválido: "${cleanText(v.tipo)}". Usa Producto, Servicio o Kit.`);
          else type = mapped;
        }

        let unit = 'Unidad';
        if (!isEmpty(v.unidad)) {
          const mapped = UNIT_ALIASES[normKey(v.unidad)];
          if (!mapped) errors.push(`Unidad inválida: "${cleanText(v.unidad)}".`);
          else unit = mapped;
        }

        const price = isEmpty(v.precio) ? 0 : parseNumberValue(v.precio);
        if (price === null) errors.push(`Precio inválido: "${cleanText(v.precio)}".`);
        else if (price < 0) errors.push('El precio no puede ser negativo.');
        const cost = isEmpty(v.costo) ? 0 : parseNumberValue(v.costo);
        if (cost === null) errors.push(`Costo inválido: "${cleanText(v.costo)}".`);
        else if (cost < 0) errors.push('El costo no puede ser negativo.');
        const taxRate = isEmpty(v.iva) ? 15 : parseNumberValue(v.iva);
        if (taxRate === null || taxRate < 0 || taxRate > 100) errors.push('El IVA debe ser un número entre 0 y 100.');
        const stock = isEmpty(v.stock) ? 0 : parseNumberValue(v.stock);
        if (stock === null) errors.push(`Stock inicial inválido: "${cleanText(v.stock)}".`);
        const minStock = isEmpty(v.stock_minimo) ? 0 : parseNumberValue(v.stock_minimo);
        if (minStock === null || minStock < 0) errors.push('El stock mínimo debe ser un número mayor o igual a 0.');
        const activeRes = parseBooleanValue(v.activo, true);
        if (activeRes.error) errors.push('El campo Activo debe ser Sí o No.');

        const data = {
          codigo: code,
          nombre: name,
          categoria: cleanText(v.categoria) || 'General',
          precio: price === null ? cleanText(v.precio) : price.toFixed(2),
          stock: stock === null ? cleanText(v.stock) : String(stock),
        };

        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new Product({
          company: ctx.company._id,
          code,
          name,
          type,
          category: cleanText(v.categoria) || 'General',
          unit,
          price,
          unitCost: cost,
          taxRate,
          stock,
          minStock,
          barcode: cleanText(v.codigo_barras) || undefined,
          brand: cleanText(v.marca) || undefined,
          description: cleanText(v.descripcion) || undefined,
          active: activeRes.value,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
        if (docErrors.length && duplicate) {
          results[results.length - 1].status = 'duplicate';
        }
      }
      return results;
    },
  },

  contacts: {
    key: 'contacts',
    label: 'Contactos (clientes y proveedores)',
    description: 'Importa clientes y proveedores con su identificación fiscal y datos de contacto.',
    maxRows: 2000,
    notes: [
      'La identificación (RUC o cédula) debe ser única por empresa y válida según el SRI.',
      'Si omites tipo e identificación, el contacto se registra como Consumidor final.',
      'Tipos de identificación admitidos: RUC, Cédula, Pasaporte, Consumidor final, Exterior y Placa.',
    ],
    columns: [
      { key: 'nombre', header: 'Nombre', required: true, example: 'Distribuidora Andina S.A.', aliases: ['name', 'razon_social', 'razon social'], hint: 'Razón social o nombre completo.' },
      { key: 'tipo', header: 'Tipo', example: 'Cliente', aliases: ['type'], hint: 'Cliente, Proveedor o Ambos. Por defecto Cliente.' },
      { key: 'tipo_identificacion', header: 'Tipo de identificación', example: 'RUC', aliases: ['tipo_id', 'tax_type', 'tipo identificación'], hint: 'RUC, Cédula, Pasaporte, Consumidor final, Exterior o Placa.' },
      { key: 'identificacion', header: 'Identificación', example: '1791251237001', aliases: ['tax_id', 'taxid', 'ruc', 'cedula', 'documento', 'numero_identificacion'], hint: 'RUC (13 dígitos) o cédula (10 dígitos).' },
      { key: 'nombre_comercial', header: 'Nombre comercial', example: 'Andina', aliases: ['trade_name', 'tradename'], hint: 'Opcional.' },
      { key: 'email', header: 'Email', example: 'ventas@andina.ec', aliases: ['correo', 'e_mail', 'mail'], hint: 'Opcional.' },
      { key: 'telefono', header: 'Teléfono', example: '023456789', aliases: ['phone', 'telefono_fijo'], hint: 'Opcional.' },
      { key: 'celular', header: 'Celular', example: '0991234567', aliases: ['mobile', 'movil'], hint: 'Opcional.' },
      { key: 'direccion', header: 'Dirección', example: 'Av. Amazonas N34-12, Quito', aliases: ['address', 'direccion_principal'], hint: 'Opcional.' },
      { key: 'persona_contacto', header: 'Persona de contacto', example: 'María López', aliases: ['contact_person', 'contacto'], hint: 'Opcional.' },
      { key: 'categoria', header: 'Categoría', example: 'Mayorista', aliases: ['category'], hint: 'Opcional (por defecto General).' },
      { key: 'limite_credito', header: 'Límite de crédito', example: '5000', aliases: ['credit_limit', 'cupo'], hint: 'Opcional (USD).' },
      { key: 'dias_credito', header: 'Días de crédito', example: '30', aliases: ['credit_days', 'plazo'], hint: 'Opcional (0 a 365).' },
      { key: 'agente_retencion', header: 'Agente de retención', example: 'No', aliases: ['is_retention_agent', 'agente de retencion'], hint: 'Sí/No. Por defecto No.' },
      { key: 'rimpe', header: 'RIMPE', example: 'No', aliases: ['is_rimpe'], hint: 'Sí/No. Por defecto No.' },
      { key: 'notas', header: 'Notas', example: '', aliases: ['notes'], hint: 'Opcional.' },
      { key: 'activo', header: 'Activo', example: 'Sí', aliases: ['active', 'estado'], hint: 'Sí/No. Por defecto Sí.' },
    ],
    async process(rawRows, ctx) {
      const existing = await Contact.find({ company: ctx.company._id }).select('taxId').lean();
      const existingIds = new Set(existing.map((c) => String(c.taxId || '')).filter(Boolean));
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        const name = cleanText(v.nombre);
        if (!name) errors.push('El nombre es obligatorio.');
        else if (name.length < 2 || name.length > 200) errors.push('El nombre debe tener entre 2 y 200 caracteres.');

        let type = 'client';
        if (!isEmpty(v.tipo)) {
          const mapped = CONTACT_TYPE_MAP[normKey(v.tipo)];
          if (!mapped) errors.push(`Tipo de contacto inválido: "${cleanText(v.tipo)}". Usa Cliente, Proveedor o Ambos.`);
          else type = mapped;
        }

        let taxType = '';
        if (!isEmpty(v.tipo_identificacion)) {
          const rawType = cleanText(v.tipo_identificacion);
          const mapped = TAX_TYPE_MAP[rawType] || TAX_TYPE_MAP[normKey(rawType)];
          if (!mapped) errors.push(`Tipo de identificación inválido: "${rawType}".`);
          else taxType = mapped;
        }

        let taxId = cleanText(v.identificacion).replace(/\s/g, '');
        if (!taxType) {
          if (!taxId) taxType = '07';
          else if (taxId.length === 13) taxType = '04';
          else if (taxId.length === 10) taxType = '05';
          else taxType = '06';
        }
        if (taxType === '07') taxId = '9999999999999';
        if (taxType !== '07' && !taxId) {
          errors.push('La identificación es obligatoria para el tipo seleccionado.');
        }
        // Autocorregir cuando el tipo no coincide con la longitud (RUC ↔ cédula)
        if (taxType !== '07' && (taxType === '04' || taxType === '05')) {
          const digits = taxId.replace(/\D/g, '');
          if (digits.length === 10 && taxType === '04') taxType = '05';
          else if (digits.length === 13 && taxType === '05') taxType = '04';
          taxId = digits || taxId;
        }

        let duplicate = false;
        if (taxId && !errors.length) {
          if (seen.has(taxId)) {
            duplicate = true;
            errors.push(`La identificación ${taxId} está repetida en el archivo.`);
          } else if (existingIds.has(taxId)) {
            duplicate = true;
            errors.push(`Ya existe un contacto con la identificación ${taxId}.`);
          }
          seen.add(taxId);
        }

        const email = cleanText(v.email).toLowerCase();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('El email no es válido.');
        const creditLimit = isEmpty(v.limite_credito) ? 0 : parseNumberValue(v.limite_credito);
        if (creditLimit === null || creditLimit < 0) errors.push('El límite de crédito debe ser un número mayor o igual a 0.');
        const creditDays = isEmpty(v.dias_credito) ? 0 : parseNumberValue(v.dias_credito);
        if (creditDays === null || creditDays < 0 || creditDays > 365 || !Number.isInteger(creditDays)) {
          errors.push('Los días de crédito deben ser un entero entre 0 y 365.');
        }
        const retentionRes = parseBooleanValue(v.agente_retencion, false);
        if (retentionRes.error) errors.push('El campo Agente de retención debe ser Sí o No.');
        const rimpeRes = parseBooleanValue(v.rimpe, false);
        if (rimpeRes.error) errors.push('El campo RIMPE debe ser Sí o No.');
        const activeRes = parseBooleanValue(v.activo, true);
        if (activeRes.error) errors.push('El campo Activo debe ser Sí o No.');

        const data = {
          nombre: name,
          tipo: type === 'client' ? 'Cliente' : type === 'supplier' ? 'Proveedor' : 'Ambos',
          identificacion: taxId,
        };

        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new Contact({
          company: ctx.company._id,
          name,
          tradeName: cleanText(v.nombre_comercial) || undefined,
          type,
          taxType,
          taxId,
          email: email || undefined,
          phone: cleanText(v.telefono) || undefined,
          mobile: cleanText(v.celular) || undefined,
          contactPerson: cleanText(v.persona_contacto) || undefined,
          address: cleanText(v.direccion) || undefined,
          category: cleanText(v.categoria) || 'General',
          creditLimit,
          creditDays,
          isRetentionAgent: retentionRes.value,
          isRimpe: rimpeRes.value,
          rimpeType: rimpeRes.value ? 'emprendedor' : 'ninguno',
          notes: cleanText(v.notas) || undefined,
          active: activeRes.value,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
        if (docErrors.length && duplicate) results[results.length - 1].status = 'duplicate';
      }
      return results;
    },
  },

  fixed_assets: {
    key: 'fixed_assets',
    label: 'Activos fijos',
    description: 'Importa activos fijos con su costo, vida útil y cuentas contables.',
    maxRows: 1000,
    notes: [
      'Las cuentas contables se referencian por código y deben existir en la empresa (puedes importarlas antes en Plan de cuentas).',
      'Si no indicas cuenta de activo se usa la sugerida según la categoría; depreciación acumulada: 1.2.02; gasto: 6.1.11.',
      'Categorías válidas: edificaciones, maquinaria, vehiculos, muebles, equipos_computo, herramientas, otro.',
    ],
    columns: [
      { key: 'codigo', header: 'Código', required: true, example: 'AF-001', aliases: ['code', 'cod'], hint: 'Código único del activo (máx. 30).' },
      { key: 'nombre', header: 'Nombre', required: true, example: 'Laptop Dell Latitude', aliases: ['name'], hint: 'Nombre del activo.' },
      { key: 'categoria', header: 'Categoría', example: 'Equipos de cómputo', aliases: ['category'], hint: 'Categoría del activo.' },
      { key: 'fecha_adquisicion', header: 'Fecha de adquisición', required: true, example: '15/03/2025', aliases: ['acquisition_date', 'fecha_adquisicion'], hint: 'DD/MM/AAAA o AAAA-MM-DD.' },
      { key: 'fecha_servicio', header: 'Fecha de puesta en servicio', example: '15/03/2025', aliases: ['in_service_date', 'fecha_servicio'], hint: 'Si se omite se usa la fecha de adquisición.' },
      { key: 'costo', header: 'Costo de adquisición', required: true, example: '950.00', aliases: ['acquisition_cost', 'costo'], hint: 'Mayor a 0 (USD).' },
      { key: 'valor_residual', header: 'Valor residual', example: '0', aliases: ['residual_value', 'residual'], hint: 'Menor que el costo. Por defecto 0.' },
      { key: 'vida_util_meses', header: 'Vida útil (meses)', required: true, example: '36', aliases: ['useful_life_months', 'vida_util'], hint: 'Entero entre 1 y 1200.' },
      { key: 'ubicacion', header: 'Ubicación', example: 'Oficina matriz', aliases: ['location'], hint: 'Opcional.' },
      { key: 'responsable', header: 'Responsable', example: 'Ana Pérez', aliases: ['responsible'], hint: 'Opcional.' },
      { key: 'serie', header: 'Número de serie', example: 'SN-12345', aliases: ['serial_number', 'serie'], hint: 'Opcional.' },
      { key: 'proveedor', header: 'Proveedor', example: 'TecnoStore S.A.', aliases: ['supplier_name', 'proveedor'], hint: 'Opcional.' },
      { key: 'referencia_factura', header: 'Referencia de factura', example: '001-001-000000123', aliases: ['invoice_reference'], hint: 'Opcional.' },
      { key: 'cuenta_activo', header: 'Cuenta de activo', example: '1.2.04', aliases: ['asset_account', 'cuenta_activo'], hint: 'Código de cuenta.' },
      { key: 'cuenta_depreciacion', header: 'Cuenta de depreciación acumulada', example: '1.2.02', aliases: ['accumulated_account', 'cuenta_depreciacion'], hint: 'Código de cuenta.' },
      { key: 'cuenta_gasto', header: 'Cuenta de gasto', example: '6.1.11', aliases: ['expense_account', 'cuenta_gasto'], hint: 'Código de cuenta.' },
      { key: 'notas', header: 'Notas', example: '', aliases: ['notes'], hint: 'Opcional.' },
    ],
    async process(rawRows, ctx) {
      const [existing, accounts] = await Promise.all([
        FixedAsset.find({ company: ctx.company._id }).select('code').lean(),
        Account.find({ company: ctx.company._id }).select('code name').lean(),
      ]);
      const existingCodes = new Set(existing.map((a) => String(a.code || '').toUpperCase()));
      const accountMap = new Map(accounts.map((a) => [String(a.code), a]));
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        const code = toUpperText(v.codigo);
        const name = cleanText(v.nombre);
        if (!code) errors.push('El código es obligatorio.');
        else if (code.length > 30) errors.push('El código no puede exceder 30 caracteres.');
        if (!name) errors.push('El nombre es obligatorio.');

        let duplicate = false;
        if (code && !errors.length) {
          if (seen.has(code)) {
            duplicate = true;
            errors.push(`El código ${code} está repetido en el archivo.`);
          } else if (existingCodes.has(code)) {
            duplicate = true;
            errors.push(`Ya existe un activo con el código ${code}.`);
          }
          seen.add(code);
        }

        let categoryMeta = DEFAULT_CATEGORY_META;
        if (!isEmpty(v.categoria)) {
          const nk = normKey(v.categoria);
          const found = FIXED_ASSET_CATEGORIES.find(
            (c) => c.value === nk || c.aliases.includes(nk) || c.aliases.includes(stripAccents(nk))
          );
          if (!found) {
            errors.push(`Categoría inválida: "${cleanText(v.categoria)}".`);
          } else {
            categoryMeta = found;
          }
        }

        const acquisitionDate = parseDateValue(v.fecha_adquisicion);
        if (!acquisitionDate) errors.push(`Fecha de adquisición inválida: "${cleanText(v.fecha_adquisicion)}".`);
        let inServiceDate = acquisitionDate;
        if (!isEmpty(v.fecha_servicio)) {
          inServiceDate = parseDateValue(v.fecha_servicio);
          if (!inServiceDate) errors.push(`Fecha de puesta en servicio inválida: "${cleanText(v.fecha_servicio)}".`);
        }

        const cost = parseNumberValue(v.costo);
        if (cost === null || cost <= 0) errors.push('El costo de adquisición debe ser un número mayor a 0.');
        const residual = isEmpty(v.valor_residual) ? 0 : parseNumberValue(v.valor_residual);
        if (residual === null || residual < 0) errors.push('El valor residual debe ser un número mayor o igual a 0.');
        else if (cost !== null && residual >= cost) errors.push('El valor residual debe ser menor que el costo de adquisición.');

        const life = parseNumberValue(v.vida_util_meses);
        if (life === null || !Number.isInteger(life) || life < 1 || life > 1200) {
          errors.push('La vida útil en meses debe ser un entero entre 1 y 1200.');
        }

        const assetCode = cleanText(v.cuenta_activo) || categoryMeta.assetCode;
        const accumulatedCode = cleanText(v.cuenta_depreciacion) || '1.2.02';
        const expenseCode = cleanText(v.cuenta_gasto) || '6.1.11';
        const assetAccount = accountMap.get(assetCode);
        const accumulatedAccount = accountMap.get(accumulatedCode);
        const expenseAccount = accountMap.get(expenseCode);
        if (!assetAccount) errors.push(`No existe la cuenta contable ${assetCode}. Créala o impórtala primero.`);
        if (!accumulatedAccount) errors.push(`No existe la cuenta contable ${accumulatedCode}. Créala o impórtala primero.`);
        if (!expenseAccount) errors.push(`No existe la cuenta contable ${expenseCode}. Créala o impórtala primero.`);

        const data = {
          codigo: code,
          nombre: name,
          categoria: categoryMeta.value,
          costo: cost === null ? cleanText(v.costo) : cost.toFixed(2),
          vida_util_meses: life === null ? cleanText(v.vida_util_meses) : String(life),
        };

        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new FixedAsset({
          company: ctx.company._id,
          code,
          name,
          description: cleanText(v.descripcion) || undefined,
          category: categoryMeta.value,
          location: cleanText(v.ubicacion),
          responsible: cleanText(v.responsable),
          serialNumber: cleanText(v.serie),
          supplierName: cleanText(v.proveedor),
          invoiceReference: cleanText(v.referencia_factura),
          acquisitionDate,
          inServiceDate,
          acquisitionCost: cost,
          residualValue: residual,
          usefulLifeMonths: life,
          assetAccount: assetAccount._id,
          accumulatedAccount: accumulatedAccount._id,
          expenseAccount: expenseAccount._id,
          notes: cleanText(v.notas),
          createdBy: ctx.user._id,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
        if (docErrors.length && duplicate) results[results.length - 1].status = 'duplicate';
      }
      return results;
    },
  },

  accounts: {
    key: 'accounts',
    label: 'Plan de cuentas',
    description: 'Importa cuentas contables jerárquicas con su código y tipo.',
    maxRows: 2000,
    notes: [
      'El código debe ser numérico separado por puntos (ej.: 1, 1.1, 1.1.01).',
      'La naturaleza (deudora/acreedora), el nivel y si es postable se calculan automáticamente.',
      'Los códigos de grupo (nivel 1 y 2) no permiten asientos directos.',
    ],
    columns: [
      { key: 'codigo', header: 'Código', required: true, example: '1.1.01', aliases: ['code', 'cod'], hint: 'Numérico separado por puntos.' },
      { key: 'nombre', header: 'Nombre', required: true, example: 'Caja', aliases: ['name'], hint: 'Nombre de la cuenta.' },
      { key: 'tipo', header: 'Tipo', required: true, example: 'Activo', aliases: ['type'], hint: 'Activo, Pasivo, Patrimonio, Ingreso, Gasto o Costo.' },
      { key: 'contra_cuenta', header: 'Contra cuenta', example: 'No', aliases: ['is_contra_account', 'contracuenta'], hint: 'Sí/No. Por defecto No.' },
      { key: 'descripcion', header: 'Descripción', example: 'Efectivo en caja general', aliases: ['description'], hint: 'Opcional.' },
      { key: 'activa', header: 'Activa', example: 'Sí', aliases: ['active', 'activo', 'estado'], hint: 'Sí/No. Por defecto Sí.' },
    ],
    async process(rawRows, ctx) {
      const existing = await Account.find({ company: ctx.company._id }).select('code').lean();
      const existingCodes = new Set(existing.map((a) => String(a.code)));
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        const code = cleanText(v.codigo).replace(/\s/g, '');
        const name = cleanText(v.nombre);
        if (!code) errors.push('El código es obligatorio.');
        else if (!/^[0-9]+(\.[0-9]+)*$/.test(code)) errors.push('El código debe ser numérico separado por puntos (ej: 1.1.01).');
        else if (code.length > 20) errors.push('El código no puede exceder 20 caracteres.');
        if (!name) errors.push('El nombre es obligatorio.');
        else if (name.length < 2 || name.length > 200) errors.push('El nombre debe tener entre 2 y 200 caracteres.');

        let duplicate = false;
        if (code && !errors.length) {
          if (seen.has(code)) {
            duplicate = true;
            errors.push(`El código ${code} está repetido en el archivo.`);
          } else if (existingCodes.has(code)) {
            duplicate = true;
            errors.push(`Ya existe una cuenta con el código ${code}.`);
          }
          seen.add(code);
        }

        let type = '';
        if (!isEmpty(v.tipo)) {
          const mapped = ACCOUNT_TYPE_MAP[normKey(v.tipo)];
          if (!mapped) errors.push(`Tipo de cuenta inválido: "${cleanText(v.tipo)}".`);
          else type = mapped;
        } else {
          errors.push('El tipo es obligatorio (Activo, Pasivo, Patrimonio, Ingreso, Gasto o Costo).');
        }

        const contraRes = parseBooleanValue(v.contra_cuenta, false);
        if (contraRes.error) errors.push('El campo Contra cuenta debe ser Sí o No.');
        const activeRes = parseBooleanValue(v.activa, true);
        if (activeRes.error) errors.push('El campo Activa debe ser Sí o No.');

        const data = { codigo: code, nombre: name, tipo: type || cleanText(v.tipo) };
        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new Account({
          company: ctx.company._id,
          code,
          name,
          type,
          isContraAccount: contraRes.value,
          description: cleanText(v.descripcion) || undefined,
          active: activeRes.value,
          createdBy: ctx.user._id,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
        if (docErrors.length && duplicate) results[results.length - 1].status = 'duplicate';
      }
      return results;
    },
  },

  bank_movements: {
    key: 'bank_movements',
    label: 'Movimientos bancarios',
    description: 'Importa entradas y salidas de dinero desde tu extracto bancario.',
    maxRows: 3000,
    notes: [
      'El monto siempre es positivo; el tipo (Crédito/Débito) define si es entrada o salida. Si el monto es negativo se toma como débito.',
      'Los movimientos quedan sin conciliar para que los cruces con facturas después.',
      'Se marcan como duplicados los movimientos repetidos dentro del mismo archivo.',
    ],
    columns: [
      { key: 'fecha', header: 'Fecha', required: true, example: '15/03/2025', aliases: ['date', 'fecha_movimiento'], hint: 'DD/MM/AAAA o AAAA-MM-DD.' },
      { key: 'descripcion', header: 'Descripción', required: true, example: 'Transferencia cliente ABC', aliases: ['description', 'detalle', 'concepto'], hint: 'Descripción del movimiento.' },
      { key: 'monto', header: 'Monto', required: true, example: '1250.00', aliases: ['amount', 'valor', 'importe'], hint: 'Monto en USD (puede ser negativo para débitos).' },
      { key: 'tipo', header: 'Tipo', example: 'Crédito', aliases: ['type'], hint: 'Crédito (entrada) o Débito (salida).' },
      { key: 'referencia', header: 'Referencia', example: 'TRF-9981', aliases: ['reference', 'ref'], hint: 'Opcional.' },
      { key: 'categoria', header: 'Categoría', example: 'Cobros', aliases: ['category'], hint: 'Opcional.' },
      { key: 'notas', header: 'Notas', example: '', aliases: ['notes'], hint: 'Opcional.' },
      { key: 'saldo', header: 'Saldo', example: '5400.00', aliases: ['balance'], hint: 'Saldo después del movimiento (opcional).' },
    ],
    async process(rawRows, ctx) {
      const importBatch = crypto.randomUUID();
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        const date = parseDateValue(v.fecha);
        if (!date) errors.push(`Fecha inválida: "${cleanText(v.fecha)}".`);
        const description = cleanText(v.descripcion);
        if (!description) errors.push('La descripción es obligatoria.');
        else if (description.length > 500) errors.push('La descripción no puede exceder 500 caracteres.');
        const rawAmount = parseNumberValue(v.monto);
        if (rawAmount === null) errors.push(`Monto inválido: "${cleanText(v.monto)}".`);
        else if (rawAmount === 0) errors.push('El monto no puede ser cero.');

        let type = null;
        if (!isEmpty(v.tipo)) {
          const nk = normKey(v.tipo);
          if (['credito', 'credit', 'ingreso', 'entrada', 'deposito', 'abono'].includes(nk)) type = 'credit';
          else if (['debito', 'debit', 'egreso', 'salida', 'retiro', 'cargo'].includes(nk)) type = 'debit';
          else errors.push(`Tipo inválido: "${cleanText(v.tipo)}". Usa Crédito o Débito.`);
        }
        if (rawAmount !== null && rawAmount < 0) type = 'debit';
        if (!type) type = 'credit';
        const amount = rawAmount === null ? null : Math.abs(rawAmount);

        const balance = isEmpty(v.saldo) ? undefined : parseNumberValue(v.saldo);
        if (!isEmpty(v.saldo) && balance === null) errors.push('El saldo debe ser un número.');

        let duplicate = false;
        if (!errors.length) {
          const key = `${date.toISOString().slice(0, 10)}|${description.toLowerCase()}|${amount.toFixed(2)}|${type}`;
          if (seen.has(key)) {
            duplicate = true;
            errors.push('Movimiento repetido en el archivo (misma fecha, descripción, monto y tipo).');
          }
          seen.add(key);
        }

        const data = {
          fecha: date ? date.toISOString().slice(0, 10) : cleanText(v.fecha),
          descripcion: description,
          monto: amount === null ? cleanText(v.monto) : amount.toFixed(2),
          tipo: type === 'credit' ? 'Crédito' : 'Débito',
        };
        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new BankMovement({
          company: ctx.company._id,
          date,
          description,
          amount,
          type,
          reference: cleanText(v.referencia) || undefined,
          category: cleanText(v.categoria) || undefined,
          notes: cleanText(v.notas) || undefined,
          balance,
          source: 'csv',
          importBatch,
          sourceFile: ctx.fileName || undefined,
          importedAt: new Date(),
          importedBy: ctx.user._id,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
      }
      return results;
    },
  },

  invoices: {
    key: 'invoices',
    label: 'Facturas (ventas y compras)',
    description: 'Importa facturas históricas simples (un ítem por factura).',
    maxRows: 1000,
    notes: [
      'Cada fila crea una factura con un solo ítem. El contacto debe existir previamente en Contactos.',
      'Las facturas se importan como borrador, sin envío al SRI ni asiento contable automático.',
      'Los totales (subtotal, IVA y total) se recalculan automáticamente a partir de cantidad, precio, descuento e IVA.',
      'El número de factura debe ser único en la empresa.',
    ],
    columns: [
      { key: 'tipo', header: 'Tipo', required: true, example: 'Venta', aliases: ['type'], hint: 'Venta o Compra.' },
      { key: 'numero', header: 'Número', required: true, example: '001-001-000000101', aliases: ['number', 'num', 'factura'], hint: 'Número único (máx. 20 caracteres).' },
      { key: 'fecha', header: 'Fecha', required: true, example: '15/03/2025', aliases: ['date'], hint: 'DD/MM/AAAA o AAAA-MM-DD.' },
      { key: 'contacto', header: 'Contacto', required: true, example: '1791251237001', aliases: ['identificacion_contacto', 'contacto_identificacion', 'ruc', 'cliente', 'proveedor'], hint: 'Identificación o nombre exacto de un contacto registrado.' },
      { key: 'descripcion', header: 'Descripción del ítem', required: true, example: 'Servicio de consultoría', aliases: ['description', 'detalle'], hint: 'Descripción del producto o servicio.' },
      { key: 'cantidad', header: 'Cantidad', example: '1', aliases: ['quantity', 'qty'], hint: 'Mayor a 0. Por defecto 1.' },
      { key: 'precio_unitario', header: 'Precio unitario', required: true, example: '100.00', aliases: ['unit_price', 'precio', 'precio_unit'], hint: 'Precio sin IVA (USD).' },
      { key: 'descuento', header: 'Descuento', example: '0', aliases: ['discount'], hint: 'Descuento en USD de la línea. Por defecto 0.' },
      { key: 'iva', header: 'IVA %', example: '15', aliases: ['tax_rate', 'tarifa_iva', 'iva_porcentaje'], hint: 'Tarifa de IVA (0 a 100). Por defecto 15.' },
      { key: 'forma_pago', header: 'Forma de pago', example: 'Transferencia', aliases: ['payment_method', 'pago'], hint: 'Efectivo, Transferencia, Tarjeta, Crédito, Cheque u Otro.' },
      { key: 'plazo_dias', header: 'Plazo (días)', example: '0', aliases: ['payment_terms', 'dias_credito'], hint: 'Días de crédito (0 a 365).' },
      { key: 'vencimiento', header: 'Fecha de vencimiento', example: '', aliases: ['due_date', 'vencimiento'], hint: 'Opcional; debe ser igual o posterior a la fecha.' },
      { key: 'moneda', header: 'Moneda', example: 'USD', aliases: ['currency'], hint: 'Código de 3 letras. Por defecto USD.' },
      { key: 'notas', header: 'Notas', example: '', aliases: ['notes'], hint: 'Opcional.' },
    ],
    async process(rawRows, ctx) {
      const [contacts, existing] = await Promise.all([
        Contact.find({ company: ctx.company._id }).select('_id name tradeName taxId taxType email address phone').lean(),
        Invoice.find({ company: ctx.company._id }).select('number').lean(),
      ]);
      const contactByTax = new Map();
      const contactsByName = new Map();
      contacts.forEach((c) => {
        if (c.taxId) contactByTax.set(String(c.taxId), c);
        const key = stripAccents(String(c.name || '').trim().toLowerCase());
        if (key) {
          if (!contactsByName.has(key)) contactsByName.set(key, []);
          contactsByName.get(key).push(c);
        }
      });
      const existingNumbers = new Set(existing.map((i) => String(i.number || '').toUpperCase()));
      const seen = new Set();
      const results = [];

      for (const row of rawRows) {
        const v = row.values;
        const errors = [];
        let type = '';
        if (!isEmpty(v.tipo)) {
          const nk = normKey(v.tipo);
          if (['venta', 'sale', 'factura_venta', 'salida'].includes(nk)) type = 'sale';
          else if (['compra', 'purchase', 'factura_compra', 'entrada'].includes(nk)) type = 'purchase';
          else errors.push(`Tipo inválido: "${cleanText(v.tipo)}". Usa Venta o Compra.`);
        } else {
          errors.push('El tipo es obligatorio (Venta o Compra).');
        }

        const number = cleanText(v.numero);
        if (!number) errors.push('El número de factura es obligatorio.');
        else if (number.length > 20) errors.push('El número no puede exceder 20 caracteres.');

        let duplicate = false;
        if (number && !errors.length) {
          const upper = number.toUpperCase();
          if (seen.has(upper)) {
            duplicate = true;
            errors.push(`El número ${number} está repetido en el archivo.`);
          } else if (existingNumbers.has(upper)) {
            duplicate = true;
            errors.push(`Ya existe una factura con el número ${number}.`);
          }
          seen.add(upper);
        }

        const date = parseDateValue(v.fecha);
        if (!date) errors.push(`Fecha inválida: "${cleanText(v.fecha)}".`);

        const rawContact = cleanText(v.contacto);
        let contact = null;
        if (!rawContact) {
          errors.push('El contacto es obligatorio.');
        } else {
          contact = contactByTax.get(rawContact) || null;
          if (!contact) {
            const byName = contactsByName.get(stripAccents(rawContact.toLowerCase()));
            if (byName?.length === 1) contact = byName[0];
            else if (byName?.length > 1) errors.push(`Hay varios contactos con el nombre "${rawContact}". Usa su identificación.`);
          }
          if (!contact) errors.push(`No existe el contacto "${rawContact}". Impórtalo primero en Contactos.`);
        }

        const description = cleanText(v.descripcion);
        if (!description) errors.push('La descripción del ítem es obligatoria.');
        else if (description.length > 300) errors.push('La descripción no puede exceder 300 caracteres.');
        const quantity = isEmpty(v.cantidad) ? 1 : parseNumberValue(v.cantidad);
        if (quantity === null || quantity <= 0) errors.push('La cantidad debe ser un número mayor a 0.');
        const unitPrice = parseNumberValue(v.precio_unitario);
        if (unitPrice === null || unitPrice < 0) errors.push('El precio unitario debe ser un número mayor o igual a 0.');
        const discount = isEmpty(v.descuento) ? 0 : parseNumberValue(v.descuento);
        if (discount === null || discount < 0) errors.push('El descuento debe ser un número mayor o igual a 0.');
        else if (quantity !== null && unitPrice !== null && discount > quantity * unitPrice + 0.01) {
          errors.push('El descuento no puede exceder el valor de la línea.');
        }
        const taxRate = isEmpty(v.iva) ? 15 : parseNumberValue(v.iva);
        if (taxRate === null || taxRate < 0 || taxRate > 100) errors.push('El IVA debe ser un número entre 0 y 100.');

        let paymentMethod = 'cash';
        if (!isEmpty(v.forma_pago)) {
          const mapped = PAYMENT_METHOD_MAP[normKey(v.forma_pago)];
          if (!mapped) errors.push(`Forma de pago inválida: "${cleanText(v.forma_pago)}".`);
          else paymentMethod = mapped;
        }
        const paymentTerms = isEmpty(v.plazo_dias) ? 0 : parseNumberValue(v.plazo_dias);
        if (paymentTerms === null || paymentTerms < 0 || paymentTerms > 365 || !Number.isInteger(paymentTerms)) {
          errors.push('El plazo en días debe ser un entero entre 0 y 365.');
        }
        let dueDate;
        if (!isEmpty(v.vencimiento)) {
          dueDate = parseDateValue(v.vencimiento);
          if (!dueDate) errors.push(`Fecha de vencimiento inválida: "${cleanText(v.vencimiento)}".`);
          else if (date && dueDate < date) errors.push('La fecha de vencimiento no puede ser anterior a la fecha de emisión.');
        }
        const currency = (cleanText(v.moneda) || 'USD').toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) errors.push('La moneda debe tener 3 letras (ej: USD).');

        const data = {
          tipo: type === 'sale' ? 'Venta' : type === 'purchase' ? 'Compra' : cleanText(v.tipo),
          numero: number,
          fecha: date ? date.toISOString().slice(0, 10) : cleanText(v.fecha),
          contacto: contact?.name || rawContact,
          total: unitPrice !== null && quantity !== null
            ? ((quantity * unitPrice - (discount || 0)) * (1 + (taxRate ?? 0) / 100)).toFixed(2)
            : '',
        };

        if (errors.length) {
          const res = makeResult(row.rowNumber, errors, data);
          if (duplicate) res.status = 'duplicate';
          results.push(res);
          continue;
        }

        const doc = new Invoice({
          company: ctx.company._id,
          type,
          number,
          date,
          dueDate,
          currency,
          periodoFiscal: `${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`,
          contact: contact._id,
          buyerSnapshot: {
            name: contact.name,
            tradeName: contact.tradeName,
            taxId: contact.taxId,
            taxType: contact.taxType,
            email: contact.email,
            address: contact.address,
            phone: contact.phone,
          },
          items: [{
            description,
            quantity,
            unitPrice,
            discount,
            taxRate,
          }],
          subtotal: 0,
          discountTotal: 0,
          taxTotal: 0,
          total: 0,
          paymentMethod,
          paymentTerms,
          notes: cleanText(v.notas) || undefined,
          status: 'draft',
          sriStatus: 'pending',
          createdBy: ctx.user._id,
        });
        const docErrors = await validateDoc(doc);
        results.push(
          makeResult(row.rowNumber, docErrors, data, docErrors.length ? {} : { __doc: doc })
        );
        if (docErrors.length && duplicate) results[results.length - 1].status = 'duplicate';
      }
      return results;
    },
  },

  journal_entries: {
    key: 'journal_entries',
    label: 'Asientos contables',
    description: 'Importa asientos contables agrupando líneas por número de grupo.',
    maxRows: 5000,
    notes: [
      'Cada conjunto de filas con el mismo valor en "Grupo" forma un asiento contable (mínimo 2 líneas).',
      'Cada línea debe tener débito o crédito (no ambos) y el asiento debe estar balanceado.',
      'Las cuentas se referencian por código y deben existir en el Plan de cuentas; deben ser cuentas postables (nivel 3 o superior).',
      'El número de asiento se genera automáticamente (IMP-00001, IMP-00002, ...).',
    ],
    columns: [
      { key: 'grupo', header: 'Grupo', required: true, example: 'A001', aliases: ['group', 'asiento', 'numero_asiento', 'referencia_grupo'], hint: 'Identificador para agrupar las líneas de un mismo asiento.' },
      { key: 'fecha', header: 'Fecha', required: true, example: '15/03/2025', aliases: ['date'], hint: 'DD/MM/AAAA o AAAA-MM-DD.' },
      { key: 'descripcion', header: 'Descripción', required: true, example: 'Aporte de capital inicial', aliases: ['description', 'concepto'], hint: 'Descripción del asiento (puede repetirse en cada línea).' },
      { key: 'cuenta', header: 'Cuenta contable', required: true, example: '1.1.01', aliases: ['account', 'codigo_cuenta', 'cuenta_codigo', 'account_code'], hint: 'Código de la cuenta contable.' },
      { key: 'debe', header: 'Debe', example: '1000.00', aliases: ['debit', 'debito', 'debe'], hint: 'Monto al debe (dejar vacío si es crédito).' },
      { key: 'credito', header: 'Crédito', example: '', aliases: ['credit', 'credito'], hint: 'Monto al haber (dejar vacío si es débito).' },
      { key: 'memo', header: 'Memo', example: 'Aporte socio A', aliases: ['detalle', 'nota'], hint: 'Opcional por línea.' },
      { key: 'estado', header: 'Estado', example: 'Contabilizado', aliases: ['status'], hint: 'Contabilizado (por defecto) o Borrador.' },
    ],
    async process(rawRows, ctx) {
      const [accounts, existing] = await Promise.all([
        Account.find({ company: ctx.company._id }).select('code name isPostable').lean(),
        JournalEntry.find({ company: ctx.company._id }).select('number').lean(),
      ]);
      const accountMap = new Map(accounts.map((a) => [String(a.code), a]));
      const numberSet = new Set(existing.map((e) => String(e.number || '')));
      let counter = 1;

      const results = [];
      const groups = new Map();
      for (const row of rawRows) {
        const groupKey = cleanText(row.values.grupo);
        if (!groupKey) {
          results.push(makeResult(row.rowNumber, ['El grupo es obligatorio para agrupar las líneas del asiento.'], {
            grupo: '', fecha: cleanText(row.values.fecha), descripcion: cleanText(row.values.descripcion),
            cuenta: cleanText(row.values.cuenta), debe: cleanText(row.values.debe), credito: cleanText(row.values.credito),
          }));
          continue;
        }
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push(row);
      }

      for (const [groupKey, rows] of groups.entries()) {
        const groupErrors = [];
        const parsedLines = [];
        let date = null;
        let description = '';
        let status = 'posted';

        rows.forEach((row, idx) => {
          const v = row.values;
          const rowErrors = [];
          const rowDate = parseDateValue(v.fecha);
          if (!rowDate) rowErrors.push(`Fecha inválida: "${cleanText(v.fecha)}".`);
          if (idx === 0) date = rowDate;
          const desc = cleanText(v.descripcion);
          if (idx === 0) description = desc;
          if (!desc) rowErrors.push('La descripción es obligatoria.');
          if (idx === 0 && !isEmpty(v.estado)) {
            const nk = normKey(v.estado);
            if (['contabilizado', 'posted', 'aprobado'].includes(nk)) status = 'posted';
            else if (['borrador', 'draft'].includes(nk)) status = 'draft';
            else rowErrors.push(`Estado inválido: "${cleanText(v.estado)}". Usa Contabilizado o Borrador.`);
          }
          const code = cleanText(v.cuenta);
          if (!code) rowErrors.push('La cuenta contable es obligatoria.');
          const debit = isEmpty(v.debe) ? 0 : parseNumberValue(v.debe);
          const credit = isEmpty(v.credito) ? 0 : parseNumberValue(v.credito);
          if (debit === null || debit < 0) rowErrors.push('El valor del Debe debe ser un número mayor o igual a 0.');
          if (credit === null || credit < 0) rowErrors.push('El valor del Crédito debe ser un número mayor o igual a 0.');
          const d = debit || 0;
          const c = credit || 0;
          if (d > 0 && c > 0) rowErrors.push('La línea no puede tener débito y crédito a la vez.');
          if (d === 0 && c === 0) rowErrors.push('La línea debe tener un valor en Debe o en Crédito.');
          if (rowErrors.length) groupErrors.push(`Fila ${row.rowNumber}: ${rowErrors.join(' ')}`);
          parsedLines.push({ row, code, debit: d, credit: c, memo: cleanText(v.memo), rowErrors });
        });

        const totals = parsedLines.reduce(
          (acc, l) => ({ debit: acc.debit + l.debit, credit: acc.credit + l.credit }),
          { debit: 0, credit: 0 }
        );
        totals.debit = Number(totals.debit.toFixed(2));
        totals.credit = Number(totals.credit.toFixed(2));

        if (parsedLines.length < 2) groupErrors.push('Un asiento requiere al menos 2 líneas.');
        if (Math.abs(totals.debit - totals.credit) > 0.01) {
          groupErrors.push(`El asiento no está balanceado: débito $${totals.debit.toFixed(2)} ≠ crédito $${totals.credit.toFixed(2)}.`);
        }

        if (!groupErrors.length) {
          for (const line of parsedLines) {
            const acc = accountMap.get(line.code);
            if (!acc) groupErrors.push(`No existe la cuenta contable ${line.code}.`);
            else if (acc.isPostable === false) groupErrors.push(`La cuenta ${line.code} es de grupo y no permite movimientos.`);
          }
        }

        if (groupErrors.length) {
          parsedLines.forEach((line) => {
            results.push(makeResult(line.row.rowNumber, [...new Set(groupErrors)], {
              grupo: groupKey,
              fecha: date ? date.toISOString().slice(0, 10) : cleanText(line.row.values.fecha),
              descripcion: description,
              cuenta: line.code,
              debe: line.debit.toFixed(2),
              credito: line.credit.toFixed(2),
            }));
          });
          continue;
        }

        const number = uniqueName('IMP', counter, numberSet);
        counter += 1;
        const lines = parsedLines.map((line) => {
          const acc = accountMap.get(line.code);
          return {
            account: acc._id,
            accountCode: acc.code,
            accountName: acc.name,
            debit: line.debit,
            credit: line.credit,
            memo: line.memo || undefined,
          };
        });
        const doc = new JournalEntry({
          company: ctx.company._id,
          number,
          date,
          description: description.slice(0, 500),
          reference: groupKey.slice(0, 100),
          lines,
          totalDebit: totals.debit,
          totalCredit: totals.credit,
          sourceType: 'manual',
          status,
          postedAt: status === 'posted' ? new Date() : undefined,
          postedBy: status === 'posted' ? ctx.user._id : undefined,
          createdBy: ctx.user._id,
        });
        const docErrors = await validateDoc(doc);
        parsedLines.forEach((line) => {
          results.push(makeResult(line.row.rowNumber, docErrors, {
            grupo: groupKey,
            fecha: date.toISOString().slice(0, 10),
            descripcion: description,
            cuenta: line.code,
            debe: line.debit.toFixed(2),
            credito: line.credit.toFixed(2),
          }, docErrors.length ? {} : { __doc: doc }));
        });
      }

      results.sort((a, b) => a.rowNumber - b.rowNumber);
      return results;
    },
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Parseo de archivos y mapeo de encabezados
// ─────────────────────────────────────────────────────────────────────────────

const ENTITY_META_ORDER = [
  'products', 'contacts', 'fixed_assets', 'accounts', 'invoices', 'bank_movements', 'journal_entries',
];

function listEntities() {
  return ENTITY_META_ORDER.map((key) => {
    const e = ENTITIES[key];
    return {
      key: e.key,
      label: e.label,
      description: e.description,
      maxRows: e.maxRows,
      notes: e.notes,
      columns: e.columns.map((c) => ({
        key: c.key,
        header: c.header,
        required: Boolean(c.required),
        example: c.example,
        hint: c.hint || '',
      })),
    };
  });
}

function getEntity(key) {
  const entity = ENTITIES[key];
  if (!entity) {
    const err = new Error(`Entidad de importación no soportada: "${key}".`);
    err.status = 404;
    err.code = 'IMPORT_ENTITY_NOT_FOUND';
    throw err;
  }
  return entity;
}

function parseWorkbook(buffer, fileName) {
  const lower = String(fileName || '').toLowerCase();
  const isCsv = lower.endsWith('.csv');
  let workbook;
  try {
    if (isCsv) {
      const text = buffer.toString('utf-8').replace(/^\uFEFF/, '');
      workbook = XLSX.read(text, { type: 'string', cellDates: true });
    } else {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    }
  } catch (err) {
    const error = new Error('No se pudo leer el archivo. Verifica que sea un Excel (.xlsx/.xls) o CSV válido.');
    error.status = 400;
    error.code = 'IMPORT_PARSE_ERROR';
    throw error;
  }
  const sheetName = workbook.SheetNames?.[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : null;
  if (!sheet) {
    const error = new Error('El archivo no contiene hojas con datos.');
    error.status = 400;
    error.code = 'IMPORT_EMPTY_FILE';
    throw error;
  }
  // blankrows: true conserva las filas vacías para calcular el número real de fila.
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true });
  const nonEmptyIndices = [];
  aoa.forEach((cells, idx) => {
    if (Array.isArray(cells) && cells.some((cell) => !isEmpty(cell))) nonEmptyIndices.push(idx);
  });
  if (nonEmptyIndices.length < 2) {
    const error = new Error('El archivo debe tener una fila de encabezados y al menos una fila de datos.');
    error.status = 400;
    error.code = 'IMPORT_EMPTY_FILE';
    throw error;
  }
  const headerIndex = nonEmptyIndices[0];
  const headers = (aoa[headerIndex] || []).map((h) => cleanText(h));
  const dataRows = nonEmptyIndices.slice(1).map((idx) => ({
    rowNumber: idx + 1,
    cells: aoa[idx],
  }));
  return { headers, dataRows };
}

function mapRows(entity, parsed) {
  const aliasToKey = new Map();
  entity.columns.forEach((col) => {
    const aliases = [col.key, col.header, ...(col.aliases || [])];
    aliases.forEach((alias) => {
      const nk = normKey(alias);
      if (nk && !aliasToKey.has(nk)) aliasToKey.set(nk, col.key);
    });
  });

  const headerToKey = new Map();
  parsed.headers.forEach((header) => {
    const nk = normKey(header);
    if (!nk) return;
    const key = aliasToKey.get(nk);
    // Match difuso: encabezado con paréntesis/unidades ya se normaliza a guión bajo
    if (key && !headerToKey.has(key)) headerToKey.set(nk, key);
  });

  // Mapear índices de columna → clave
  const colIndexToKey = new Map();
  parsed.headers.forEach((header, idx) => {
    const key = headerToKey.get(normKey(header));
    if (key) colIndexToKey.set(idx, key);
  });

  const mappedCols = new Set(colIndexToKey.values());
  const missingRequired = entity.columns.filter((c) => c.required && !mappedCols.has(c.key));
  if (missingRequired.length) {
    const error = new Error(
      `Faltan columnas obligatorias: ${missingRequired.map((c) => `"${c.header}"`).join(', ')}. ` +
      `Descarga la plantilla para ver los encabezados exactos.`
    );
    error.status = 400;
    error.code = 'IMPORT_MISSING_COLUMNS';
    error.details = { missing: missingRequired.map((c) => c.header), found: parsed.headers };
    throw error;
  }

  const rows = [];
  for (const row of parsed.dataRows) {
    const values = {};
    entity.columns.forEach((c) => { values[c.key] = ''; });
    colIndexToKey.forEach((key, idx) => {
      values[key] = row.cells[idx] !== undefined ? row.cells[idx] : '';
    });
    rows.push({ rowNumber: row.rowNumber, values });
  }
  return { rows, headers: parsed.headers, mappedColumns: Array.from(mappedCols) };
}

function summarize(results) {
  let validRows = 0;
  let duplicateRows = 0;
  let errorRows = 0;
  const docs = new Set();
  for (const r of results) {
    if (r.status === 'valid') {
      validRows += 1;
      if (r.__doc) docs.add(r.__doc);
    } else if (r.status === 'duplicate') duplicateRows += 1;
    else errorRows += 1;
  }
  return {
    totalRows: results.length,
    validRows,
    duplicateRows,
    errorRows,
    toCreate: docs.size || validRows,
  };
}

function sanitizeRows(results, limit = 300) {
  const rows = results.slice(0, limit).map((r) => ({
    rowNumber: r.rowNumber,
    status: r.status,
    errors: r.errors || [],
    data: r.data || {},
  }));
  return { rows, truncated: results.length > limit, total: results.length };
}

async function analyze({ entityKey, buffer, fileName, company, user, mode = 'preview', maxCreate = null }) {
  const entity = getEntity(entityKey);
  const parsed = parseWorkbook(buffer, fileName);
  const { rows: rawRows, headers, mappedColumns } = mapRows(entity, parsed);
  if (rawRows.length === 0) {
    const error = new Error('El archivo no contiene filas de datos.');
    error.status = 400;
    error.code = 'IMPORT_EMPTY_FILE';
    throw error;
  }
  if (rawRows.length > entity.maxRows) {
    const error = new Error(`El archivo tiene ${rawRows.length} filas y el máximo permitido para ${entity.label} es ${entity.maxRows}.`);
    error.status = 400;
    error.code = 'IMPORT_TOO_MANY_ROWS';
    throw error;
  }

  const ctx = { company, user, fileName };
  const results = await entity.process(rawRows, ctx);
  const summary = summarize(results);

  if (mode !== 'commit') {
    const { rows, truncated, total } = sanitizeRows(results);
    return {
      entity: entity.key,
      label: entity.label,
      fileName,
      headers,
      mappedColumns,
      summary,
      rows,
      truncated,
      total,
      notes: entity.notes,
    };
  }

  // Commit: guardar documentos válidos uno a uno, reportando fallos puntuales.
  const savedDocs = new Map();
  const commitErrors = [];
  let created = 0;
  let limitReached = false;
  for (const r of results) {
    if (r.status !== 'valid' || !r.__doc) continue;
    if (savedDocs.has(r.__doc)) continue;
    if (maxCreate !== null && created >= maxCreate) {
      limitReached = true;
      const messages = [
        `Se alcanzó el límite de registros de tu plan (${maxCreate} restante(s)). Mejora tu plan para importar más.`,
      ];
      savedDocs.set(r.__doc, { ok: false, messages });
      commitErrors.push({ rowNumber: r.rowNumber, errors: messages });
      continue;
    }
    try {
      await r.__doc.save();
      savedDocs.set(r.__doc, { ok: true });
      created += 1;
    } catch (err) {
      const messages = formatDocErrors(err);
      savedDocs.set(r.__doc, { ok: false, messages });
      commitErrors.push({ rowNumber: r.rowNumber, errors: messages });
    }
  }
  // Reflejar fallos de guardado en las filas
  results.forEach((r) => {
    if (r.__doc && savedDocs.has(r.__doc)) {
      const outcome = savedDocs.get(r.__doc);
      if (!outcome.ok) {
        r.status = 'error';
        r.errors = outcome.messages;
      }
    }
  });
  const finalSummary = summarize(results);
  const { rows, truncated, total } = sanitizeRows(results);
  return {
    entity: entity.key,
    label: entity.label,
    fileName,
    summary: finalSummary,
    created,
    skipped: finalSummary.duplicateRows,
    failed: finalSummary.errorRows,
    saveErrors: commitErrors,
    limitReached,
    errors: commitErrors,
    rows,
    truncated,
    total,
  };
}

function buildTemplate(entityKey) {
  const entity = getEntity(entityKey);
  const headers = entity.columns.map((c) => c.header);
  const exampleRow = entity.columns.map((c) => c.example ?? '');
  const dataSheet = XLSX.utils.aoa_to_sheet([headers, exampleRow]);
  dataSheet['!cols'] = entity.columns.map((c) => ({
    wch: Math.min(42, Math.max(14, c.header.length + 4)),
  }));
  // Marcar la fila de ejemplo como texto para conservar ceros iniciales
  exampleRow.forEach((val, idx) => {
    const addr = XLSX.utils.encode_cell({ r: 1, c: idx });
    if (dataSheet[addr]) {
      dataSheet[addr].t = 's';
      dataSheet[addr].v = String(val ?? '');
      dataSheet[addr].z = '@';
    }
  });

  const instructionRows = [
    ['ContadorApp · Plantilla de importación'],
    [entity.label],
    [entity.description],
    [],
    ['Columna', 'Obligatoria', 'Ejemplo', 'Indicación'],
    ...entity.columns.map((c) => [c.header, c.required ? 'Sí' : 'No', c.example ?? '', c.hint || '']),
    [],
    ['Recomendaciones'],
    ...entity.notes.map((n) => [n]),
    [],
    ['Importante: no cambies los encabezados de la hoja "Datos". Puedes eliminar la fila de ejemplo antes de cargar tu archivo.'],
  ];
  const infoSheet = XLSX.utils.aoa_to_sheet(instructionRows);
  infoSheet['!cols'] = [{ wch: 34 }, { wch: 12 }, { wch: 28 }, { wch: 70 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, dataSheet, 'Datos');
  XLSX.utils.book_append_sheet(workbook, infoSheet, 'Instrucciones');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function templateFileName(entityKey) {
  const entity = getEntity(entityKey);
  return `plantilla-${entityKey}.xlsx`;
}

module.exports = {
  ENTITY_META_ORDER,
  listEntities,
  getEntity,
  analyze,
  buildTemplate,
  templateFileName,
  parseWorkbook,
  // Exportados para pruebas unitarias
  _helpers: { normKey, parseNumberValue, parseDateValue, parseBooleanValue },
};
