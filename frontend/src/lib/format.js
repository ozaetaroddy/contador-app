export const cn = (...parts) => parts.filter(Boolean).join(' ');

export const money = (value, currency = 'USD') => {
  const n = Number(value || 0);
  return new Intl.NumberFormat('es-EC', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
};

export const number = (value, digits = 2) => {
  const n = Number(value || 0);
  return new Intl.NumberFormat('es-EC', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(n) ? n : 0);
};

export const percent = (value, digits = 2) => `${number(value, digits)}%`;

export const formatDate = (value, fallback = '—') => {
  if (!value) return fallback;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  // Calendar dates (date-only strings or ISO midnight UTC from the API) must not
  // shift to the previous day in negative timezones such as America/Guayaquil.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00(?:\.000)?Z)?$/.test(value)) {
    const [y, m, day] = value.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  }
  return new Intl.DateTimeFormat('es-EC', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
};

/** Devuelve "1 factura" o "2 facturas" según la cantidad. */
export const plural = (count, singular, pluralForm) => {
  const n = Number(count) || 0;
  return `${n} ${n === 1 ? singular : pluralForm}`;
};

export const addDays = (dateStr, days = 0) => {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(String(dateStr))) return '';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + (Number(days) || 0));
  return dt.toISOString().slice(0, 10);
};

export const formatDateTime = (value, fallback = '—') => {
  if (!value) return fallback;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat('es-EC', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
};

export const dateInput = (value) => {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const todayISO = () => dateInput(new Date());

export const currentYear = () => new Date().getFullYear();
export const currentMonth = () => new Date().getMonth() + 1;

export const monthStart = (year = currentYear(), month = currentMonth()) =>
  `${year}-${String(month).padStart(2, '0')}-01`;

export const monthEnd = (year = currentYear(), month = currentMonth()) => {
  const d = new Date(year, month, 0);
  return dateInput(d);
};

export const initials = (name = '') =>
  String(name)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || '?';

export const isEmail = (value = '') => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim());

export const onlyDigits = (value = '') => String(value).replace(/\D/g, '');

export const PAYMENT_METHODS = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'transfer', label: 'Transferencia' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'credit', label: 'Crédito' },
  { value: 'check', label: 'Cheque' },
  { value: 'other', label: 'Otro' },
];

export const paymentMethodLabel = (value) =>
  PAYMENT_METHODS.find((m) => m.value === value)?.label || value || '—';

export const INVOICE_STATUS = {
  draft: { label: 'Borrador', tone: 'neutral' },
  sent: { label: 'Enviada al SRI', tone: 'info' },
  authorized: { label: 'Autorizada', tone: 'success' },
  returned: { label: 'Rechazada por SRI', tone: 'danger' },
  paid: { label: 'Pagada', tone: 'success' },
  partial: { label: 'Pago parcial', tone: 'warning' },
  overdue: { label: 'Vencida', tone: 'danger' },
  cancelled: { label: 'Anulada', tone: 'neutral' },
};

export const SRI_STATUS = {
  pending: { label: 'No enviada', tone: 'neutral' },
  sent: { label: 'En proceso', tone: 'info' },
  authorized: { label: 'Autorizada', tone: 'success' },
  returned: { label: 'Devuelta', tone: 'danger' },
  error: { label: 'Error SRI', tone: 'danger' },
  cancelled: { label: 'Anulada', tone: 'neutral' },
};

export const invoiceStatus = (status) =>
  INVOICE_STATUS[status] || { label: status || '—', tone: 'neutral' };

export const sriStatus = (status) =>
  SRI_STATUS[status] || { label: status || 'Pendiente', tone: 'neutral' };

export const EC_PROVINCES = [
  { value: '01', label: '01 · Azuay' },
  { value: '02', label: '02 · Bolívar' },
  { value: '03', label: '03 · Cañar' },
  { value: '04', label: '04 · Carchi' },
  { value: '05', label: '05 · Cotopaxi' },
  { value: '06', label: '06 · Chimborazo' },
  { value: '07', label: '07 · El Oro' },
  { value: '08', label: '08 · Esmeraldas' },
  { value: '09', label: '09 · Guayas' },
  { value: '10', label: '10 · Imbabura' },
  { value: '11', label: '11 · Loja' },
  { value: '12', label: '12 · Los Ríos' },
  { value: '13', label: '13 · Manabí' },
  { value: '14', label: '14 · Morona Santiago' },
  { value: '15', label: '15 · Napo' },
  { value: '16', label: '16 · Pastaza' },
  { value: '17', label: '17 · Pichincha' },
  { value: '18', label: '18 · Tungurahua' },
  { value: '19', label: '19 · Zamora Chinchipe' },
  { value: '20', label: '20 · Galápagos' },
  { value: '21', label: '21 · Sucumbíos' },
  { value: '22', label: '22 · Orellana' },
  { value: '23', label: '23 · Santo Domingo de los Tsáchilas' },
  { value: '24', label: '24 · Santa Elena' },
];

