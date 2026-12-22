const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mongoose, startTestDb, invokeHandler } = require('./helpers/test-env');
const { createTestCompany, createTestContact, createSaleInvoice } = require('./helpers/fixtures');

const User = require('../models/User');
const Invoice = require('../models/Invoice');
const BankMovement = require('../models/BankMovement');
const CreditNote = require('../models/CreditNote');
const { protect, optionalAuth, signToken } = require('../middleware/auth.middleware');
const { generateExcel } = require('../services/excel.service');
const XLSX = require('xlsx');
const sriTax = require('../utils/sri-tax');

describe('Autenticación', () => {
  let db;
  let authUser;

  before(async () => {
    db = await startTestDb();
    authUser = await User.create({
      name: 'Test User',
      email: 'test.auth@example.com',
      password: 'Password123!',
      role: 'accountant',
    });
  });

  after(async () => {
    await db.stop();
  });

  test('token revocado tras cambio de contraseña', async () => {
    const token = signToken(authUser._id);
    await User.updateOne(
      { _id: authUser._id },
      { $set: { passwordChangedAt: new Date(Date.now() + 5000) } }
    );
    const { res, nextCalled } = await invokeHandler(protect, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.body.code, 'TOKEN_REVOKED');
  });

  test('token válido autentica y optionalAuth ignora token revocado', async () => {
    await User.updateOne(
      { _id: authUser._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    const token = signToken(authUser._id);
    const ok = await invokeHandler(protect, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEqual(ok.nextCalled, true);
    assert.strictEqual(String(ok.req.user._id), String(authUser._id));

    await User.updateOne(
      { _id: authUser._id },
      { $set: { passwordChangedAt: new Date(Date.now() + 5000) } }
    );
    const opt = await invokeHandler(optionalAuth, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEqual(opt.nextCalled, true);
    assert.strictEqual(opt.req.user, undefined);

    await User.updateOne(
      { _id: authUser._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
  });

  test('usuario eliminado o desactivado es rechazado', async () => {
    const token = signToken(authUser._id);
    await User.updateOne({ _id: authUser._id }, { $set: { deletedAt: new Date() } });
    let result = await invokeHandler(protect, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEqual(result.res.statusCode, 401);
    assert.strictEqual(result.res.body.code, 'USER_NOT_FOUND');

    await User.updateOne({ _id: authUser._id }, { $set: { deletedAt: null, active: false } });
    result = await invokeHandler(protect, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.strictEqual(result.res.statusCode, 403);
    assert.strictEqual(result.res.body.code, 'ACCOUNT_DISABLED');

    await User.updateOne({ _id: authUser._id }, { $set: { active: true } });
  });

  test('login helpers excluyen eliminados', async () => {
    await User.updateOne({ _id: authUser._id }, { $set: { deletedAt: new Date() } });
    const found = await User.findByEmailWithPassword('test.auth@example.com');
    assert.strictEqual(found, null);
    await User.updateOne({ _id: authUser._id }, { $set: { deletedAt: null } });
    const found2 = await User.findByEmailWithPassword('test.auth@example.com');
    assert(found2);
    assert(found2.password);
  });
});

describe('Conciliación bancaria y pagos', () => {
  let db;
  let company;
  let user;
  let contact;
  let invoice;

  before(async () => {
    db = await startTestDb();
    ({ user, company } = await createTestCompany());
    contact = await createTestContact(company._id);
    invoice = await createSaleInvoice(company._id, contact._id, {
      status: 'sent',
      sriStatus: 'authorized',
      authorizedAt: new Date(),
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    // La factura creada tiene total 115 (2 x 50 + IVA 15)
    assert.strictEqual(invoice.total, 115);
  });

  after(async () => {
    await db.stop();
  });

  test('conciliación parcial y total sincroniza flags', async () => {
    const bank = await BankMovement.create({
      company: company._id,
      date: new Date(),
      description: 'Depósito cliente',
      amount: 100,
      type: 'credit',
      source: 'manual',
    });
    bank.addMatch(invoice, 40, user._id);
    await bank.save();
    assert.strictEqual(bank.partiallyReconciled, true);
    assert.strictEqual(bank.reconciled, false);
    bank.addMatch(invoice, 60, user._id);
    await bank.save();
    assert.strictEqual(bank.reconciled, true);
    assert.strictEqual(bank.partiallyReconciled, false);
    assert(bank.reconciledAt);

    const fresh = await BankMovement.findById(bank._id);
    assert.throws(() => fresh.addMatch(invoice, 1, user._id), /excede lo pendiente del movimiento/i);
  });

  test('addMatch rechaza estados inválidos', async () => {
    const cancelled = await Invoice.create({
      company: company._id,
      type: 'sale',
      number: '001-001-000000002',
      date: new Date(),
      contact: contact._id,
      items: [{ description: 'Item', quantity: 1, unitPrice: 10, taxRate: 0 }],
      subtotal: 10,
      taxTotal: 0,
      total: 10,
      status: 'cancelled',
      sriStatus: 'cancelled',
    });
    const bank2 = await BankMovement.create({
      company: company._id,
      date: new Date(),
      description: 'Dep',
      amount: 20,
      type: 'credit',
    });
    assert.throws(() => bank2.addMatch(cancelled, 5, user._id), /no acepta conciliación/i);
  });

  test('addPayment con bankMovement, estado partial y recuperación al revertir', async () => {
    const bank = await BankMovement.findOne({ company: company._id });
    invoice.addPayment(40, 'transfer', 'REF', user._id, { bankMovement: bank._id });
    await invoice.save();
    let fresh = await Invoice.findById(invoice._id);
    assert.strictEqual(fresh.paidAmount, 40);
    assert.strictEqual(fresh.status, 'partial');
    assert.strictEqual(String(fresh.paymentHistory[0].bankMovement), String(bank._id));
    assert.throws(() => fresh.addPayment(1000), /excede lo pendiente/i);

    fresh.paymentHistory = [];
    fresh.paidAmount = 0;
    await fresh.save();
    fresh = await Invoice.findById(invoice._id);
    assert.strictEqual(fresh.status, 'sent');
  });
});

describe('Reportes Excel y utilidades SRI', () => {
  test('excel: allowEmpty genera archivo con encabezados', () => {
    const buf = generateExcel([], 'Vacío', {
      allowEmpty: true,
      columns: [
        { key: 'a', header: 'Col A' },
        { key: 'b', header: 'Col B' },
      ],
    });
    assert(Buffer.isBuffer(buf));
    assert(buf.length > 0);
    const wb = XLSX.read(buf, { type: 'buffer' });
    assert.strictEqual(wb.SheetNames.length, 1);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    assert.deepStrictEqual(rows[0], ['Col A', 'Col B']);
    assert.throws(() =>
      generateExcel([], 'Vacío', { columns: [{ key: 'a', header: 'A' }] })
    );
  });

  test('sri-tax: códigos IVA, totales y forma de pago', () => {
    assert.strictEqual(sriTax.getIvaCodigoPorcentaje(15), '4');
    assert.strictEqual(sriTax.getIvaCodigoPorcentaje(12), '2');
    assert.strictEqual(sriTax.getIvaCodigoPorcentaje(0), '0');
    assert.strictEqual(sriTax.getIvaCodigoPorcentaje(15, '7'), '7');
    assert.strictEqual(sriTax.getPaymentMethodCode('transfer'), '20');
    assert.strictEqual(sriTax.getPaymentMethodCode('card'), '19');
    assert.strictEqual(sriTax.getPaymentMethodCode('cash'), '01');
    const totals = sriTax.buildTaxTotalsFromItems([
      { quantity: 2, unitPrice: 10, discount: 0, taxRate: 15 },
      { quantity: 1, unitPrice: 5, discount: 1, taxRate: 0 },
    ]);
    const t15 = totals.find((t) => t.codigoPorcentaje === '4');
    const t0 = totals.find((t) => t.codigoPorcentaje === '0');
    assert.strictEqual(t15.baseImponible, 20);
    assert.strictEqual(t15.valor, 3);
    assert.strictEqual(t0.baseImponible, 4);
    assert.strictEqual(t0.valor, 0);
  });

  test('credit-note: esquema de item conserva unit', () => {
    const unitPath = CreditNote.schema.path('items').schema.path('unit');
    assert(unitPath, 'CreditNote item debe tener unit');
  });

  test('modelos: sin índices duplicados', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const modelsDir = path.join(__dirname, '..', 'models');
    const duplicates = [];

    for (const file of fs.readdirSync(modelsDir).filter((f) => f.endsWith('.js'))) {
      const mod = require(path.join(modelsDir, file));
      const schema = mod?.schema || mod;
      if (!schema || typeof schema.indexes !== 'function') continue;
      const seen = new Map();
      for (const [keys] of schema.indexes()) {
        const normalized = JSON.stringify(keys);
        if (seen.has(normalized)) {
          duplicates.push(`${file}: ${normalized}`);
        } else {
          seen.set(normalized, true);
        }
      }
    }

    assert.deepStrictEqual(duplicates, []);
  });

  test('mongoose: conexión de prueba disponible', () => {
    assert(mongoose.connection.readyState === 0 || mongoose.connection.readyState === 1);
  });
});
