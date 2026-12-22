const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const {
  createTestCompany,
  createTestContact,
  createAccounts,
  createSaleInvoice,
  calcTotals,
} = require('./helpers/fixtures');

const Account = require('../models/Account');
const Invoice = require('../models/Invoice');
const CreditNote = require('../models/CreditNote');
const DebitNote = require('../models/DebitNote');
const JournalEntry = require('../models/JournalEntry');
const accounting = require('../services/accounting.service');

let invoiceSeq = 0;
function nextInvoiceNumber() {
  invoiceSeq += 1;
  return `001-001-${String(invoiceSeq).padStart(9, '0')}`;
}

describe('Contabilidad automática', () => {
  let db;
  let user;
  let company;
  let contact;

  before(async () => {
    db = await startTestDb();
    ({ user, company } = await createTestCompany());
    await createAccounts(company._id);
    contact = await createTestContact(company._id);
  });

  after(async () => {
    await db.stop();
  });

  test('createSaleEntry genera asiento balanceado e idempotente', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
      paymentMethod: 'transfer',
    });

    const entry = await accounting.createSaleEntry(invoice, company._id, user._id);
    assert(entry);
    assert.strictEqual(entry.status, 'posted');
    assert.strictEqual(entry.sourceType, 'invoice_sale');
    assert.strictEqual(String(entry.sourceId), String(invoice._id));
    assert.strictEqual(entry.totalDebit, 115);
    assert.strictEqual(entry.totalCredit, 115);

    const byCode = Object.fromEntries(entry.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.02'].debit, 115);
    assert.strictEqual(byCode['4.1.01'].credit, 100);
    assert.strictEqual(byCode['2.1.02'].credit, 15);

    const again = await accounting.createSaleEntry(invoice, company._id, user._id);
    assert.strictEqual(String(again._id), String(entry._id));
    const count = await JournalEntry.countDocuments({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
    });
    assert.strictEqual(count, 1);
  });

  test('createPurchaseEntry usa Costo de ventas, IVA crédito y CxP', async () => {
    const items = [{ description: 'Compra', quantity: 2, unitPrice: 50, discount: 0, taxRate: 15 }];
    const totals = calcTotals(items);
    const invoice = await Invoice.create({
      company: company._id,
      type: 'purchase',
      number: nextInvoiceNumber(),
      date: new Date(),
      contact: contact._id,
      items,
      paymentMethod: 'credit',
      ...totals,
    });

    const entry = await accounting.createPurchaseEntry(invoice, company._id, user._id);
    assert(entry);
    assert.strictEqual(entry.sourceType, 'invoice_purchase');
    const byCode = Object.fromEntries(entry.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['5.1.01'].debit, 100);
    assert.strictEqual(byCode['1.1.04'].debit, 15);
    assert.strictEqual(byCode['2.1.01'].credit, 115);
  });

  test('nota de crédito: crea y reversa asiento con trazabilidad', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
    });
    const cn = await CreditNote.create({
      company: company._id,
      number: '001-001-000000101',
      date: new Date(),
      invoice: invoice._id,
      invoiceNumber: invoice.number,
      invoiceDate: invoice.date,
      contact: contact._id,
      reason: 'devolucion',
      items: [{ description: 'Devolución', quantity: 1, unitPrice: 50, taxRate: 15 }],
      createdBy: user._id,
    });
    assert.strictEqual(cn.subtotal, 50);
    assert.strictEqual(cn.total, 57.5);

    const entry = await accounting.createCreditNoteEntry(cn, company._id, user._id);
    assert(entry);
    assert.strictEqual(entry.sourceType, 'credit_note');
    const byCode = Object.fromEntries(entry.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['4.1.01'].debit, 50);
    assert.strictEqual(byCode['2.1.02'].debit, 7.5);
    assert.strictEqual(byCode['1.1.03'].credit, 57.5);

    const reversal = await accounting.reverseEntryForCreditNote(
      cn,
      company._id,
      user._id,
      'Prueba anulación'
    );
    assert(reversal);
    assert.strictEqual(reversal.original.status, 'voided');
    assert.strictEqual(reversal.reversal.status, 'posted');
    assert.strictEqual(reversal.reversal.sourceType, 'adjustment');
    assert.strictEqual(reversal.reversal.totalDebit, 57.5);
    assert.strictEqual(String(reversal.reversal.reversalOf), String(entry._id));
  });

  test('nota de débito: crea y reversa asiento con trazabilidad', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
    });
    const dn = await DebitNote.create({
      company: company._id,
      number: '001-001-000000102',
      date: new Date(),
      invoice: invoice._id,
      invoiceNumber: invoice.number,
      invoiceDate: invoice.date,
      contact: contact._id,
      reason: 'intereses',
      items: [{ description: 'Interés', quantity: 1, unitPrice: 10, taxRate: 15 }],
      createdBy: user._id,
    });
    assert.strictEqual(dn.total, 11.5);

    const entry = await accounting.createDebitNoteEntry(dn, company._id, user._id);
    assert(entry);
    assert.strictEqual(entry.sourceType, 'debit_note');
    const byCode = Object.fromEntries(entry.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.03'].debit, 11.5);
    assert.strictEqual(byCode['4.1.01'].credit, 10);
    assert.strictEqual(byCode['2.1.02'].credit, 1.5);

    const reversal = await accounting.reverseEntryForDebitNote(
      dn,
      company._id,
      user._id,
      'Prueba anulación'
    );
    assert(reversal);
    assert.strictEqual(reversal.original.status, 'voided');
    assert.strictEqual(reversal.reversal.status, 'posted');
    assert.strictEqual(reversal.reversal.totalDebit, 11.5);
    assert.strictEqual(String(reversal.reversal.reversalOf), String(entry._id));
  });

  test('syncEntryForInvoice crea, no duplica si coincide y resincroniza si cambió', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
      paymentMethod: 'transfer',
    });
    const created = await accounting.syncEntryForInvoice(invoice, company._id, user._id);
    assert(created);
    assert.strictEqual(created.status, 'posted');

    const same = await accounting.syncEntryForInvoice(invoice, company._id, user._id);
    assert.strictEqual(String(same._id), String(created._id));
    assert.strictEqual(
      await JournalEntry.countDocuments({
        company: company._id,
        sourceType: 'invoice_sale',
        sourceId: invoice._id,
        status: 'posted',
      }),
      1
    );

    // Cambiar método de pago cambia la cuenta de contrapartida (Bancos -> Caja)
    invoice.paymentMethod = 'cash';
    await invoice.save();
    const synced = await accounting.syncEntryForInvoice(invoice, company._id, user._id);
    assert(synced);
    assert.notStrictEqual(String(synced._id), String(created._id));
    const byCode = Object.fromEntries(synced.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.01'].debit, 115);
    assert(!byCode['1.1.02']);

    const oldEntry = await JournalEntry.findById(created._id);
    assert.strictEqual(oldEntry.status, 'voided');
    assert(oldEntry.reversedBy);
    const posted = await JournalEntry.find({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      status: 'posted',
      deletedAt: null,
    });
    assert.strictEqual(posted.length, 1);
  });

  test('syncEntryForInvoice rechaza actualización si faltan cuentas sin anular el asiento previo', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
      paymentMethod: 'transfer',
    });
    const entry = await accounting.createSaleEntry(invoice, company._id, user._id);
    await Account.updateOne(
      { company: company._id, code: '1.1.03' },
      { $set: { active: false } }
    );
    try {
      invoice.paymentMethod = 'credit';
      await invoice.save();
      await assert.rejects(
        () => accounting.syncEntryForInvoice(invoice, company._id, user._id),
        (err) => err.code === 'ACCOUNTING_ACCOUNTS_MISSING'
      );
    } finally {
      await Account.updateOne(
        { company: company._id, code: '1.1.03' },
        { $set: { active: true } }
      );
    }
    const original = await JournalEntry.findById(entry._id);
    assert.strictEqual(original.status, 'posted');
    assert.strictEqual(original.deletedAt, null);
  });

  test('syncEntryForInvoice restaura el asiento previo si falla la creación del nuevo', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
      paymentMethod: 'transfer',
    });
    const original = await accounting.createSaleEntry(invoice, company._id, user._id);
    assert(original);

    const realCreate = JournalEntry.create;
    let calls = 0;
    JournalEntry.create = async (...args) => {
      calls += 1;
      // 1: asiento de reversión; 2: nuevo asiento (falla); 3: restauración
      if (calls === 2) throw new Error('fallo simulado al crear asiento');
      return realCreate.apply(JournalEntry, args);
    };

    try {
      invoice.paymentMethod = 'cash';
      await invoice.save();
      await assert.rejects(
        () => accounting.syncEntryForInvoice(invoice, company._id, user._id),
        /fallo simulado al crear asiento/
      );
    } finally {
      JournalEntry.create = realCreate;
    }

    const old = await JournalEntry.findById(original._id);
    assert.strictEqual(old.status, 'voided');

    const restored = await JournalEntry.findOne({
      company: company._id,
      sourceType: 'invoice_sale',
      sourceId: invoice._id,
      status: 'posted',
      deletedAt: null,
    });
    assert(restored);
    assert.notStrictEqual(String(restored._id), String(original._id));
    assert.match(restored.description, /restaurado/);
    const byCode = Object.fromEntries(restored.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.02'].debit, 115);
    assert.strictEqual(byCode['4.1.01'].credit, 100);
    assert.strictEqual(byCode['2.1.02'].credit, 15);
  });

  test('reverseEntryForInvoice anula el asiento activo', async () => {
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextInvoiceNumber(),
    });
    const entry = await accounting.createSaleEntry(invoice, company._id, user._id);
    const result = await accounting.reverseEntryForInvoice(
      invoice,
      company._id,
      user._id,
      'Factura eliminada'
    );
    assert(result);
    assert.strictEqual(result.original.status, 'voided');
    assert.strictEqual(result.reversal.status, 'posted');
    assert.strictEqual(
      await JournalEntry.countDocuments({
        company: company._id,
        sourceType: 'invoice_sale',
        sourceId: invoice._id,
        status: 'posted',
      }),
      0
    );
    assert(await JournalEntry.findById(entry._id));
  });
});
