const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mongoose, startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  createAccounts,
  createSaleInvoice,
} = require('./helpers/fixtures');

// Mock del servicio SRI ANTES de cargar controller/routes (se destructura al require)
const sriService = require('../services/sri.service');
const sriState = {
  result: null,
  error: null,
  lastPayload: null,
  lastClientOptions: null,
};
sriService.createSriClient = (company, options) => {
  sriState.lastClientOptions = options;
  return { mock: true };
};
sriService.emitirFactura = async (client, payload) => {
  sriState.lastPayload = payload;
  if (sriState.error) throw sriState.error;
  return sriState.result;
};
sriService.emitirNotaCredito = async (client, payload) => {
  sriState.lastPayload = payload;
  if (sriState.error) throw sriState.error;
  return sriState.result;
};
sriService.emitirRetencion = async (client, payload) => {
  sriState.lastPayload = payload;
  if (sriState.error) throw sriState.error;
  return sriState.result;
};

const User = require('../models/User');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');
const Retention = require('../models/Retention');
const CreditNote = require('../models/CreditNote');
const Sequence = require('../models/Sequence');
const MongoSequenceProvider = require('../services/MongoSequenceProvider');
const { signToken } = require('../middleware/auth.middleware');
const facturaRoutes = require('../routes/factura.routes');
const creditNoteRoutes = require('../routes/credit-note.routes');

const { describeSriEmissionError } = sriService;

describe('describeSriEmissionError', () => {
  test('clasifica errores de validación y firma como 400', () => {
    const validation = describeSriEmissionError({
      code: 'VALIDATION',
      message: "totalDescuento: El campo 'totalDescuento' debe ser un numero mayor o igual a 0",
    });
    assert.strictEqual(validation.status, 400);
    assert.strictEqual(validation.code, 'VALIDATION');
    assert.match(validation.message, /no son válidos para el SRI/);
    assert.match(validation.message, /totalDescuento/);
    assert.match(validation.detail, /totalDescuento/);

    const signing = describeSriEmissionError({
      code: 'SIGNING',
      message: 'Certificado expirado',
    });
    assert.strictEqual(signing.status, 400);
    assert.strictEqual(signing.code, 'SIGNING');
    assert.match(signing.message, /No se pudo firmar/);
    assert.match(signing.message, /Certificado expirado/);
  });

  test('clasifica errores de comunicación como 502 reintentables', () => {
    const comm = describeSriEmissionError({
      code: 'SRI_COMMUNICATION',
      message: 'connect ETIMEDOUT',
    });
    assert.strictEqual(comm.status, 502);
    assert.strictEqual(comm.code, 'SRI_COMMUNICATION');
    assert.strictEqual(comm.retryable, true);
    assert.match(comm.message, /Error al comunicarse con el SRI/);
    assert.strictEqual(comm.detail, 'connect ETIMEDOUT');
  });

  test('preserva claveAcceso y xmlFirmado del error', () => {
    const info = describeSriEmissionError({
      code: 'SRI_COMMUNICATION',
      message: 'timeout',
      claveAcceso: '1'.repeat(49),
      xmlFirmado: '<factura>firmada</factura>',
    });
    assert.strictEqual(info.claveAcceso, '1'.repeat(49));
    assert.strictEqual(info.xmlFirmado, '<factura>firmada</factura>');
  });

  test('normaliza mensajes SRI con tipo en mayúsculas y mapea identificador a codigo', () => {
    const { mapSriMessages, normalizeSriMessageType } = require('../utils/sri-message');
    assert.strictEqual(normalizeSriMessageType('ERROR'), 'error');
    assert.strictEqual(normalizeSriMessageType('ADVERTENCIA'), 'warning');
    assert.strictEqual(normalizeSriMessageType('INFORMACION'), 'info');
    assert.strictEqual(normalizeSriMessageType(undefined), 'error');

    const mapped = mapSriMessages([
      { identificador: '70', mensaje: 'ARCHIVO NO CUMPLE', informacionAdicional: '', tipo: 'ERROR' },
      { identificador: '35', mensaje: 'ADVERTENCIA SRI', informacionAdicional: '', tipo: 'ADVERTENCIA' },
    ]);
    assert.strictEqual(mapped[0].codigo, '70');
    assert.strictEqual(mapped[0].identificador, '70');
    assert.strictEqual(mapped[0].tipo, 'error');
    assert.strictEqual(mapped[1].tipo, 'warning');
  });

  test('extrae el secuencial del número y lo usa una sola vez en el proveedor', async () => {
    assert.strictEqual(sriService.secuencialFromNumber('001-001-000000003'), '000000003');
    assert.strictEqual(sriService.secuencialFromNumber('001-001-123'), null);
    assert.strictEqual(sriService.secuencialFromNumber(undefined), null);

    let baseNext = 0;
    let baseRollback = 0;
    const base = {
      next: async () => {
        baseNext += 1;
        return '000000099';
      },
      rollback: async () => {
        baseRollback += 1;
      },
    };
    const provider = sriService.createDocumentSequenceProvider(base, '000000003');
    assert.strictEqual(await provider.next('001', '001', 'FACTURA'), '000000003');
    // Rollback tras DEVUELTO con secuencial fijo no toca el contador base.
    await provider.rollback('001', '001', 'FACTURA');
    assert.strictEqual(baseRollback, 0);
    // Reintento interno (Error 70) usa el proveedor base y su rollback.
    assert.strictEqual(await provider.next('001', '001', 'FACTURA'), '000000099');
    await provider.rollback('001', '001', 'FACTURA');
    assert.strictEqual(baseNext, 1);
    assert.strictEqual(baseRollback, 1);

    // Sin secuencial fijo se devuelve el proveedor original.
    assert.strictEqual(sriService.createDocumentSequenceProvider(base, null), base);
  });

  test('errores desconocidos o sin código caen en 502 genérico', () => {
    const err = new Error('fallo inesperado');
    const info = describeSriEmissionError(err);
    assert.strictEqual(info.status, 502);
    assert.strictEqual(info.code, null);
    assert.strictEqual(info.detail, 'fallo inesperado');
    assert.match(info.message, /No se pudo emitir/);
  });
});

