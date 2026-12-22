const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mongoose, startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  createAccounts,
  createSaleInvoice,
  createAuthorizedInvoice,
} = require('./helpers/fixtures');

// Mock del servicio SRI ANTES de cargar controller/routes (se destructuring al require)
const sriService = require('../services/sri.service');
const sriState = {
  result: null,
  error: null,
  lastPayload: null,
};
sriService.createSriClient = () => ({ mock: true });
sriService.emitirNotaDebito = async (client, payload) => {
  sriState.lastPayload = payload;
  if (sriState.error) throw sriState.error;
  return sriState.result;
};

const User = require('../models/User');
const Invoice = require('../models/Invoice');
const DebitNote = require('../models/DebitNote');
const JournalEntry = require('../models/JournalEntry');
const { signToken } = require('../middleware/auth.middleware');
const accounting = require('../services/accounting.service');
const debitNoteRoutes = require('../routes/debit-note.routes');

describe('Notas de débito (API + SRI + contabilidad)', () => {
  let db;
  let server;
  let user;
  let company;
  let contact;
  let token;
  let authorizedInvoice;
  let draftInvoice;
  let authorizedNote;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/debit-notes', debitNoteRoutes);
    ({ user, company } = await createTestCompany());
    await createAccounts(company._id);
    contact = await createTestContact(company._id);
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);

    authorizedInvoice = await createAuthorizedInvoice(company._id, contact._id, {
      number: '001-001-000000001',
      items: [{ description: 'Producto', quantity: 2, unitPrice: 50, discount: 0, taxRate: 15 }],
    });
    draftInvoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000002',
      items: [{ description: 'Producto', quantity: 1, unitPrice: 30, discount: 0, taxRate: 15 }],
    });
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('crear nota de débito sobre factura autorizada calcula totales y enlaza factura', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(authorizedInvoice._id),
        reason: 'intereses',
        items: [{ description: 'Interés por mora', quantity: 1, unitPrice: 10, taxRate: 15 }],
      },
    });

    assert.strictEqual(status, 201);
    assert.strictEqual(body.number, '001-001-000000001');
    assert.strictEqual(body.subtotal, 10);
    assert.strictEqual(body.taxTotal, 1.5);
    assert.strictEqual(body.total, 11.5);
    assert.strictEqual(body.motivoSRI, 'Intereses por mora');
    assert.strictEqual(body.sriStatus, 'pending');
    assert.strictEqual(body.invoiceNumber, authorizedInvoice.number);
    assert.strictEqual(body.buyerSnapshot.taxId, contact.taxId);

    authorizedNote = body;
    const freshInvoice = await Invoice.findById(authorizedInvoice._id);
    assert(freshInvoice.debitNotes.map(String).includes(String(body._id)));
  });

  test('crear nota de débito permite factura no autorizada (solo bloquea cancelada) y valida motivo', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(draftInvoice._id),
        reason: 'recargo',
        items: [{ description: 'Recargo', quantity: 1, unitPrice: 5, taxRate: 0 }],
      },
    });
    assert.strictEqual(status, 201);
    assert.strictEqual(body.total, 5);

    const other = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(draftInvoice._id),
        reason: 'otros',
        items: [{ description: 'Otro', quantity: 1, unitPrice: 5, taxRate: 0 }],
      },
    });
    assert.strictEqual(other.status, 400);
    assert.strictEqual(other.body.code, 'REASON_DETAIL_REQUIRED');
  });

  test('actualizar borrador recalcula totales', async () => {
    const { status, body } = await apiRequest(
      server.baseUrl,
      'PUT',
      `/api/debit-notes/${authorizedNote._id}`,
      {
        token,
        companyId: company._id,
        body: {
          items: [{ description: 'Interés actualizado', quantity: 2, unitPrice: 10, taxRate: 15 }],
        },
      }
    );
    assert.strictEqual(status, 200);
    assert.strictEqual(body.subtotal, 20);
    assert.strictEqual(body.taxTotal, 3);
    assert.strictEqual(body.total, 23);
    assert.strictEqual(body.items[0].description, 'Interés actualizado');
  });

  test('emitir al SRI autoriza, genera asiento contable y expone XML/RIDE', async () => {
    sriState.error = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '9'.repeat(49),
      numeroAutorizacion: '8'.repeat(49),
      xmlFirmado: '<notaDebito>ok</notaDebito>',
      mensajes: [],
    };

    const { status, body } = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${authorizedNote._id}/emit`,
      { token, companyId: company._id }
    );

    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');
    assert.strictEqual(body.sriStatus, 'authorized');
    assert.strictEqual(body.claveAcceso, '9'.repeat(49));
    assert.strictEqual(body.accountingWarning, undefined);

    assert.match(sriState.lastPayload.fechaEmision, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.match(sriState.lastPayload.fechaEmisionDocSustento, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.strictEqual(sriState.lastPayload.codDocModificado, '01');
    assert.strictEqual(sriState.lastPayload.numDocModificado, authorizedInvoice.number);
    assert.strictEqual(sriState.lastPayload.totalSinImpuestos, 20);
    assert.strictEqual(sriState.lastPayload.valorTotal, 23);
    assert.strictEqual(sriState.lastPayload.tipoIdentificacionComprador, '04');
    assert.strictEqual(sriState.lastPayload.razonSocialComprador, 'Cliente Prueba S.A.');
    assert.strictEqual(sriState.lastPayload.identificacionComprador, contact.taxId);
    assert.strictEqual(sriState.lastPayload.impuestos.length, 1);
    assert.strictEqual(sriState.lastPayload.impuestos[0].codigoPorcentaje, '4');
    assert.strictEqual(sriState.lastPayload.impuestos[0].baseImponible, 20);
    assert.strictEqual(sriState.lastPayload.impuestos[0].valor, 3);
    assert.strictEqual(sriState.lastPayload.motivos[0].razon, 'Intereses por mora');
    assert.strictEqual(sriState.lastPayload.motivos[0].valor, 23);

    const dbNote = await DebitNote.findById(authorizedNote._id).select('+xmlFirmado');
    assert.strictEqual(dbNote.sriStatus, 'authorized');
    assert.strictEqual(dbNote.numeroAutorizacion, '8'.repeat(49));
    assert.strictEqual(dbNote.xmlFirmado, '<notaDebito>ok</notaDebito>');

    const entry = await JournalEntry.findOne({
      company: company._id,
      sourceType: 'debit_note',
      sourceId: dbNote._id,
      status: 'posted',
    });
    assert(entry);
    assert.strictEqual(entry.totalDebit, 23);
    assert.strictEqual(entry.totalCredit, 23);
    const byCode = Object.fromEntries(entry.lines.map((l) => [l.accountCode, l]));
    assert.strictEqual(byCode['1.1.03'].debit, 23);
    assert.strictEqual(byCode['4.1.01'].credit, 20);
    assert.strictEqual(byCode['2.1.02'].credit, 3);

    const xml = await apiRequest(
      server.baseUrl,
      'GET',
      `/api/debit-notes/${authorizedNote._id}/xml`,
      { token, companyId: company._id }
    );
    assert.strictEqual(xml.status, 200);
    assert.match(xml.headers.get('content-type'), /application\/xml/);
    assert.match(xml.body.toString('utf8'), /<notaDebito>ok<\/notaDebito>/);

    const ride = await apiRequest(
      server.baseUrl,
      'GET',
      `/api/debit-notes/${authorizedNote._id}/ride`,
      { token, companyId: company._id }
    );
    assert.strictEqual(ride.status, 200);
    assert.match(ride.headers.get('content-type'), /application\/pdf/);
    assert.strictEqual(ride.body.subarray(0, 5).toString(), '%PDF-');
  });

  test('nota autorizada no se edita, no se reemite ni se anula', async () => {
    const put = await apiRequest(
      server.baseUrl,
      'PUT',
      `/api/debit-notes/${authorizedNote._id}`,
      {
        token,
        companyId: company._id,
        body: { reason: 'ajuste' },
      }
    );
    assert.strictEqual(put.status, 400);
    assert.strictEqual(put.body.code, 'DEBIT_NOTE_AUTHORIZED');

    const emitAgain = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${authorizedNote._id}/emit`,
      { token, companyId: company._id }
    );
    assert.strictEqual(emitAgain.status, 400);

    const cancel = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${authorizedNote._id}/cancel`,
      { token, companyId: company._id }
    );
    assert.strictEqual(cancel.status, 400);
    assert.strictEqual(cancel.body.code, 'DEBIT_NOTE_AUTHORIZED');
  });

  test('error técnico del SRI deja estado error con clave y permite reintentar', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(authorizedInvoice._id),
        reason: 'ajuste',
        items: [{ description: 'Ajuste', quantity: 1, unitPrice: 4, taxRate: 15 }],
      },
    });
    assert.strictEqual(created.status, 201);

    sriState.error = Object.assign(new Error('timeout SRI'), {
      claveAcceso: '7'.repeat(49),
    });
    const failed = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${created.body._id}/emit`,
      { token, companyId: company._id }
    );
    assert.strictEqual(failed.status, 502);
    assert.strictEqual(failed.body.sriStatus, 'error');

    const dbNote = await DebitNote.findById(created.body._id);
    assert.strictEqual(dbNote.sriStatus, 'error');
    assert.strictEqual(dbNote.sriMessages[0].codigo, 'TECH');
    assert.strictEqual(dbNote.claveAcceso, '7'.repeat(49));
    assert.strictEqual(
      await JournalEntry.countDocuments({
        company: company._id,
        sourceType: 'debit_note',
        sourceId: dbNote._id,
      }),
      0
    );

    sriState.error = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '6'.repeat(49),
      numeroAutorizacion: '5'.repeat(49),
      xmlFirmado: '<notaDebito>retry</notaDebito>',
      mensajes: [],
    };
    const retried = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${created.body._id}/emit`,
      { token, companyId: company._id }
    );
    assert.strictEqual(retried.status, 200);
    assert.strictEqual(retried.body.sriStatus, 'authorized');
    assert.strictEqual(
      await JournalEntry.countDocuments({
        company: company._id,
        sourceType: 'debit_note',
        sourceId: created.body._id,
        status: 'posted',
      }),
      1
    );
  });

  test('anular y eliminar reversan el asiento contable y actualizan la factura', async () => {
    // Nota 1: se marca como devuelta para poder anularla (simula corrección)
    const create1 = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(authorizedInvoice._id),
        reason: 'ajuste',
        items: [{ description: 'Ajuste 1', quantity: 1, unitPrice: 6, taxRate: 15 }],
      },
    });
    assert.strictEqual(create1.status, 201);
    const note1 = await DebitNote.findById(create1.body._id);
    await accounting.createDebitNoteEntry(note1, company._id, user._id);
    note1.sriStatus = 'returned';
    await note1.save();

    const cancel = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/debit-notes/${note1._id}/cancel`,
      { token, companyId: company._id }
    );
    assert.strictEqual(cancel.status, 200);
    const cancelled = await DebitNote.findById(note1._id);
    assert(cancelled.deletedAt);
    assert.strictEqual(cancelled.sriStatus, 'cancelled');

    const entries1 = await JournalEntry.find({
      company: company._id,
      sourceType: 'debit_note',
      sourceId: note1._id,
    });
    assert.strictEqual(entries1.length, 1);
    assert.strictEqual(entries1[0].status, 'voided');

    const reversals1 = await JournalEntry.find({
      company: company._id,
      reversalOf: entries1[0]._id,
      status: 'posted',
    });
    assert.strictEqual(reversals1.length, 1);

    const listDefault = await apiRequest(server.baseUrl, 'GET', '/api/debit-notes', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(listDefault.status, 200);
    assert(!listDefault.body.data.map((n) => String(n._id)).includes(String(note1._id)));

    const listExplicitFalse = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?includeDeleted=0',
      { token, companyId: company._id }
    );
    assert(!listExplicitFalse.body.data.map((n) => String(n._id)).includes(String(note1._id)));

    const listDeleted = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?includeDeleted=true',
      { token, companyId: company._id }
    );
    assert(listDeleted.body.data.map((n) => String(n._id)).includes(String(note1._id)));

    // Nota 2: eliminación física con reversión y desenlace de factura
    const create2 = await apiRequest(server.baseUrl, 'POST', '/api/debit-notes', {
      token,
      companyId: company._id,
      body: {
        invoice: String(authorizedInvoice._id),
        reason: 'ajuste',
        items: [{ description: 'Ajuste 2', quantity: 1, unitPrice: 7, taxRate: 15 }],
      },
    });
    assert.strictEqual(create2.status, 201);
    const note2 = await DebitNote.findById(create2.body._id);
    await accounting.createDebitNoteEntry(note2, company._id, user._id);

    const removed = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/debit-notes/${note2._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(removed.status, 200);
    assert.strictEqual(await DebitNote.findById(note2._id), null);

    const entries2 = await JournalEntry.find({
      company: company._id,
      sourceType: 'debit_note',
      sourceId: note2._id,
    });
    assert.strictEqual(entries2.length, 1);
    assert.strictEqual(entries2[0].status, 'voided');

    const inv = await Invoice.findById(authorizedInvoice._id);
    assert(!inv.debitNotes.map(String).includes(String(note2._id)));
  });

  test('listar con fechas inválidas o rango invertido devuelve 400', async () => {
    const badFrom = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?from=no-es-fecha',
      { token, companyId: company._id }
    );
    assert.strictEqual(badFrom.status, 400);
    assert.match(badFrom.body.message, /from/);

    const badTo = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?to=2026-99-99',
      { token, companyId: company._id }
    );
    assert.strictEqual(badTo.status, 400);
    assert.match(badTo.body.message, /to/);

    const reversed = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?from=2026-12-31&to=2026-01-01',
      { token, companyId: company._id }
    );
    assert.strictEqual(reversed.status, 400);
    assert.match(reversed.body.message, /posterior/);

    const valid = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/debit-notes?from=2026-01-01&to=2026-12-31',
      { token, companyId: company._id }
    );
    assert.strictEqual(valid.status, 200);
  });
});
