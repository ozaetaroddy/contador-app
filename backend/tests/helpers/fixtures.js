const User = require('../../models/User');
const Company = require('../../models/Company');
const Contact = require('../../models/Contact');
const Account = require('../../models/Account');
const Invoice = require('../../models/Invoice');

// RUCs válidos según el validador del modelo Company/Contact.
const VALID_RUCS = {
  company: '1710034065001',
  contact: '1791251237001',
  transporter: '1710034065001',
};

const ACCOUNT_PLAN = [
  { code: '1.1.01', name: 'Caja', type: 'activo' },
  { code: '1.1.02', name: 'Bancos', type: 'activo' },
  { code: '1.1.03', name: 'Cuentas por cobrar', type: 'activo' },
  { code: '1.1.04', name: 'IVA crédito tributario', type: 'activo' },
  { code: '1.1.05', name: 'Inventario', type: 'activo' },
  { code: '2.1.01', name: 'Cuentas por pagar', type: 'pasivo' },
  { code: '2.1.02', name: 'IVA débito fiscal', type: 'pasivo' },
  { code: '4.1.01', name: 'Ventas', type: 'ingreso' },
  { code: '5.1.01', name: 'Costo de ventas', type: 'costo' },
  { code: '6.1.12', name: 'Otros gastos administrativos', type: 'gasto' },
];

function calcTotals(items) {
  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  for (const item of items) {
    const line = Number(item.quantity || 0) * Number(item.unitPrice || 0);
    const discount = Number(item.discount || 0);
    const base = line - discount;
    subtotal += line;
    discountTotal += discount;
    taxTotal += base * (Number(item.taxRate || 0) / 100);
  }
  subtotal = Number(subtotal.toFixed(2));
  discountTotal = Number(discountTotal.toFixed(2));
  taxTotal = Number(taxTotal.toFixed(2));
  return {
    subtotal,
    discountTotal,
    taxTotal,
    total: Number((subtotal - discountTotal + taxTotal).toFixed(2)),
  };
}

let seq = 0;
function uniqueEmail(prefix = 'user') {
  seq += 1;
  return `${prefix}.${Date.now()}.${seq}@example.com`;
}

async function createUser(overrides = {}) {
  return User.create({
    name: 'Usuario Prueba',
    email: uniqueEmail(),
    password: 'Password123!',
    role: 'accountant',
    plan: 'pro',
    ...overrides,
  });
}

async function createTestCompany(overrides = {}) {
  const owner = overrides.owner || (await createUser({ name: 'Owner Prueba' }));
  const company = await Company.create({
    ruc: VALID_RUCS.company,
    razonSocial: 'Empresa Prueba S.A.',
    nombreComercial: 'Empresa Prueba',
    dirMatriz: 'Av. Principal 123, Quito',
    establecimiento: '001',
    puntoEmision: '001',
    owner: owner._id,
    plan: 'pro',
    ambienteSRI: '1',
    certificado: {
      p12Encrypted: 'fake-p12-encrypted',
      p12PasswordEncrypted: 'fake-password-encrypted',
      uploadedAt: new Date(),
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    },
    ...overrides,
  });
  return { user: owner, company };
}

async function createTestContact(companyId, overrides = {}) {
  return Contact.create({
    company: companyId,
    name: 'Cliente Prueba S.A.',
    tradeName: 'Cliente Prueba',
    type: 'client',
    taxType: '04',
    taxId: VALID_RUCS.contact,
    email: 'cliente@example.com',
    address: 'Av. Destino 456, Quito',
    ...overrides,
  });
}

async function createAccounts(companyId, { omit = [] } = {}) {
  const omitted = new Set(omit);
  const created = [];
  for (const acc of ACCOUNT_PLAN) {
    if (omitted.has(acc.code)) continue;
    created.push(await Account.create({ ...acc, company: companyId }));
  }
  return created;
}

async function createSaleInvoice(companyId, contactId, overrides = {}) {
  const items = overrides.items || [
    { description: 'Producto de prueba', quantity: 2, unitPrice: 50, discount: 0, taxRate: 15 },
  ];
  const totals = calcTotals(items);
  const date = overrides.date || new Date();
  return Invoice.create({
    company: companyId,
    type: 'sale',
    number: overrides.number || '001-001-000000001',
    date,
    contact: contactId,
    items,
    paymentMethod: 'transfer',
    status: 'draft',
    sriStatus: 'pending',
    ...overrides,
    date,
    items,
    ...totals,
  });
}

async function createAuthorizedInvoice(companyId, contactId, overrides = {}) {
  return createSaleInvoice(companyId, contactId, {
    number: '001-001-000000001',
    date: new Date(),
    sriStatus: 'authorized',
    status: 'authorized',
    authorizedAt: new Date(),
    numeroAutorizacion: '1'.repeat(49),
    claveAcceso: '2'.repeat(49),
    ...overrides,
  });
}

module.exports = {
  VALID_RUCS,
  ACCOUNT_PLAN,
  calcTotals,
  uniqueEmail,
  createUser,
  createTestCompany,
  createTestContact,
  createAccounts,
  createSaleInvoice,
  createAuthorizedInvoice,
};
