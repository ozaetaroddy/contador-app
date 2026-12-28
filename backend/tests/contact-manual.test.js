const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createTestCompany } = require('./helpers/fixtures');

const Contact = require('../models/Contact');
const User = require('../models/User');
const { signToken } = require('../middleware/auth.middleware');
const contactRoutes = require('../routes/contact.routes');

describe('Registro manual de contactos sin datos del SRI', () => {
  let db;
  let server;
  let user;
  let company;
  let token;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/contacts', contactRoutes);
    ({ user, company } = await createTestCompany());
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('guarda una cédula de 10 dígitos aunque el formulario envíe tipo RUC', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/contacts', {
      token,
      companyId: company._id,
      body: {
        name: 'Cliente Manual Cédula',
        type: 'client',
        taxType: '04',
        taxId: '0923456784',
        email: 'manual.cedula@example.com',
      },
    });

    assert.strictEqual(status, 201, body?.message);
    assert.strictEqual(body.taxType, '05');
    assert.strictEqual(body.taxId, '0923456784');

    const saved = await Contact.findById(body._id);
    assert.ok(saved);
    assert.strictEqual(saved.taxType, '05');
  });

  test('guarda un RUC de 13 dígitos no encontrado en el SRI con tipo RUC', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/contacts', {
      token,
      companyId: company._id,
      body: {
        name: 'Proveedor Manual RUC',
        type: 'supplier',
        taxType: '04',
        taxId: '1760034572001',
        email: 'manual.ruc@example.com',
      },
    });

    assert.strictEqual(status, 201, body?.message);
    assert.strictEqual(body.taxType, '04');
    assert.strictEqual(body.taxId, '1760034572001');
  });

  test('ajusta el tipo por longitud al actualizar parcialmente la identificación', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/contacts', {
      token,
      companyId: company._id,
      body: {
        name: 'Contacto Actualización Manual',
        type: 'client',
        taxType: '04',
        taxId: '1791251237001',
      },
    });
    assert.strictEqual(created.status, 201, created.body?.message);

    const updated = await apiRequest(
      server.baseUrl,
      'PUT',
      `/api/contacts/${created.body._id}`,
      {
        token,
        companyId: company._id,
        body: { taxId: '1710034065' },
      }
    );

    assert.strictEqual(updated.status, 200, updated.body?.message);
    assert.strictEqual(updated.body.taxType, '05');
    assert.strictEqual(updated.body.taxId, '1710034065');
  });

  test('valida estructura de cédula y RUC sin depender del SRI', async () => {
    const validCedula = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/contacts/validate-tax-id/05/1710034065',
      { token, companyId: company._id }
    );
    assert.strictEqual(validCedula.status, 200);
    assert.strictEqual(validCedula.body.valid, true);

    const validRuc = await apiRequest(
      server.baseUrl,
      'GET',
      '/api/contacts/validate-tax-id/04/1791251237001',
      { token, companyId: company._id }
    );
    assert.strictEqual(validRuc.status, 200);
    assert.strictEqual(validRuc.body.valid, true);
  });
});
