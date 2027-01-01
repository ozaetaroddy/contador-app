const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createTestCompany, createUser } = require('./helpers/fixtures');

const { signToken } = require('../middleware/auth.middleware');
const companyRoutes = require('../routes/company.routes');
const Company = require('../models/Company');

describe('Miembros de empresa', () => {
  let db;
  let server;
  let owner;
  let company;
  let memberUser;
  let token;

  before(async () => {
    db = await startTestDb();
    const created = await createTestCompany();
    owner = created.user;
    company = created.company;
    // El plan gratuito permite 1 solo usuario por empresa; este test valida
    // altas de miembros con un plan que habilita varios usuarios.
    await Company.updateOne(
      { _id: company._id },
      { $set: { plan: 'pro', planLimits: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 } } }
    );
    memberUser = await createUser({ name: 'María Asistente' });
    token = signToken(owner._id);
    server = await startTestServer('/api/companies', companyRoutes);
  });

  after(async () => {
    await server.close();
    await db.stop();
  });

  test('el mensaje de alta usa la etiqueta del rol en español', async () => {
    const { status, body } = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/companies/${company._id}/members`,
      {
        token,
        companyId: company._id,
        body: { email: memberUser.email, role: 'assistant' },
      }
    );

    assert.strictEqual(status, 201);
    assert.strictEqual(body.message, 'María Asistente añadido como Asistente');
    assert.strictEqual(body.member.role, 'assistant');
  });

  test('el mensaje de miembro duplicado usa la etiqueta del rol en español', async () => {
    const { status, body } = await apiRequest(
      server.baseUrl,
      'POST',
      `/api/companies/${company._id}/members`,
      {
        token,
        companyId: company._id,
        body: { email: memberUser.email, role: 'assistant' },
      }
    );

    assert.strictEqual(status, 400);
    assert.match(body.message, /rol "Asistente"/);
    assert.doesNotMatch(body.message, /"assistant"/);
  });
});