describe('Emisión SRI: payloads y manejo de errores', () => {
  let db;
  let facturaServer;
  let creditNoteServer;
  let user;
  let company;
  let contact;
  let supplier;
  let token;
  let invoice;
  let retentionInvoice;
  let retention;
  let creditNote;

  before(async () => {
    db = await startTestDb();
    facturaServer = await startTestServer('/api/facturas', facturaRoutes);
    creditNoteServer = await startTestServer('/api/credit-notes', creditNoteRoutes);
    ({ user, company } = await createTestCompany({ agenteRetencion: '12345' }));
    await createAccounts(company._id);
    contact = await createTestContact(company._id, { type: 'client' });
    supplier = await createTestContact(company._id, {
      name: 'Proveedor Prueba S.A.',
      type: 'supplier',
      taxId: '1760034572001',
    });
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);

    invoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000010',
      items: [
        { description: 'Servicio', quantity: 2, unitPrice: 50, discount: 10, taxRate: 15 },
      ],
      paymentMethod: 'transfer',
    });

    retentionInvoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000020',
      items: [
        { description: 'Servicio retenido', quantity: 2, unitPrice: 50, discount: 10, taxRate: 15 },
      ],
      paymentMethod: 'transfer',
      // Autorización del sustento en la factura enlazada (fallback si el
      // snapshot de la retención no la trae).
      numeroAutorizacion: '2'.repeat(49),
    });

    retention = await Retention.create({
      company: company._id,
      number: '001-001-000000001',
      date: new Date(),
      contact: supplier._id,
      supplierSnapshot: {
        name: supplier.name,
        taxId: supplier.taxId,
        taxType: supplier.taxType,
        email: supplier.email,
        address: supplier.address,
      },
      invoice: retentionInvoice._id,
      sustento: {
        codigo: '01',
        numero: '001-001-000000020',
        fechaEmision: new Date(Date.now() - 24 * 60 * 60 * 1000),
        importeTotal: retentionInvoice.total,
      },
      rentRetentions: [{ codigo: '340', baseImponible: 90, porcentaje: 1, valor: 0.9 }],
      ivaRetentions: [{ codigo: '1', baseImponible: 13.5, porcentaje: 100, valor: 13.5 }],
      totalRetenido: 14.4,
    });

    creditNote = await CreditNote.create({
      company: company._id,
      number: '001-001-000000001',
      date: new Date(),
      invoice: invoice._id,
      invoiceNumber: invoice.number,
      invoiceDate: invoice.date,
      contact: contact._id,
      reason: 'devolucion',
      motivoSRI: 'Devolución de mercadería',
      items: [
        {
          productCode: 'PROD-001',
          description: 'Servicio',
          quantity: 1,
          unitPrice: 50,
          discount: 5,
          taxRate: 15,
        },
      ],
      subtotal: 50,
      discountTotal: 5,
      taxTotal: 6.75,
      total: 51.75,
    });
  });

  after(async () => {
    if (facturaServer) await facturaServer.close();
    if (creditNoteServer) await creditNoteServer.close();
    await db.stop();
  });

  test('emisión de factura envía totalDescuento y persiste autorización + XML', async () => {
    sriState.error = null;
    sriState.lastPayload = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '7'.repeat(49),
      numeroAutorizacion: '7'.repeat(49),
      xmlFirmado: '<factura><Signature>ok</Signature></factura>',
      mensajes: [],
    };

    const { status, body } = await apiRequest(
      facturaServer.baseUrl,
      'POST',
      '/api/facturas/emitir',
      { token, companyId: company._id, body: { invoiceId: String(invoice._id) } }
    );

    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');
    assert.strictEqual(body.sriStatus, 'authorized');
    assert.strictEqual(sriState.lastClientOptions.secuencial, '000000010');
    assert.strictEqual(sriState.lastPayload.totalDescuento, 10);
    assert.strictEqual(sriState.lastPayload.totalSinImpuestos, 90);
    assert.strictEqual(sriState.lastPayload.importeTotal, 103.5);
    assert.strictEqual(sriState.lastPayload.detalles[0].descuento, 10);
    assert.strictEqual(sriState.lastPayload.detalles[0].precioTotalSinImpuesto, 90);

    const saved = await Invoice.findById(invoice._id).select('+xmlFirmado');
    assert.strictEqual(saved.sriStatus, 'authorized');
    assert.ok(saved.xmlFirmado.includes('<Signature>ok</Signature>'));

    const xml = await apiRequest(
      facturaServer.baseUrl,
      'GET',
      `/api/facturas/${invoice._id}/xml`,
      { token, companyId: company._id }
    );
    assert.strictEqual(xml.status, 200);
    assert.match(xml.body.toString('utf8'), /<Signature>ok<\/Signature>/);
  });

  test('factura: error de validación del SDK responde 400, marca devuelta y permite reintento', async () => {
    const secondInvoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000011',
      items: [{ description: 'Servicio 2', quantity: 1, unitPrice: 20, discount: 0, taxRate: 15 }],
    });
    sriState.result = null;
    sriState.error = Object.assign(new Error("totalDescuento: campo inválido"), {
      code: 'VALIDATION',
    });

    const { status, body } = await apiRequest(
      facturaServer.baseUrl,
      'POST',
      '/api/facturas/emitir',
      { token, companyId: company._id, body: { invoiceId: String(secondInvoice._id) } }
    );

    assert.strictEqual(status, 400);
    assert.strictEqual(body.code, 'VALIDATION');
    assert.match(body.message, /no son válidos para el SRI/);
    assert.match(body.detail, /totalDescuento/);
    assert.strictEqual(body.sriStatus, 'returned');
    assert.strictEqual(body.invoiceId, String(secondInvoice._id));

    const saved = await Invoice.findById(secondInvoice._id);
    assert.strictEqual(saved.sriStatus, 'returned');
    assert.strictEqual(saved.status, 'returned');
    assert.strictEqual(saved.sriMessages[0].codigo, 'VALIDATION');
    assert.match(saved.sriMessages[0].mensaje, /totalDescuento/);

    const check = await apiRequest(
      facturaServer.baseUrl,
      'GET',
      `/api/facturas/${secondInvoice._id}/check-sri`,
      { token, companyId: company._id }
    );
    assert.strictEqual(check.status, 200);
    assert.strictEqual(check.body.canRetry, true);
    assert.strictEqual(check.body.hasXml, false);
  });

  test('factura: error de comunicación responde 502 y conserva claveAcceso/XML si existen', async () => {
    const thirdInvoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000012',
      items: [{ description: 'Servicio 3', quantity: 1, unitPrice: 30, discount: 0, taxRate: 15 }],
    });
    sriState.result = null;
    sriState.error = Object.assign(new Error('connect ETIMEDOUT'), {
      code: 'SRI_COMMUNICATION',
      claveAcceso: '9'.repeat(49),
      xmlFirmado: '<factura>parcial</factura>',
    });

    const { status, body } = await apiRequest(
      facturaServer.baseUrl,
      'POST',
      '/api/facturas/emitir',
      { token, companyId: company._id, body: { invoiceId: String(thirdInvoice._id) } }
    );

    assert.strictEqual(status, 502);
    assert.strictEqual(body.code, 'SRI_COMMUNICATION');
    assert.strictEqual(body.retryable, true);
    assert.match(body.message, /Error al comunicarse con el SRI/);

    const saved = await Invoice.findById(thirdInvoice._id).select('+xmlFirmado');
    assert.strictEqual(saved.sriStatus, 'returned');
    assert.strictEqual(saved.claveAcceso, '9'.repeat(49));
    assert.strictEqual(saved.xmlFirmado, '<factura>parcial</factura>');
  });

  test('factura: respuesta DEVUELTO con mensajes SRI en mayúsculas se guarda correctamente', async () => {
    const fourthInvoice = await createSaleInvoice(company._id, contact._id, {
      number: '001-001-000000013',
      items: [{ description: 'Servicio 4', quantity: 1, unitPrice: 40, discount: 0, taxRate: 15 }],
    });
    sriState.error = null;
    sriState.result = {
      estado: 'DEVUELTO',
      claveAcceso: '3'.repeat(49),
      xmlFirmado: '<factura>firmada</factura>',
      mensajes: [
        {
          identificador: '70',
          mensaje: 'ARCHIVO NO CUMPLE ESTRUCTURA XML',
          informacionAdicional: '',
          tipo: 'ERROR',
        },
        {
          identificador: '35',
          mensaje: 'ARCHIVO NO CUMPLE CON EL ESQUEMA',
          informacionAdicional: '',
          tipo: 'ADVERTENCIA',
        },
      ],
    };

    const { status, body } = await apiRequest(
      facturaServer.baseUrl,
      'POST',
      '/api/facturas/emitir',
      { token, companyId: company._id, body: { invoiceId: String(fourthInvoice._id) } }
    );

    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'DEVUELTO');
    assert.strictEqual(body.sriStatus, 'returned');

    const saved = await Invoice.findById(fourthInvoice._id).select('+xmlFirmado');
    assert.strictEqual(saved.sriStatus, 'returned');
    assert.strictEqual(saved.status, 'returned');
    assert.strictEqual(saved.claveAcceso, '3'.repeat(49));
    assert.strictEqual(saved.xmlFirmado, '<factura>firmada</factura>');
    assert.strictEqual(saved.sriMessages.length, 2);
    assert.strictEqual(saved.sriMessages[0].tipo, 'error');
    assert.strictEqual(saved.sriMessages[0].codigo, '70');
    assert.strictEqual(saved.sriMessages[0].identificador, '70');
    assert.strictEqual(saved.sriMessages[0].mensaje, 'ARCHIVO NO CUMPLE ESTRUCTURA XML');
    assert.strictEqual(saved.sriMessages[1].tipo, 'warning');
    assert.strictEqual(saved.sriMessages[1].codigo, '35');

    const check = await apiRequest(
      facturaServer.baseUrl,
      'GET',
      `/api/facturas/${fourthInvoice._id}/check-sri`,
      { token, companyId: company._id }
    );
    assert.strictEqual(check.status, 200);
    assert.strictEqual(check.body.hasXml, true);
    assert.strictEqual(check.body.canRetry, true);
    assert.strictEqual(check.body.sriMessages[0].tipo, 'error');
  });

  test('MongoSequenceProvider acepta COMPROBANTE_RETENCION y usa el secuencial RETENCION', async () => {
    const provider = new MongoSequenceProvider(company._id);
    const first = await provider.next('001', '001', 'COMPROBANTE_RETENCION');
    const second = await provider.next('001', '001', 'RETENCION');
    assert.strictEqual(first, '000000001');
    assert.strictEqual(second, '000000002');

    const seq = await Sequence.findOne({
      company: company._id,
      documentType: 'RETENCION',
      establecimiento: '001',
      puntoEmision: '001',
    }).lean();
    assert.strictEqual(seq.value, 2);
  });

  test('emisión de retención arma docsSustento con impuestos del sustento y retenciones', async () => {
    sriState.error = null;
    sriState.lastPayload = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '5'.repeat(49),
      numeroAutorizacion: '5'.repeat(49),
      xmlFirmado: '<comprobanteRetencion>ok</comprobanteRetencion>',
      mensajes: [],
    };

    const { status, body } = await apiRequest(
      facturaServer.baseUrl,
      'POST',
      `/api/facturas/retencion/${retention._id}`,
      { token, companyId: company._id }
    );

    assert.strictEqual(status, 200);
    assert.strictEqual(body.estado, 'AUTORIZADO');
    assert.strictEqual(body.sriStatus, 'authorized');
    assert.strictEqual(sriState.lastClientOptions.secuencial, '000000001');

    const payload = sriState.lastPayload;
    assert.strictEqual(payload.tipoComprobante, undefined);
    assert.strictEqual(payload.impuestos, undefined);
    assert.strictEqual(payload.parteRel, 'NO');
    assert.strictEqual(Array.isArray(payload.docsSustento), true);
    assert.strictEqual(payload.docsSustento.length, 1);

    const doc = payload.docsSustento[0];
    assert.strictEqual(doc.codSustento, '01');
    assert.strictEqual(doc.codDocSustento, '01');
    assert.strictEqual(doc.numDocSustento, '001-001-000000020');
    assert.strictEqual(doc.numAutDocSustento, '2'.repeat(49));
    assert.strictEqual(doc.pagoLocExt, '01');
    assert.strictEqual(doc.totalSinImpuestos, 90);
    assert.strictEqual(doc.importeTotal, 103.5);
    assert.strictEqual(doc.impuestosDocSustento.length, 1);
    assert.strictEqual(doc.impuestosDocSustento[0].codImpuestoDocSustento, '2');
    assert.strictEqual(doc.impuestosDocSustento[0].codigoPorcentaje, '4');
    assert.strictEqual(doc.impuestosDocSustento[0].tarifa, 15);
    assert.strictEqual(doc.impuestosDocSustento[0].baseImponible, 90);
    assert.strictEqual(doc.impuestosDocSustento[0].valorImpuesto, 13.5);

    assert.strictEqual(doc.retenciones.length, 2);
    assert.strictEqual(doc.retenciones[0].codigo, '1');
    assert.strictEqual(doc.retenciones[0].codigoRetencion, '340');
    assert.strictEqual(doc.retenciones[0].valorRetenido, 0.9);
    assert.strictEqual(doc.retenciones[1].codigo, '2');
    assert.strictEqual(doc.retenciones[1].codigoRetencion, '1');
    assert.strictEqual(doc.retenciones[1].valorRetenido, 13.5);

    assert.strictEqual(doc.pagos.length, 1);
    assert.strictEqual(doc.pagos[0].formaPago, '20');
    assert.strictEqual(doc.pagos[0].total, 103.5);

    const saved = await Retention.findById(retention._id).select('+xmlFirmado');
    assert.strictEqual(saved.sriStatus, 'authorized');
    assert.strictEqual(saved.xmlFirmado, '<comprobanteRetencion>ok</comprobanteRetencion>');
  });

  test('emisión de nota de crédito envía codigoPrincipal en los detalles', async () => {
    sriState.error = null;
    sriState.lastPayload = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '4'.repeat(49),
      numeroAutorizacion: '4'.repeat(49),
      xmlFirmado: '<notaCredito>ok</notaCredito>',
      mensajes: [],
    };

    const { status, body } = await apiRequest(
      creditNoteServer.baseUrl,
      'POST',
      `/api/credit-notes/${creditNote._id}/emit`,
      { token, companyId: company._id }
    );

    assert.strictEqual(status, 200);
    assert.strictEqual(body.sriStatus, 'authorized');

    const detalle = sriState.lastPayload.detalles[0];
    assert.strictEqual(detalle.codigoPrincipal, 'PROD-001');
    assert.strictEqual(detalle.codigoInterno, undefined);
    assert.strictEqual(detalle.descripcion, 'Servicio');
    assert.strictEqual(detalle.descuento, 5);
    assert.strictEqual(detalle.precioTotalSinImpuesto, 45);
    assert.strictEqual(sriState.lastPayload.totalSinImpuestos, 45);
    assert.strictEqual(sriState.lastPayload.valorModificacion, 51.75);

    const saved = await CreditNote.findById(creditNote._id).select('+xmlFirmado');
    assert.strictEqual(saved.sriStatus, 'authorized');
    assert.strictEqual(saved.xmlFirmado, '<notaCredito>ok</notaCredito>');
  });
});
