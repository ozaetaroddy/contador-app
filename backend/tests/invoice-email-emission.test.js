const { test, before, after, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  createSaleInvoice,
} = require('./helpers/fixtures');

// Mock del SRI y del servicio de correo ANTES de cargar controller/routes
const sriService = require('../services/sri.service');
const sriState = { result: null, error: null };
sriService.createSriClient = () => ({ mock: true });
sriService.emitirFactura = async () => {
  if (sriState.error) throw sriState.error;
  return sriState.result;
};

const emailService = require('../services/email.service');
const emailState = {
  calls: [],
  mode: 'success',
  lastArgs: null,
};
emailService.sendInvoiceThankYouEmail = async (invoice, company, options) => {
  emailState.lastArgs = { invoice, company, options };
  if (emailState.mode === 'throw') {
    throw new Error('SMTP caído');
  }
  if (emailState.mode === 'fail') {
    return { success: false, skipped: false, error: 'SMTP rechazó el mensaje' };
  }
  emailState.calls.push({ invoiceNumber: invoice.number, options });
  return { success: true, messageId: '<ok@example.com>' };
};

const User = require('../models/User');
const Invoice = require('../models/Invoice');
const { signToken } = require('../middleware/auth.middleware');
const facturaRoutes = require('../routes/factura.routes');

async function waitFor(check, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

describe('Correo automático al emitir facturas', () => {
  let db;
  let server;
  let user;
  let company;
  let contact;
  let token;
  let numberSeq = 100;

  const nextNumber = () => `001-001-${String(numberSeq++).padStart(9, '0')}`;

  const emitInvoice = async (invoice) => {
    await Invoice.updateOne(
      { _id: invoice._id },
      { $set: { sriStatus: 'pending', status: 'draft' } }
    );
    return apiRequest(server.baseUrl, 'POST', '/api/facturas/emitir', {
      token,
      companyId: company._id,
      body: { invoiceId: String(invoice._id) },
    });
  };

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/facturas', facturaRoutes);
    ({ user, company } = await createTestCompany());
    contact = await createTestContact(company._id, {
      type: 'client',
      email: 'cliente.factura@example.com',
    });
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);
  });

  beforeEach(() => {
    sriState.error = null;
    sriState.result = null;
    emailState.calls = [];
    emailState.mode = 'success';
    emailState.lastArgs = null;
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('envía agradecimiento con RIDE y XML tras autorizar la factura y registra emailSentAt', async () => {
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '8'.repeat(49),
      numeroAutorizacion: '8'.repeat(49),
      xmlFirmado: '<factura><Signature>ok</Signature></factura>',
      mensajes: [],
    };
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextNumber(),
    });

    const { status, body } = await emitInvoice(invoice);
    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');

    const called = await waitFor(() => emailState.calls.length === 1);
    assert.strictEqual(called, true, 'No se invocó el envío del correo');

    const { options } = emailState.lastArgs;
    assert.ok(Buffer.isBuffer(options.ridePdfBuffer), 'Debe adjuntar el RIDE en PDF');
    assert.match(options.ridePdfBuffer.toString('latin1'), /^%PDF-/);
    assert.strictEqual(options.xmlFirmado, '<factura><Signature>ok</Signature></factura>');

    const saved = await waitFor(async () => {
      const fresh = await Invoice.findById(invoice._id).lean();
      return Boolean(fresh?.emailSentAt);
    });
    assert.strictEqual(saved, true, 'Debe registrar emailSentAt tras el envío');
  });

  test('también intenta enviar el correo cuando el SRI devuelve la factura', async () => {
    sriState.result = {
      estado: 'DEVUELTO',
      claveAcceso: '9'.repeat(49),
      xmlFirmado: '<factura><Signature>devuelta</Signature></factura>',
      mensajes: [{ codigo: '70', mensaje: 'ARCHIVO NO CUMPLE', tipo: 'error' }],
    };
    const invoice = await createSaleInvoice(company._id, contact._id, {
      number: nextNumber(),
    });

    const { status, body } = await emitInvoice(invoice);
    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'DEVUELTO');
    assert.strictEqual(body.sriStatus, 'returned');

    const called = await waitFor(() => emailState.calls.length === 1);
    assert.strictEqual(called, true, 'Debe enviar el correo aunque el SRI devuelva la factura');
    assert.strictEqual(emailState.lastArgs.options.xmlFirmado, '<factura><Signature>devuelta</Signature></factura>');

    const saved = await waitFor(async () => {
      const fresh = await Invoice.findById(invoice._id).lean();
      return Boolean(fresh?.emailSentAt);
    });
    assert.strictEqual(saved, true);
  });

  test('no bloquea la emisión si el envío del correo falla o lanza error', async () => {
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '6'.repeat(49),
      numeroAutorizacion: '6'.repeat(49),
      xmlFirmado: '<factura><Signature>ok</Signature></factura>',
      mensajes: [],
    };

    emailState.mode = 'fail';
    const invoiceFail = await createSaleInvoice(company._id, contact._id, {
      number: nextNumber(),
    });
    const responseFail = await emitInvoice(invoiceFail);
    assert.strictEqual(responseFail.status, 200);
    assert.strictEqual(responseFail.body.estado, 'AUTORIZADO');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const savedFail = await Invoice.findById(invoiceFail._id).lean();
    assert.strictEqual(savedFail.sriStatus, 'authorized');
    assert.ok(!savedFail.emailSentAt, 'No debe marcar emailSentAt si el envío falló');

    emailState.mode = 'throw';
    const invoiceThrow = await createSaleInvoice(company._id, contact._id, {
      number: nextNumber(),
    });
    const responseThrow = await emitInvoice(invoiceThrow);
    assert.strictEqual(responseThrow.status, 200);
    assert.strictEqual(responseThrow.body.estado, 'AUTORIZADO');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const savedThrow = await Invoice.findById(invoiceThrow._id).lean();
    assert.strictEqual(savedThrow.sriStatus, 'authorized');
    assert.ok(!savedThrow.emailSentAt);
  });

  test('omite el correo si el contacto no tiene email', async () => {
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '5'.repeat(49),
      numeroAutorizacion: '5'.repeat(49),
      xmlFirmado: '<factura><Signature>ok</Signature></factura>',
      mensajes: [],
    };
    const contactWithoutEmail = await createTestContact(company._id, {
      name: 'Cliente Sin Correo',
      taxId: '0923456784001',
      email: undefined,
    });
    const invoice = await createSaleInvoice(company._id, contactWithoutEmail._id, {
      number: nextNumber(),
    });

    const { status, body } = await emitInvoice(invoice);
    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');

    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(emailState.calls.length, 0);
    assert.strictEqual(emailState.lastArgs, null);

    const saved = await Invoice.findById(invoice._id).lean();
    assert.ok(!saved.emailSentAt);
  });

  test('no envía correo de agradecimiento en facturas de compra', async () => {
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '4'.repeat(49),
      numeroAutorizacion: '4'.repeat(49),
      xmlFirmado: '<factura><Signature>ok</Signature></factura>',
      mensajes: [],
    };
    const supplier = await createTestContact(company._id, {
      name: 'Proveedor Correo',
      type: 'supplier',
      taxId: '1760034572001',
      email: 'proveedor@example.com',
    });
    const invoice = await createSaleInvoice(company._id, supplier._id, {
      type: 'purchase',
      number: nextNumber(),
    });

    const { status, body } = await emitInvoice(invoice);
    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');

    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(emailState.calls.length, 0);
    assert.strictEqual(emailState.lastArgs, null, 'No debe enviarse correo en compras');
  });
});
