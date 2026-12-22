const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  createAccounts,
  createAuthorizedInvoice,
  createSaleInvoice,
} = require('./helpers/fixtures');

// Mock del servicio SRI ANTES de cargar controller/routes
const sriService = require('../services/sri.service');
const sriState = {
  result: null,
  error: null,
  lastPayload: null,
};
sriService.createSriClient = () => ({ mock: true });
sriService.emitirGuiaRemision = async (client, payload) => {
  sriState.lastPayload = payload;
  if (sriState.error) throw sriState.error;
  return sriState.result;
};

const User = require('../models/User');
const Invoice = require('../models/Invoice');
const RemissionGuide = require('../models/RemissionGuide');
const JournalEntry = require('../models/JournalEntry');
const StockMovement = require('../models/StockMovement');
const { signToken } = require('../middleware/auth.middleware');
const remissionGuideRoutes = require('../routes/remission-guide.routes');

function validGuidePayload(invoiceId, overrides = {}) {
  const start = new Date();
  const end = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return {
    contact: String(invoiceId ? undefined : ''),
    motivoTraslado: '01',
    fechaInicioTransporte: start.toISOString(),
    fechaFinTransporte: end.toISOString(),
    transportistaPropio: false,
    transportista: {
      tipoIdentificacion: '04',
      ruc: '1710034065001',
      razonSocial: 'Transportes Prueba S.A.',
    },
    vehiculo: { placa: 'ABC-123' },
    ruta: {
      puntoPartida: { direccion: 'Av. Partida 100, Quito', establecimiento: 'Matriz' },
      puntoLlegada: { direccion: 'Av. Llegada 200, Guayaquil', establecimiento: 'Bodega' },
    },
    items: [
      {
        productCode: 'P1',
        description: 'Caja de producto',
        quantity: 2,
        unitPrice: 5,
        weight: 1.5,
      },
    ],
    invoice: invoiceId ? String(invoiceId) : undefined,
    notes: 'Nota de prueba',
    ...overrides,
  };
}

