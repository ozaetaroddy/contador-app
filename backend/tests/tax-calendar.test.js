const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createTestCompany, createUser } = require('./helpers/fixtures');

const Company = require('../models/Company');
const User = require('../models/User');
const TaxObligation = require('../models/TaxObligation');
const { signToken } = require('../middleware/auth.middleware');
const taxCalendarRoutes = require('../routes/tax-calendar.routes');
const service = require('../services/tax-calendar.service');

describe('Calendario tributario SRI', () => {
  let db;
  let server;
  let user;
  let company;
  let token;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/tax-calendar', taxCalendarRoutes);
    ({ user, company } = await createTestCompany({
      ruc: '1710034065001',
      regimen: 'general',
      obligadoContabilidad: true,
    }));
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

  test('getRucInfo deriva el día de vencimiento del noveno dígito', () => {
    assert.strictEqual(service.getRucInfo({ ruc: '1710034065001' }).dueDay, 14); // dígito 6
    assert.strictEqual(service.getRucInfo({ ruc: '1700000010001' }).dueDay, 10); // dígito 1
    assert.strictEqual(service.getRucInfo({ ruc: '1700000000001' }).dueDay, 20); // dígito 0
    assert.strictEqual(service.getRucInfo({ ruc: '1700000090001' }).dueDay, 18); // dígito 9
  });

  test('buildAutoObligations genera IVA, ATS y renta con vencimientos referenciales', () => {
    const list = service.buildAutoObligations({ ruc: '1710034065001', regimen: 'general' }, 2026);
    const byCode = Object.fromEntries(list.map((o) => [o.code, o]));

    assert.ok(byCode['IVA-2026-01']);
    assert.strictEqual(byCode['IVA-2026-01'].dueDate.toISOString().slice(0, 10), '2026-02-14');
    assert.ok(byCode['ATS-2026-01']);
    // La renta del ejercicio 2026 vence en abril de 2027
    const renta = byCode['RENTA-2026'];
    assert.ok(renta);
    assert.strictEqual(renta.dueDate.toISOString().slice(0, 10), '2027-04-14');
    // Diciembre vence en enero del siguiente año
    assert.strictEqual(byCode['IVA-2026-12'].dueDate.toISOString().slice(0, 10), '2027-01-14');
    // Sin agente de retención no se genera formulario 103
    assert.strictEqual(byCode['RET-2026-01'], undefined);
    // Con agente de retención sí se genera
    const agent = service.buildAutoObligations(
      { ruc: '1710034065001', regimen: 'general', agenteRetencion: '123' },
      2026
    );
    assert.ok(agent.some((o) => o.code === 'RET-2026-01' && o.formNumber === '103'));
  });

  test('RIMPE Emprendedor genera IVA semestral y renta en marzo siguiente', () => {
    const list = service.buildAutoObligations(
      { ruc: '1710034065001', regimen: 'rimpe_emprendedor' },
      2026
    );
    const byCode = Object.fromEntries(list.map((o) => [o.code, o]));
    assert.strictEqual(byCode['IVA-2026-S1'].dueDate.toISOString().slice(0, 10), '2026-07-14');
    assert.strictEqual(byCode['IVA-2026-S2'].dueDate.toISOString().slice(0, 10), '2027-01-14');
    assert.strictEqual(byCode['RENTA-2026'].dueDate.toISOString().slice(0, 10), '2027-03-14');
    assert.strictEqual(byCode['ATS-2026-01'], undefined);
  });

  test('GET / genera el calendario anual sin duplicar obligaciones', async () => {
    const first = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(first.status, 200, first.body?.message);
    assert.strictEqual(first.body.year, 2026);
    assert.strictEqual(first.body.ruc.dueDay, 14);

    const codes = first.body.obligations.map((o) => o.code);
    assert.ok(codes.includes('IVA-2026-01'));
    assert.ok(codes.includes('ATS-2026-01'));
    assert.ok(codes.includes('IVA-2025-12'));
    assert.ok(codes.includes('ATS-2025-12'));
    assert.ok(codes.includes('RENTA-2025'));
    assert.ok(!codes.includes('IVA-2026-12')); // vence en enero de 2027
    assert.ok(!codes.includes('RENTA-2026')); // vence en abril de 2027

    const second = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(second.status, 200);
    assert.strictEqual(second.body.obligations.length, first.body.obligations.length);
    assert.strictEqual(second.body.summary.total, first.body.summary.total);
  });

  test('PATCH actualiza estados y fechas de presentación/pago', async () => {
    const list = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token,
      companyId: company._id,
    });
    const target = list.body.obligations.find((o) => o.code === 'IVA-2026-01');
    assert.ok(target);

    const filed = await apiRequest(
      server.baseUrl,
      'PATCH',
      `/api/tax-calendar/${target._id}`,
      { token, companyId: company._id, body: { status: 'filed', notes: 'Presentado en portal SRI' } }
    );
    assert.strictEqual(filed.status, 200, filed.body?.message);
    assert.strictEqual(filed.body.status, 'filed');
    assert.ok(filed.body.filedAt);
    assert.strictEqual(filed.body.paidAt, undefined);
    assert.strictEqual(filed.body.notes, 'Presentado en portal SRI');

    const paid = await apiRequest(
      server.baseUrl,
      'PATCH',
      `/api/tax-calendar/${target._id}`,
      { token, companyId: company._id, body: { status: 'paid', amount: 125.5, reference: 'Débito banco' } }
    );
    assert.strictEqual(paid.status, 200);
    assert.strictEqual(paid.body.status, 'paid');
    assert.ok(paid.body.paidAt);
    assert.strictEqual(paid.body.amount, 125.5);

    const back = await apiRequest(
      server.baseUrl,
      'PATCH',
      `/api/tax-calendar/${target._id}`,
      { token, companyId: company._id, body: { status: 'pending' } }
    );
    assert.strictEqual(back.status, 200);
    assert.strictEqual(back.body.status, 'pending');
    assert.strictEqual(back.body.filedAt, undefined);
    assert.strictEqual(back.body.paidAt, undefined);

    const notApplicable = await apiRequest(
      server.baseUrl,
      'PATCH',
      `/api/tax-calendar/${target._id}`,
      { token, companyId: company._id, body: { status: 'not_applicable' } }
    );
    assert.strictEqual(notApplicable.status, 200);
    assert.strictEqual(notApplicable.body.status, 'not_applicable');
  });

  test('crea, actualiza y elimina obligaciones personalizadas', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/tax-calendar', {
      token,
      companyId: company._id,
      body: {
        title: 'Patente municipal 2026',
        type: 'municipal',
        dueDate: '2026-05-20',
        amount: 240,
        notes: 'Pago anual en el GAD',
      },
    });
    assert.strictEqual(created.status, 201, created.body?.message);
    assert.strictEqual(created.body.custom, true);
    assert.strictEqual(created.body.autoGenerated, false);
    assert.strictEqual(created.body.year, 2026);

    const list = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token,
      companyId: company._id,
    });
    assert.ok(list.body.obligations.some((o) => o._id === created.body._id));

    const updated = await apiRequest(
      server.baseUrl,
      'PATCH',
      `/api/tax-calendar/${created.body._id}`,
      { token, companyId: company._id, body: { title: 'Patente municipal 2026 (actualizada)', dueDate: '2026-06-01' } }
    );
    assert.strictEqual(updated.status, 200, updated.body?.message);
    assert.strictEqual(updated.body.title, 'Patente municipal 2026 (actualizada)');
    assert.strictEqual(updated.body.dueDate.slice(0, 10), '2026-06-01');

    const removed = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/tax-calendar/${created.body._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(removed.status, 200);

    const gone = await TaxObligation.findById(created.body._id);
    assert.strictEqual(gone, null);
  });

  test('no permite eliminar obligaciones automáticas', async () => {
    const list = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token,
      companyId: company._id,
    });
    const auto = list.body.obligations.find((o) => o.code === 'IVA-2026-02');
    assert.ok(auto);
    const res = await apiRequest(
      server.baseUrl,
      'DELETE',
      `/api/tax-calendar/${auto._id}`,
      { token, companyId: company._id }
    );
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.code, 'AUTO_OBLIGATION');
  });

  test('valida año inválido y permisos de escritura', async () => {
    const badYear = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=abc', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(badYear.status, 400);

    const assistant = await createUser({ name: 'Asistente' });
    await Company.updateOne(
      { _id: company._id },
      { $push: { members: { user: assistant._id, role: 'assistant' } } }
    );
    const assistantToken = signToken(assistant._id);
    const forbidden = await apiRequest(server.baseUrl, 'POST', '/api/tax-calendar', {
      token: assistantToken,
      companyId: company._id,
      body: { title: 'No autorizada', dueDate: '2026-08-10' },
    });
    assert.strictEqual(forbidden.status, 403);

    // Lectura sí permitida para el asistente
    const readable = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar?year=2026', {
      token: assistantToken,
      companyId: company._id,
    });
    assert.strictEqual(readable.status, 200);
  });

  test('GET /summary devuelve próximos vencimientos y vencidas del año', async () => {
    const res = await apiRequest(server.baseUrl, 'GET', '/api/tax-calendar/summary?days=60', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(res.status, 200, res.body?.message);
    assert.ok(Array.isArray(res.body.upcoming));
    assert.ok(Array.isArray(res.body.overdue));
    assert.ok(res.body.counts);
    assert.ok(res.body.ruc);
    assert.ok(res.body.today);
  });
});