export const TAX_TYPES = [
  { value: '04', label: 'RUC (04)' },
  { value: '05', label: 'Cédula (05)' },
  { value: '06', label: 'Pasaporte (06)' },
  { value: '07', label: 'Consumidor final (07)' },
  { value: '08', label: 'Identificación del exterior (08)' },
  { value: '09', label: 'Placa / otro (09)' },
];

export const taxTypeLabel = (value) =>
  TAX_TYPES.find((t) => t.value === value)?.label || value || '—';

export const CONTACT_TYPES = [
  { value: 'client', label: 'Cliente' },
  { value: 'supplier', label: 'Proveedor' },
  { value: 'both', label: 'Cliente y proveedor' },
];

export const contactTypeLabel = (value) =>
  CONTACT_TYPES.find((t) => t.value === value)?.label || value || '—';

export const REGIMENES = [
  { value: 'general', label: 'Régimen General' },
  { value: 'rimpe_emprendedor', label: 'RIMPE – Emprendedor' },
  { value: 'rimpe_negocio_popular', label: 'RIMPE – Negocio Popular' },
  { value: 'rise', label: 'RISE' },
];

export const regimenLabel = (value) =>
  REGIMENES.find((r) => r.value === value)?.label || value || '—';

export const UNITS = [
  'Unidad', 'Caja', 'Paquete', 'Docena', 'Par',
  'Kilogramo', 'Gramo', 'Libra', 'Tonelada',
  'Litro', 'Mililitro', 'Galón',
  'Metro', 'Centímetro', 'Pulgada', 'Metro cuadrado',
  'Hora', 'Día', 'Servicio', 'Global',
];

export const PRODUCT_TYPES = [
  { value: 'product', label: 'Producto físico' },
  { value: 'service', label: 'Servicio' },
  { value: 'kit', label: 'Kit / combo' },
];

export const PRODUCT_UNITS = UNITS;

export const CREDIT_NOTE_REASONS = [
  { value: 'devolucion', label: 'Devolución de mercadería' },
  { value: 'descuento', label: 'Descuento o bonificación' },
  { value: 'anulacion', label: 'Anulación de factura' },
  { value: 'correccion', label: 'Corrección de valores' },
  { value: 'otros', label: 'Otros' },
];

export const DEBIT_NOTE_REASONS = [
  { value: 'intereses', label: 'Intereses por mora' },
  { value: 'recargo', label: 'Recargo o gasto adicional' },
  { value: 'ajuste', label: 'Ajuste de precio' },
  { value: 'otros', label: 'Otros' },
];

export const MOTIVOS_TRASLADO = [
  { value: '01', label: '01 – Venta' },
  { value: '02', label: '02 – Compra' },
  { value: '03', label: '03 – Traslado entre establecimientos de la misma empresa' },
  { value: '04', label: '04 – Traslado por importación o exportación' },
  { value: '05', label: '05 – Devolución' },
  { value: '06', label: '06 – Traslado por mantenimiento' },
  { value: '07', label: '07 – Traslado por garantía' },
  { value: '08', label: '08 – Otros' },
];

export const SUSTENTO_TYPES = [
  { value: '01', label: '01 – Factura' },
  { value: '02', label: '02 – Nota de venta' },
  { value: '03', label: '03 – Liquidación de compra' },
  { value: '04', label: '04 – Nota de crédito' },
  { value: '05', label: '05 – Nota de débito' },
  { value: '06', label: '06 – Guía de remisión' },
  { value: '07', label: '07 – Comprobante de retención' },
  { value: '08', label: '08 – Comprobante de venta RISE' },
  { value: '09', label: '09 – Recibo de caja' },
  { value: '10', label: '10 – Ticket' },
  { value: '11', label: '11 – Recibo de ingresos' },
  { value: '12', label: '12 – Documento del exterior' },
  { value: '13', label: '13 – Comprobante de pago del exterior' },
];

export const RENT_RETENTION_CODES = [
  { value: '303', label: '303 – Honorarios profesionales' },
  { value: '304', label: '304 – Servicios de mano de obra' },
  { value: '305', label: '305 – Arrendamiento de bienes inmuebles' },
  { value: '306', label: '306 – Arrendamiento de bienes muebles' },
  { value: '307', label: '307 – Servicios de transporte' },
  { value: '308', label: '308 – Servicios de publicidad' },
  { value: '309', label: '309 – Servicios de comunicación' },
  { value: '310', label: '310 – Servicios de seguros' },
  { value: '311', label: '311 – Servicios financieros' },
  { value: '312', label: '312 – Servicios de capacitación' },
  { value: '313', label: '313 – Servicios de consultoría' },
  { value: '314', label: '314 – Servicios de auditoría' },
  { value: '315', label: '315 – Servicios de investigación' },
  { value: '320', label: '320 – Servicios de construcción' },
  { value: '322', label: '322 – Servicios de salud' },
  { value: '323', label: '323 – Servicios de educación' },
  { value: '325', label: '325 – Servicios de alimentación' },
  { value: '326', label: '326 – Servicios de hospedaje' },
  { value: '327', label: '327 – Servicios de recreación' },
  { value: '328', label: '328 – Servicios personales' },
  { value: '329', label: '329 – Servicios técnicos' },
  { value: '330', label: '330 – Servicios de mantenimiento' },
  { value: '331', label: '331 – Servicios de limpieza' },
  { value: '332', label: '332 – Servicios de seguridad' },
  { value: '333', label: '333 – Servicios de jardinería' },
  { value: '334', label: '334 – Servicios de mudanza' },
  { value: '335', label: '335 – Servicios de imprenta' },
  { value: '336', label: '336 – Servicios de fotografía' },
  { value: '337', label: '337 – Servicios de diseño' },
  { value: '338', label: '338 – Servicios de arquitectura' },
  { value: '339', label: '339 – Servicios de ingeniería' },
  { value: '340', label: '340 – Servicios de informática' },
  { value: '341', label: '341 – Servicios de telecomunicaciones' },
  { value: '342', label: '342 – Otros servicios' },
];