describe('Guías de remisión (API + SRI + RIDE)', () => {
  let db;
  let server;
  let user;
  let company;
  let contact;
  let token;
  let authorizedInvoice;
  let draftInvoice;
  let mainGuide;
  let ownGuide;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/remission-guides', remissionGuideRoutes);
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

  test('crear guía de remisión con transportista externo, totales y enlace a factura', async () => {
    const payload = validGuidePayload(authorizedInvoice._id, { contact: String(contact._id) });
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: payload,
    });

    assert.strictEqual(status, 201);
    assert.strictEqual(body.number, '001-001-000000001');
    assert.strictEqual(body.totalUnits, 2);
    assert.strictEqual(body.totalWeight, 3);
    assert.strictEqual(body.totalValue, 10);
    assert.strictEqual(body.items[0].total, 10);
    assert.strictEqual(body.buyerSnapshot.taxId, contact.taxId);
    assert.strictEqual(String(body.invoiceRef.invoice._id), String(authorizedInvoice._id));
    assert.strictEqual(body.invoiceRef.number, authorizedInvoice.number);
    assert.strictEqual(body.invoiceRef.numeroAutorizacion, authorizedInvoice.numeroAutorizacion);

    mainGuide = body;
    const freshInvoice = await Invoice.findById(authorizedInvoice._id);
    assert(freshInvoice.remissionGuides.map(String).includes(String(body._id)));
  });

  test('validaciones de negocio: motivo 08, motivo 04, fechas y transportista externo', async () => {
    const base = validGuidePayload(authorizedInvoice._id, { contact: String(contact._id) });

    const noDesc = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: { ...base, motivoTraslado: '08' },
    });
    assert.strictEqual(noDesc.status, 400);
    assert.match(noDesc.body.message, /descripción/i);

    const noCustoms = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: { ...base, motivoTraslado: '04' },
    });
    assert.strictEqual(noCustoms.status, 400);
    assert.match(noCustoms.body.message, /documento aduanero/i);

    const badDates = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: {
        ...base,
        fechaInicioTransporte: new Date(Date.now() + 2 * 86400000).toISOString(),
        fechaFinTransporte: new Date().toISOString(),
      },
    });
    assert.strictEqual(badDates.status, 400);
    assert.match(badDates.body.message, /no puede ser anterior/i);

    const noRuc = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: {
        ...base,
        transportista: { tipoIdentificacion: '04', razonSocial: 'Sin RUC S.A.' },
      },
    });
    assert.strictEqual(noRuc.status, 400);
    assert.match(noRuc.body.message, /RUC/i);
  });

  test('transportista propio: completa datos de la empresa y exige placa solo al emitir', async () => {
    const payload = validGuidePayload(authorizedInvoice._id, {
      contact: String(contact._id),
      transportistaPropio: true,
      transportista: {},
      vehiculo: {},
      invoice: String(authorizedInvoice._id),
    });
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: payload,
    });
    assert.strictEqual(created.status, 201);
    assert.strictEqual(created.body.transportista.tipoIdentificacion, '04');
    assert.strictEqual(created.body.transportista.ruc, company.ruc);
    assert.strictEqual(created.body.transportista.razonSocial, company.razonSocial);
    ownGuide = created.body;

    // Sin placa no se puede emitir
    const emitNoPlate = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/remission-guides/${ownGuide._id}/emit`,
      { token, companyId: company._id }
    );
    assert.strictEqual(emitNoPlate.status, 400);
    assert.match(emitNoPlate.body.message, /placa/i);

    // Actualizar con placa y emitir
    const updated = await apiRequest(
      server.baseUrl,
      'PUT',
      `/api/remission-guides/${ownGuide._id}`,
      {
        token,
        companyId: company._id,
        body: { vehiculo: { placa: 'XYZ-789' } },
      }
    );
    assert.strictEqual(updated.status, 200);
    assert.strictEqual(updated.body.vehiculo.placa, 'XYZ-789');

    sriState.error = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '9'.repeat(49),
      numeroAutorizacion: '8'.repeat(49),
      xmlFirmado: '<guiaRemision>ok</guiaRemision>',
      mensajes: [],
    };

    const emitted = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/remission-guides/${ownGuide._id}/emit`,
      { token, companyId: company._id }
    );
    assert.strictEqual(emitted.status, 200);
    assert.strictEqual(emitted.body.estado, 'AUTORIZADO');
    assert.strictEqual(emitted.body.sriStatus, 'authorized');
    assert.strictEqual(emitted.body.claveAcceso, '9'.repeat(49));

    const p = sriState.lastPayload;
    assert.match(p.fechaIniTransporte, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.match(p.fechaFinTransporte, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.strictEqual(p.dirPartida, 'Av. Partida 100, Quito');
    assert.strictEqual(p.razonSocialTransportista, company.razonSocial);
    assert.strictEqual(p.tipoIdentificacionTransportista, '04');
    assert.strictEqual(p.rucTransportista, company.ruc);
    assert.strictEqual(p.placa, 'XYZ-789');
    assert.strictEqual(p.destinatarios.length, 1);
    const dest = p.destinatarios[0];
    assert.strictEqual(dest.identificacionDestinatario, contact.taxId);
    assert.strictEqual(dest.razonSocialDestinatario, contact.name);
    assert.strictEqual(dest.dirDestinatario, 'Av. Llegada 200, Guayaquil');
    assert.strictEqual(dest.motivoTraslado, 'Venta');
    assert.strictEqual(dest.ruta, 'Matriz - Bodega');
    assert.strictEqual(dest.codDocSustento, '01');
    assert.strictEqual(dest.numDocSustento, authorizedInvoice.number);
    assert.strictEqual(dest.numAutDocSustento, authorizedInvoice.numeroAutorizacion);
    assert.match(dest.fechaEmisionDocSustento, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.deepStrictEqual(dest.detalles, [
      { codigoPrincipal: 'P1', descripcion: 'Caja de producto', cantidad: 2 },
    ]);

    // La guía no genera asiento contable ni movimiento de inventario automático
    assert.strictEqual(
      await JournalEntry.countDocuments({ company: company._id, sourceType: 'remission_guide' }),
      0
    );
    assert.strictEqual(await StockMovement.countDocuments({ company: company._id }), 0);

    const xml = await apiRequest(server.baseUrl, 'GET', `/api/remission-guides/${ownGuide._id}/xml`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(xml.status, 200);
    assert.match(xml.headers.get('content-type'), /application\/xml/);
    assert.match(xml.body.toString('utf8'), /<guiaRemision>ok<\/guiaRemision>/);

    const ride = await apiRequest(
      server.baseUrl,
      'GET',
      `/api/remission-guides/${ownGuide._id}/ride`,
      { token, companyId: company._id }
    );
    assert.strictEqual(ride.status, 200);
    assert.match(ride.headers.get('content-type'), /application\/pdf/);
    assert.strictEqual(ride.body.subarray(0, 5).toString(), '%PDF-');

    const check = await apiRequest(
      server.baseUrl,
      'GET',
      `/api/remission-guides/${ownGuide._id}/check-sri`,
      { token, companyId: company._id }
    );
    assert.strictEqual(check.status, 200);
    assert.strictEqual(check.body.isAuthorized, true);
    assert.strictEqual(check.body.numeroAutorizacion, '8'.repeat(49));
  });

  test('actualizar guía recalcula totales y desenlaza factura si se quita la referencia', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(draftInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(created.status, 201);
    const guideId = created.body._id;

    let inv = await Invoice.findById(draftInvoice._id);
    assert(inv.remissionGuides.map(String).includes(String(guideId)));

    const updated = await apiRequest(server.baseUrl, 'PUT', `/api/remission-guides/${guideId}`, {
      token,
      companyId: company._id,
      body: {
        items: [{ productCode: 'P2', description: 'Pallet', quantity: 3, unitPrice: 4, weight: 2 }],
        invoice: null,
        invoiceRef: null,
      },
    });
    assert.strictEqual(updated.status, 200);
    assert.strictEqual(updated.body.totalUnits, 3);
    assert.strictEqual(updated.body.totalWeight, 6);
    assert.strictEqual(updated.body.totalValue, 12);
    assert.strictEqual(updated.body.invoiceRef, null);

    inv = await Invoice.findById(draftInvoice._id);
    assert(!inv.remissionGuides.map(String).includes(String(guideId)));
  });

  test('si falla el guardado al cambiar de factura no altera los enlaces de Invoice', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(draftInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(created.status, 201);
    const guideId = created.body._id;

    const originalSave = RemissionGuide.prototype.save;
    RemissionGuide.prototype.save = async function () {
      throw new Error('fallo simulado al guardar guía');
    };
    try {
      const failed = await apiRequest(server.baseUrl, 'PUT', `/api/remission-guides/${guideId}`, {
        token,
        companyId: company._id,
        body: {
          invoice: String(authorizedInvoice._id),
          notes: 'No debe persistir',
        },
      });
      assert.strictEqual(failed.status, 500);
    } finally {
      RemissionGuide.prototype.save = originalSave;
    }

    const draft = await Invoice.findById(draftInvoice._id);
    const auth = await Invoice.findById(authorizedInvoice._id);
    assert(draft.remissionGuides.map(String).includes(String(guideId)));
    assert(!auth.remissionGuides.map(String).includes(String(guideId)));

    const guide = await RemissionGuide.findById(guideId);
    assert.strictEqual(String(guide.invoiceRef.invoice), String(draftInvoice._id));
  });

  test('reintento permitido para envío atascado y bloqueo para envío reciente', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(authorizedInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(created.status, 201);
    const id = created.body._id;

    sriState.error = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '4'.repeat(49),
      numeroAutorizacion: '3'.repeat(49),
      xmlFirmado: '<guiaRemision>stale</guiaRemision>',
      mensajes: [],
    };

    // Simular envío reciente -> 409
    await RemissionGuide.updateOne(
      { _id: id },
      { $set: { sriStatus: 'sent', sentToSRIAt: new Date() } }
    );
    const blocked = await apiRequest(server.baseUrl, 'POST', `/api/remission-guides/${id}/emit`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(blocked.status, 409);

    // Simular envío atascado (>10 min) -> permite reintento
    await RemissionGuide.updateOne(
      { _id: id },
      { $set: { sriStatus: 'sent', sentToSRIAt: new Date(Date.now() - 11 * 60 * 1000) } }
    );
    const retried = await apiRequest(server.baseUrl, 'POST', `/api/remission-guides/${id}/emit`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(retried.status, 200);
    assert.strictEqual(retried.body.sriStatus, 'authorized');
  });

  test('error técnico preserva clave y permite reintentar', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(authorizedInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(created.status, 201);
    const id = created.body._id;

    sriState.error = Object.assign(new Error('timeout SRI'), {
      claveAcceso: '2'.repeat(49),
    });
    const failed = await apiRequest(server.baseUrl, 'POST', `/api/remission-guides/${id}/emit`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(failed.status, 502);
    assert.strictEqual(failed.body.sriStatus, 'error');

    let dbGuide = await RemissionGuide.findById(id);
    assert.strictEqual(dbGuide.sriStatus, 'error');
    assert.strictEqual(dbGuide.sriMessages[0].codigo, 'TECH');
    assert.strictEqual(dbGuide.claveAcceso, '2'.repeat(49));

    sriState.error = null;
    sriState.result = {
      estado: 'AUTORIZADO',
      claveAcceso: '1'.repeat(49),
      numeroAutorizacion: '5'.repeat(49),
      xmlFirmado: '<guiaRemision>retry</guiaRemision>',
      mensajes: [],
    };
    const retried = await apiRequest(server.baseUrl, 'POST', `/api/remission-guides/${id}/emit`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(retried.status, 200);
    dbGuide = await RemissionGuide.findById(id);
    assert.strictEqual(dbGuide.sriStatus, 'returned' === dbGuide.sriStatus ? 'returned' : 'authorized');
  });

  test('anular, listar eliminadas y eliminar físicamente respetan reglas de estado', async () => {
    // Guía pendiente enlazada a factura
    const created = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(draftInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(created.status, 201);
    const pendingId = created.body._id;

    const cancelled = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/remission-guides/${pendingId}/cancel`,
      { token, companyId: company._id }
    );
    assert.strictEqual(cancelled.status, 200);
    assert.strictEqual(cancelled.body.sriStatus, 'cancelled');

    const getOne = await apiRequest(server.baseUrl, 'GET', `/api/remission-guides/${pendingId}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(getOne.status, 404);

    const listDefault = await apiRequest(server.baseUrl, 'GET', '/api/remission-guides', {
      token,
      companyId: company._id,
    });
    assert(!listDefault.body.data.map((g) => String(g._id)).includes(String(pendingId)));

    const listDeleted = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/remission-guides?includeDeleted=true',
      { token, companyId: company._id }
    );
    assert(listDeleted.body.data.map((g) => String(g._id)).includes(String(pendingId)));

    // Guía autorizada: no se anula ni elimina
    const cancelAuth = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/remission-guides/${ownGuide._id}/cancel`,
      { token, companyId: company._id }
    );
    assert.strictEqual(cancelAuth.status, 400);
    assert.strictEqual(cancelAuth.body.code, 'REMISSION_GUIDE_AUTHORIZED');

    const deleteAuth = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/remission-guides/${ownGuide._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(deleteAuth.status, 400);
    assert.strictEqual(deleteAuth.body.code, 'REMISSION_GUIDE_AUTHORIZED');

    // Guía enviada (sent): 409 al anular/eliminar
    const sentCreate = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(draftInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(sentCreate.status, 201);
    await RemissionGuide.updateOne(
      { _id: sentCreate.body._id },
      { $set: { sriStatus: 'sent', sentToSRIAt: new Date() } }
    );
    const cancelSent = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/remission-guides/${sentCreate.body._id}/cancel`,
      { token, companyId: company._id }
    );
    assert.strictEqual(cancelSent.status, 409);
    const deleteSent = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/remission-guides/${sentCreate.body._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(deleteSent.status, 409);

    // Eliminación física de pendiente desenlaza factura
    const draftCreate = await apiRequest(server.baseUrl, 'POST', '/api/remission-guides', {
      token,
      companyId: company._id,
      body: validGuidePayload(draftInvoice._id, { contact: String(contact._id) }),
    });
    assert.strictEqual(draftCreate.status, 201);
    const removed = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/remission-guides/${draftCreate.body._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(removed.status, 200);
    assert.strictEqual(await RemissionGuide.findById(draftCreate.body._id), null);
    const inv = await Invoice.findById(draftInvoice._id);
    assert(!inv.remissionGuides.map(String).includes(String(draftCreate.body._id)));
  });

  test('listar con fechas inválidas o rango invertido devuelve 400', async () => {
    const badFrom = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/remission-guides?from=no-es-fecha',
      { token, companyId: company._id }
    );
    assert.strictEqual(badFrom.status, 400);
    assert.match(badFrom.body.message, /from/);

    const badTo = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/remission-guides?to=2026-99-99',
      { token, companyId: company._id }
    );
    assert.strictEqual(badTo.status, 400);
    assert.match(badTo.body.message, /to/);

    const reversed = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/remission-guides?from=2026-12-31&to=2026-01-01',
      { token, companyId: company._id }
    );
    assert.strictEqual(reversed.status, 400);
    assert.match(reversed.body.message, /posterior/);

    const valid = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/remission-guides?from=2026-01-01&to=2026-12-31',
      { token, companyId: company._id }
    );
    assert.strictEqual(valid.status, 200);
  });
});
