const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  createAccounts,
  createSaleInvoice,
} = require('./helpers/fixtures');

const User = require('../models/User');
const Invoice = require('../models/Invoice');
const JournalEntry = require('../models/JournalEntry');
const { signToken } = require('../middleware/auth.middleware');
const accounting = require('../services/accounting.service');
const invoiceRoutes = require('../routes/invoice.routes');

describe('PUT /api/invoices/:id — resincronización contable', () => {
  let db;
  let server;
  let user;
  let company;
  let contact;
  let token;
  let invoice;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/invoices', invoiceRoutes);
    ({ user, company } = await createTestCompany());
    await createAccounts(company._id, { omit: ['1.1.03'] }); // sin CxC para probar warning
    contact = await createTestContact(company._id);
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);

    invoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000001',
      paymentMethod: 'transfer',
      items: [{ description: 'Producto', quantity: 2, unitPrice: 50, discount: 0, taxRate: 15 }],
    });
    await accounting.createSaleEntry(invoice, company._id, user._id);
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('cambiar ítems y método de pago actualiza la factura y resincroniza el asiento', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'PUT', `/api/invoices/${invoice._id}`, {
      token,
      companyId: company._id,
      body: {
        paymentMethod: 'cash',
        items: [{ description: 'Producto', quantity: 3, unitPrice: 50, discount: 0, taxRate: 15 }],
      },
    });

    assert.strictEqual(status, 200);
    assert.strictEqual(body.paymentMethod, 'cash');
    assert.strictEqual(body.subtotal, 150);
    assert.strictEqual(body.taxTotal, 22.5);
    assert.strictEqual(body.total, 172.5);
    assert.strictEqual(body.accountingWarning, undefined);

    const posted = await JournalEntry.find({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      status: 'posted',
      deletedAt: null,
    });
    assert.strictEqual(posted.length, 1);
    const byCode = Object.fromEntries(posted[0].lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.01'].debit, 172.5);
    assert.strictEqual(byCode['4.1.01'].credit, 150);
    assert.strictEqual(byCode['2.1.02'].credit, 22.5);

    const voided = await JournalEntry.countDocuments({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      status: 'voided',
    });
    assert.strictEqual(voided, 1);
  });

  test('si falla la contabilización guarda la factura y devuelve accountingWarning', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'PUT', `/api/invoices/${invoice._id}`, {
      token,
      companyId: company._id,
      body: { paymentMethod: 'credit' },
    });

    assert.strictEqual(status, 200);
    assert.strictEqual(body.paymentMethod, 'credit');
    assert.match(body.accountingWarning, /cuentas contables/i);

    const fresh = await Invoice.findById(invoice._id);
    assert.strictEqual(fresh.paymentMethod, 'credit');

    const posted = await JournalEntry.find({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      status: 'posted',
      deletedAt: null,
    });
    assert.strictEqual(posted.length, 1);
    const byCode = Object.fromEntries(posted[0].lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.01'].debit, 172.5);
  });
});
