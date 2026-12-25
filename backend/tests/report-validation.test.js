const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mongoose, startTestDb, invokeHandler } = require('./helpers/test-env');
const reportRoutes = require('../routes/report.routes');

const findReportHandler = (path) => {
  const layer = reportRoutes.stack.find((l) => l.route && l.route.path === path);
  assert.ok(layer, `No existe la ruta ${path}`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
};

describe('Validación de parámetros en reportes', () => {
  let db;
  let companyId;

  before(async () => {
    db = await startTestDb();
    companyId = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await db.stop();
  });

  test('ventas/compras por período acepta type, groupBy y rango de fechas', async () => {
    const handler = findReportHandler('/sales-by-period');
    const { res } = await invokeHandler(handler, {
      query: { type: 'sale', groupBy: 'month', from: '2026-01-01', to: '2026-12-31' },
      company: { _id: companyId },
    });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.type, 'sale');
    assert.strictEqual(res.body.groupBy, 'month');
    assert.deepStrictEqual(res.body.periods, []);
  });

  test('ranking de productos acepta type, limit y rango de fechas', async () => {
    const handler = findReportHandler('/product-ranking');
    const { res } = await invokeHandler(handler, {
      query: { type: 'purchase', limit: '20', from: '2026-01-01', to: '2026-12-31' },
      company: { _id: companyId },
    });

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.body.ranking, []);
  });

  test('la validación de fechas sigue rechazando un rango inválido', async () => {
    const handler = findReportHandler('/sales-by-period');
    const { res } = await invokeHandler(handler, {
      query: { type: 'sale', from: 'fecha-invalida', to: '2026-12-31' },
      company: { _id: companyId },
    });

    assert.strictEqual(res.statusCode, 400);
  });

  test('ranking de productos sigue rechazando un tipo inválido', async () => {
    const handler = findReportHandler('/product-ranking');
    const { res } = await invokeHandler(handler, {
      query: { type: 'otro' },
      company: { _id: companyId },
    });

    assert.strictEqual(res.statusCode, 400);
  });
});