export const RENT_RETENTION_OPTIONS = RENT_RETENTION_CODES;
export const IVA_RETENTION_OPTIONS = [
  { value: '1', label: '1 – IVA 30%', pct: 30 },
  { value: '2', label: '2 – IVA 70%', pct: 70 },
  { value: '3', label: '3 – IVA 100%', pct: 100 },
];

export const ACCOUNT_TYPES = [
  { value: 'activo', label: 'Activo' },
  { value: 'pasivo', label: 'Pasivo' },
  { value: 'patrimonio', label: 'Patrimonio' },
  { value: 'ingreso', label: 'Ingreso' },
  { value: 'gasto', label: 'Gasto' },
  { value: 'costo', label: 'Costo' },
];

export const accountTypeLabel = (v) =>
  ACCOUNT_TYPES.find((t) => t.value === v)?.label || v || '—';

export const COMPANY_ROLES = [
  { value: 'admin', label: 'Administrador' },
  { value: 'accountant', label: 'Contador' },
  { value: 'assistant', label: 'Asistente' },
];

export const GLOBAL_ROLES = [
  { value: 'admin', label: 'Administrador del sistema' },
  { value: 'accountant', label: 'Contador' },
  { value: 'viewer', label: 'Solo lectura' },
];

export const companyRoleLabel = (v) =>
  v === 'owner'
    ? 'Propietario'
    : COMPANY_ROLES.find((r) => r.value === v)?.label || v || '—';

export const globalRoleLabel = (v) =>
  GLOBAL_ROLES.find((r) => r.value === v)?.label || v || '—';

export const activityIcon = (type) => {
  switch (type) {
    case 'sale':
    case 'invoice_sale':
      return 'sale';
    case 'purchase':
    case 'invoice_purchase':
      return 'purchase';
    case 'retention':
      return 'retention';
    case 'credit_note':
      return 'credit';
    default:
      return 'default';
  }
};

export const pickContactName = (contact) => {
  if (!contact) return '—';
  if (typeof contact === 'string') return contact;
  return contact.name || contact.tradeName || contact.razonSocial || '—';
};

// ─── Calendario tributario ───────────────────────────
export const TAX_OBLIGATION_TYPES = [
  { value: 'iva', label: 'IVA', tone: 'info' },
  { value: 'ats', label: 'ATS', tone: 'purple' },
  { value: 'retencion', label: 'Retenciones', tone: 'warning' },
  { value: 'renta', label: 'Renta', tone: 'success' },
  { value: 'rimpe', label: 'RIMPE', tone: 'teal' },
  { value: 'laboral', label: 'Laboral', tone: 'neutral' },
  { value: 'municipal', label: 'Municipal', tone: 'neutral' },
  { value: 'otro', label: 'Otro', tone: 'neutral' },
];

export const taxObligationType = (value) =>
  TAX_OBLIGATION_TYPES.find((t) => t.value === value)
  || { value: value || 'otro', label: value || 'Otro', tone: 'neutral' };

export const TAX_OBLIGATION_STATUS = {
  pending: { label: 'Pendiente', tone: 'warning' },
  filed: { label: 'Presentada', tone: 'info' },
  paid: { label: 'Pagada', tone: 'success' },
  not_applicable: { label: 'No aplica', tone: 'neutral' },
};

export const taxObligationStatus = (status) =>
  TAX_OBLIGATION_STATUS[status] || { label: status || '—', tone: 'neutral' };

// ─── Activos fijos ───────────────────────────────────
export const FIXED_ASSET_CATEGORIES = [
  { value: 'edificaciones', label: 'Edificaciones', months: 240 },
  { value: 'maquinaria', label: 'Maquinaria y equipos', months: 120 },
  { value: 'vehiculos', label: 'Vehículos', months: 60 },
  { value: 'muebles', label: 'Muebles y enseres', months: 120 },
  { value: 'equipos_computo', label: 'Equipos de computación', months: 36 },
  { value: 'herramientas', label: 'Herramientas', months: 60 },
  { value: 'otro', label: 'Otros activos', months: 120 },
];

export const fixedAssetCategoryLabel = (value) =>
  FIXED_ASSET_CATEGORIES.find((c) => c.value === value)?.label || value || 'Otro';
