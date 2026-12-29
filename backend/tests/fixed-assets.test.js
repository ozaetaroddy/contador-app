const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createTestCompany, createUser } = require('./helpers/fixtures');

const Account = require('../models/Account');
const Company = require('../models/Company');
const User = require('../models/User');
const FixedAsset = require('../models/FixedAsset');
const FixedAssetDepreciation = require('../models/FixedAssetDepreciation');
const JournalEntry = require('../models/JournalEntry');
const { signToken } = require('../middleware/auth.middleware');
const assetService = require('../services/fixed-asset.service');
const { currentPeriodInTimeZone } = require('../services/tax-calendar.service');
const fixedAssetRoutes = require('../routes/fixed-asset.routes');

const pad2 = (n) => String(n).padStart(2, '0');

function shiftPeriod(period, delta) {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${pad2(nm)}`;
}

describe('Activos fijos y depreciación', () => {
  let db;
  let server;
  let user;
  let company;
  let token;
  let assetAccount;
  let accumulatedAccount;
  let expenseAccount;
  let liabilityAccount;
  let currentPeriod;
  let startPeriod;

  const baseAssetBody = (overrides = {}) => ({
    name: 'Equipo de prueba',
    category: 'equipos_computo',
    acquisitionDate: `${shiftPeriod(currentPeriod, -4)}-10`,
    inServiceDate: `${shiftPeriod(currentPeriod, -4)}-15`,
    acquisitionCost: 12000,
    residualValue: 0,
    usefulLifeMonths: 12,
    assetAccount: assetAccount._id,
    accumulatedAccount: accumulatedAccount._id,
    expenseAccount: expenseAccount._id,
    ...overrides,
  });

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/fixed-assets', fixedAssetRoutes);
    ({ user, company } = await createTestCompany());
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);

    assetAccount = await Account.create({ company: company._id, code: '1.2.01', name: 'Propiedad, planta y equipo', type: 'activo' });
    accumulatedAccount = await Account.create({ company: company._id, code: '1.2.02', name: 'Depreciación acumulada', type: 'activo', isContraAccount: true });
    expenseAccount = await Account.create({ company: company._id, code: '6.1.11', name: 'Depreciaciones', type: 'gasto' });
    liabilityAccount = await Account.create({ company: company._id, code: '2.1.01', name: 'Cuentas por pagar', type: 'pasivo' });

    currentPeriod = currentPeriodInTimeZone(company.timezone);
    startPeriod = shiftPeriod(currentPeriod, -3);
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('GET /meta devuelve categorías referenciales, cuentas sugeridas y período actual', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'GET', '/api/fixed-assets/meta', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(status, 200, body?.message);
    assert.strictEqual(body.currentPeriod, currentPeriod);
    assert.ok(body.categories.length >= 5);
    const computo = body.categories.find((c) => c.value === 'equipos_computo');
    assert.strictEqual(computo.defaultUsefulLifeMonths, 36);
    assert.strictEqual(body.suggestedAccounts.accumulatedCode, '1.2.02');
    assert.strictEqual(body.suggestedAccounts.expenseCode, '6.1.11');
  });

  test('crea un activo con código automático y calcula su tabla de depreciación', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Laptop Dell', code: '', serialNumber: 'SN-001' }),
    });
    assert.strictEqual(created.status, 201, created.body?.message);
    assert.strictEqual(created.body.code, 'AF-0001');
    assert.strictEqual(created.body.monthlyDepreciation, 1000);
    assert.strictEqual(created.body.bookValue, 12000);
    assert.strictEqual(created.body.accumulatedDepreciation, 0);
    assert.strictEqual(created.body.status, 'active');

    const list = await apiRequest(server.baseUrl, 'GET', '/api/fixed-assets', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(list.status, 200, list.body?.message);
    assert.strictEqual(list.body.total, 1);
    assert.strictEqual(list.body.summary.totalAssets, 1);
    assert.strictEqual(list.body.summary.totalCost, 12000);
    assert.strictEqual(list.body.summary.totalBookValue, 12000);
    assert.ok(list.body.data[0].assetAccountInfo);

    const detail = await apiRequest(server.baseUrl, 'GET', `/api/fixed-assets/${created.body._id}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(detail.status, 200, detail.body?.message);
    assert.strictEqual(detail.body.schedule.length, 12);
    assert.strictEqual(detail.body.schedule[0].period, shiftPeriod(currentPeriod, -4));
    assert.strictEqual(detail.body.schedule[0].amount, 1000);
    assert.strictEqual(detail.body.schedule[11].bookValue, 0);
    assert.strictEqual(detail.body.schedule[0].status, 'pending');
  });

  test('rechaza datos inválidos y cuentas contables incoherentes', async () => {
    const residual = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Residual inválido', residualValue: 12000 }),
    });
    assert.strictEqual(residual.status, 400);

    const dates = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Fechas inválidas',
        acquisitionDate: `${currentPeriod}-10`,
        inServiceDate: `${shiftPeriod(currentPeriod, -2)}-01`,
      }),
    });
    assert.strictEqual(dates.status, 400);

    const badExpense = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Cuenta inválida', expenseAccount: liabilityAccount._id }),
    });
    assert.strictEqual(badExpense.status, 400);
    assert.strictEqual(badExpense.body.code, 'INVALID_ACCOUNT');

    const sameAccounts = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Misma cuenta', accumulatedAccount: assetAccount._id }),
    });
    assert.strictEqual(sameAccounts.status, 400);
    assert.strictEqual(sameAccounts.body.code, 'INVALID_ACCOUNT');

    const duplicate = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Código duplicado', code: 'AF-0001' }),
    });
    assert.strictEqual(duplicate.status, 409);
    assert.strictEqual(duplicate.body.code, 'DUPLICATE_CODE');
  });

  test('contabiliza depreciación con asiento automático, redondeo e idempotencia', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Servidor de prueba',
        code: 'SRV-01',
        acquisitionCost: 1000,
        residualValue: 0,
        usefulLifeMonths: 3,
        acquisitionDate: `${startPeriod}-01`,
        inServiceDate: `${startPeriod}-01`,
      }),
    });
    assert.strictEqual(created.status, 201, created.body?.message);
    const assetId = created.body._id;

    const p1 = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${assetId}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: startPeriod },
    });
    assert.strictEqual(p1.status, 201, p1.body?.message);
    assert.strictEqual(p1.body.depreciation.amount, 333.33);
    assert.strictEqual(p1.body.depreciation.accumulated, 333.33);
    assert.strictEqual(p1.body.depreciation.bookValue, 666.67);
    assert.match(p1.body.journalEntry.number, /^AST-\d{6}$/);
    assert.strictEqual(p1.body.journalEntry.sourceType, 'depreciation');
    assert.strictEqual(p1.body.journalEntry.status, 'posted');
    assert.strictEqual(p1.body.journalEntry.lines.length, 2);
    const debitLine = p1.body.journalEntry.lines.find((l) => l.debit > 0);
    const creditLine = p1.body.journalEntry.lines.find((l) => l.credit > 0);
    assert.strictEqual(debitLine.accountCode, '6.1.11');
    assert.strictEqual(debitLine.debit, 333.33);
    assert.strictEqual(creditLine.accountCode, '1.2.02');
    assert.strictEqual(creditLine.credit, 333.33);
    assert.strictEqual(p1.body.journalEntry.totalDebit, 333.33);
    assert.strictEqual(p1.body.journalEntry.totalCredit, 333.33);

    const dup = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${assetId}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: startPeriod },
    });
    assert.strictEqual(dup.status, 409);
    assert.strictEqual(dup.body.code, 'ALREADY_DEPRECIATED');

    const p2 = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${assetId}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(startPeriod, 1) },
    });
    assert.strictEqual(p2.status, 201, p2.body?.message);
    assert.strictEqual(p2.body.depreciation.amount, 333.33);
    assert.strictEqual(p2.body.depreciation.accumulated, 666.66);

    const p3 = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${assetId}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(startPeriod, 2) },
    });
    assert.strictEqual(p3.status, 201, p3.body?.message);
    assert.strictEqual(p3.body.depreciation.amount, 333.34);
    assert.strictEqual(p3.body.depreciation.accumulated, 1000);
    assert.strictEqual(p3.body.depreciation.bookValue, 0);

    const detail = await apiRequest(server.baseUrl, 'GET', `/api/fixed-assets/${assetId}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(detail.status, 200, detail.body?.message);
    assert.strictEqual(detail.body.fullyDepreciated, true);
    assert.strictEqual(detail.body.accumulatedDepreciation, 1000);
    assert.strictEqual(detail.body.bookValue, 0);
    assert.strictEqual(detail.body.schedule[2].status, 'posted');
    assert.strictEqual(detail.body.depreciations.length, 3);

    const extra = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${assetId}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(startPeriod, 3) },
    });
    assert.strictEqual(extra.status, 400);

    // Edición bloqueada en campos contables tras depreciar
    const locked = await apiRequest(server.baseUrl, 'PATCH', `/api/fixed-assets/${assetId}`, {
      token,
      companyId: company._id,
      body: { acquisitionCost: 5000 },
    });
    assert.strictEqual(locked.status, 400);
    assert.strictEqual(locked.body.code, 'ASSET_LOCKED');

    const renamed = await apiRequest(server.baseUrl, 'PATCH', `/api/fixed-assets/${assetId}`, {
      token,
      companyId: company._id,
      body: { name: 'Servidor de prueba (renombrado)', location: 'Sala de servidores' },
    });
    assert.strictEqual(renamed.status, 200, renamed.body?.message);
    assert.strictEqual(renamed.body.name, 'Servidor de prueba (renombrado)');
    assert.strictEqual(renamed.body.location, 'Sala de servidores');
  });

  test('deprecia en lote, omite períodos ya contabilizados y activos futuros', async () => {
    const a = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Activo lote A',
        code: 'LOTE-A',
        acquisitionCost: 2400,
        usefulLifeMonths: 24,
        acquisitionDate: `${shiftPeriod(currentPeriod, -2)}-01`,
        inServiceDate: `${shiftPeriod(currentPeriod, -2)}-01`,
      }),
    });
    assert.strictEqual(a.status, 201, a.body?.message);

    const b = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Activo lote B',
        code: 'LOTE-B',
        acquisitionCost: 3600,
        usefulLifeMonths: 12,
        acquisitionDate: `${shiftPeriod(currentPeriod, -2)}-01`,
        inServiceDate: `${shiftPeriod(currentPeriod, -2)}-01`,
      }),
    });
    assert.strictEqual(b.status, 201, b.body?.message);

    const future = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Activo futuro',
        code: 'FUTURO-1',
        acquisitionCost: 1200,
        usefulLifeMonths: 12,
        acquisitionDate: `${shiftPeriod(currentPeriod, 1)}-01`,
        inServiceDate: `${shiftPeriod(currentPeriod, 1)}-01`,
      }),
    });
    assert.strictEqual(future.status, 201, future.body?.message);

    // Contabilizamos un período anterior de A para verificar que el lote
    // no duplica y contabiliza el período solicitado.
    const prev = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${a.body._id}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(currentPeriod, -1) },
    });
    assert.strictEqual(prev.status, 201, prev.body?.message);

    const batchIds = [a.body._id, b.body._id, future.body._id];
    const batch = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets/depreciate-batch', {
      token,
      companyId: company._id,
      body: { period: currentPeriod, assetIds: batchIds },
    });
    assert.strictEqual(batch.status, 200, batch.body?.message);
    assert.strictEqual(batch.body.total, 3);
    assert.strictEqual(batch.body.postedCount, 2);
    assert.strictEqual(batch.body.skippedCount, 1);
    assert.strictEqual(batch.body.errorCount, 0);
    const skipped = batch.body.results.filter((r) => r.status === 'skipped');
    assert.match(skipped[0].message, /Aún no inicia/);

    const again = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets/depreciate-batch', {
      token,
      companyId: company._id,
      body: { period: currentPeriod, assetIds: batchIds },
    });
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.body.postedCount, 0);
    assert.strictEqual(again.body.skippedCount, 3);
    const skippedAgain = again.body.results
      .filter((r) => r.status === 'skipped')
      .map((r) => r.message);
    assert.ok(skippedAgain.some((m) => /Ya depreciado/.test(m)));
    assert.ok(skippedAgain.some((m) => /Aún no inicia/.test(m)));

    const futureBatch = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets/depreciate-batch', {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(currentPeriod, 1) },
    });
    assert.strictEqual(futureBatch.status, 400);
    assert.strictEqual(futureBatch.body.code, 'FUTURE_PERIOD');

    // Listado de depreciaciones contabilizadas
    const deps = await apiRequest(server.baseUrl, 'GET', '/api/fixed-assets/depreciations?limit=10', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(deps.status, 200, deps.body?.message);
    assert.ok(deps.body.total >= 5);
    assert.ok(deps.body.totals.amount > 0);
    assert.ok(deps.body.data[0].journalEntry?.number);
  });

  test('da de baja, reactiva y bloquea eliminación con depreciaciones', async () => {
    const created = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({
        name: 'Activo baja',
        code: 'BAJA-01',
        acquisitionCost: 1200,
        usefulLifeMonths: 12,
        acquisitionDate: `${shiftPeriod(currentPeriod, -1)}-01`,
        inServiceDate: `${shiftPeriod(currentPeriod, -1)}-01`,
      }),
    });
    assert.strictEqual(created.status, 201, created.body?.message);
    const id = created.body._id;

    const disposed = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${id}/dispose`, {
      token,
      companyId: company._id,
      body: { disposalDate: `${currentPeriod}-15`, disposalValue: 800, disposalReason: 'Venta' },
    });
    assert.strictEqual(disposed.status, 200, disposed.body?.message);
    assert.strictEqual(disposed.body.asset.status, 'disposed');

    const blocked = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${id}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(currentPeriod, -1) },
    });
    assert.strictEqual(blocked.status, 400);
    assert.strictEqual(blocked.body.code, 'ASSET_DISPOSED');

    // Un activo dado de baja no se elimina si tiene depreciaciones; este aún no tiene.
    const reactivated = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${id}/reactivate`, {
      token,
      companyId: company._id,
      body: {},
    });
    assert.strictEqual(reactivated.status, 200, reactivated.body?.message);
    assert.strictEqual(reactivated.body.asset.status, 'active');

    const post = await apiRequest(server.baseUrl, 'POST', `/api/fixed-assets/${id}/depreciate`, {
      token,
      companyId: company._id,
      body: { period: shiftPeriod(currentPeriod, -1) },
    });
    assert.strictEqual(post.status, 201, post.body?.message);

    const delBlocked = await apiRequest(server.baseUrl, 'DELETE', `/api/fixed-assets/${id}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(delBlocked.status, 400);
    assert.strictEqual(delBlocked.body.code, 'ASSET_HAS_DEPRECIATIONS');

    const fresh = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token,
      companyId: company._id,
      body: baseAssetBody({ name: 'Activo eliminable', code: 'DEL-01' }),
    });
    assert.strictEqual(fresh.status, 201, fresh.body?.message);
    const removed = await apiRequest(server.baseUrl, 'DELETE', `/api/fixed-assets/${fresh.body._id}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(removed.status, 200, removed.body?.message);
    const notFound = await apiRequest(server.baseUrl, 'GET', `/api/fixed-assets/${fresh.body._id}`, {
      token,
      companyId: company._id,
    });
    assert.strictEqual(notFound.status, 404);
  });

  test('respeta permisos de escritura y permite lectura al asistente', async () => {
    const assistant = await createUser({ name: 'Asistente activos' });
    await Company.updateOne(
      { _id: company._id },
      { $push: { members: { user: assistant._id, role: 'assistant' } } }
    );
    const assistantToken = signToken(assistant._id);

    const forbidden = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets', {
      token: assistantToken,
      companyId: company._id,
      body: baseAssetBody({ name: 'No autorizado', code: 'NO-AUTH' }),
    });
    assert.strictEqual(forbidden.status, 403);

    const forbiddenBatch = await apiRequest(server.baseUrl, 'POST', '/api/fixed-assets/depreciate-batch', {
      token: assistantToken,
      companyId: company._id,
      body: { period: currentPeriod },
    });
    assert.strictEqual(forbiddenBatch.status, 403);

    const readable = await apiRequest(server.baseUrl, 'GET', '/api/fixed-assets', {
      token: assistantToken,
      companyId: company._id,
    });
    assert.strictEqual(readable.status, 200, readable.body?.message);
    assert.ok(readable.body.total >= 1);
  });

  test('exporta activos fijos a Excel', async () => {
    const res = await apiRequest(server.baseUrl, 'GET', '/api/fixed-assets/export/excel', {
      token,
      companyId: company._id,
    });
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /spreadsheetml/);
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok(res.body.length > 100);
  });

  test('servicio: plan de depreciación en línea recta con valor residual', () => {
    const asset = {
      acquisitionCost: 11000,
      residualValue: 1000,
      usefulLifeMonths: 12,
      inServiceDate: new Date(Date.UTC(2026, 0, 15)),
      status: 'active',
    };
    assert.strictEqual(assetService.depreciableBase(asset), 10000);
    assert.strictEqual(assetService.monthlyAmount(asset), 833.33);
    const schedule = assetService.buildSchedule(asset, []);
    assert.strictEqual(schedule.length, 12);
    assert.strictEqual(schedule[0].period, '2026-01');
    assert.strictEqual(schedule[11].amount, 833.37);
    assert.strictEqual(schedule[11].bookValue, 1000);
    assert.strictEqual(schedule[11].accumulated, 10000);

    // Resumen de base y validez de períodos
    assert.strictEqual(assetService.isValidPeriod('2026-12'), true);
    assert.strictEqual(assetService.isValidPeriod('2026-13'), false);
    assert.strictEqual(assetService.periodFromDate(new Date(Date.UTC(2026, 10, 5))), '2026-11');
  });
});
